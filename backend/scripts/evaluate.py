"""Evaluate Arif.

  python -m backend.scripts.evaluate planner            # optimiser vs baselines on a scenario grid (no LLM needed)
  python -m backend.scripts.evaluate agent --provider ollama   # LLM understanding + grounded answers
  python -m backend.scripts.evaluate agent --provider gemini
  python -m backend.scripts.evaluate agent --provider none     # rule-based fallback, for comparison
  add --split dev to use the development set (the rules were tuned on it; holdout is the fair test)

Results are written to backend/data/eval_<name>.json and printed as a table for the README.
"""
from __future__ import annotations

import argparse
import itertools
import json
import time

from backend.arif import city
from backend.arif.agent import ArifDesk, NEED_TYPES
from backend.arif.config import DATA_DIR, EMERGENCY_LPCD, EXTREME_LPCD
from backend.arif.planner import Crisis, simulate


def eval_planner():
    rows = []
    grid = itertools.product([0.5, 0.7, 0.85, 1.0], [3, 7, 10], [0, 3, 6], ["summer", "average"], [True, False])
    for loss, ann, overrun, season, reserve in grid:
        cr = Crisis(loss, ann, ann + overrun, season, reserve)
        r = {"loss": loss, "announced": ann, "actual": ann + overrun, "season": season, "reserve": reserve}
        for p in ("arif", "equal_cut", "no_plan"):
            r[p] = simulate(cr, p)["summary"]
        rows.append(r)
    n = len(rows)
    agg = {}
    for p in ("arif", "equal_cut", "no_plan"):
        s = [r[p] for r in rows]
        agg[p] = {
            "scenarios_anyone_below_30L": sum(x["days_below_30"] > 0 for x in s),
            "scenarios_below_91L": sum(x["days_below_91"] > 0 for x in s),
            "scenarios_hospitals_cut": sum(x["hospital_min_pct"] < 99.5 for x in s),
            "person_days_below_30L_pct": 100 * sum(x["days_below_30"] for x in s) / sum(r["actual"] for r in rows),
            "mean_lowest_day_lpcd": sum(x["min_lpcd"] for x in s) / n,
            "mean_lpcd": sum(x["mean_lpcd"] for x in s) / n,
            "mean_lowest_business_pct": sum(x["business_min_pct"] for x in s) / n,
        }
    over = [r for r in rows if r["actual"] > r["announced"]]
    agg_over = {p: {"scenarios_anyone_below_30L": sum(r[p]["days_below_30"] > 0 for r in over),
                    "mean_lowest_day_lpcd": sum(r[p]["min_lpcd"] for r in over) / len(over)} for p in ("arif", "equal_cut", "no_plan")}
    out = {"n_scenarios": n, "n_overrun": len(over), "aggregate": agg, "aggregate_overrun": agg_over, "scenarios": rows,
           "grid": "loss {50,70,85,100}% x announced {3,7,10} days x overrun {0,+3,+6} days x {summer peak, average} x reserve {yes,no}"}
    (DATA_DIR / "eval_planner.json").write_text(json.dumps(out, indent=1))
    print(f"{n} scenarios ({len(over)} where repairs overrun the announcement)")
    print(f"{'policy':12s} {'any<30L':>8s} {'any<91L':>8s} {'hosp cut':>9s} {'lowest day':>11s} {'mean L':>7s} {'biz low%':>8s} | overrun: any<30L  lowest")
    for p in agg:
        a, o = agg[p], agg_over[p]
        print(f"{p:12s} {a['scenarios_anyone_below_30L']:8d} {a['scenarios_below_91L']:8d} {a['scenarios_hospitals_cut']:9d} "
              f"{a['mean_lowest_day_lpcd']:11.0f} {a['mean_lpcd']:7.0f} {a['mean_lowest_business_pct']:8.0f} | {o['scenarios_anyone_below_30L']:14d} {o['mean_lowest_day_lpcd']:7.0f}")
    return out


def eval_agent(provider: str, split: str = "holdout"):
    allc = json.loads((DATA_DIR / "eval_cases.json").read_text(encoding="utf-8"))
    cases = {"operator": allc[f"{split}_operator"], "resident": allc[f"{split}_resident"]} if split == "holdout" else allc
    desk = ArifDesk(provider)
    status = desk.llm.status()
    print(f"LLM: {desk.llm.label} - {status['detail']}")
    res = {"provider": desk.llm.label, "split": split, "operator": [], "resident": []}
    for c in cases["operator"]:
        t0 = time.time()
        r = desk.operator(c["text"])
        crisis = r["plan"]["crisis"] if r.get("plan") else {}
        ok_loss = crisis and abs(crisis["loss"] * 100 - c["loss_pct"]) < 0.6
        ok_days = crisis and crisis["announced_days"] == c["announced_days"]
        used = r["trace"][0]["by"]
        res["operator"].append({**c, "got_loss": crisis.get("loss"), "got_days": crisis.get("announced_days"),
                                "ok": bool(ok_loss and ok_days), "understood_by": used, "reply_mode": r["mode"],
                                "s": round(time.time() - t0, 2)})
        print(f"  op  {'OK ' if ok_loss and ok_days else 'BAD'} {c['text'][:60]!r} -> {crisis.get('loss')}, {crisis.get('announced_days')}")
    desk.set_crisis(loss=1.0, announced_days=7, season="summer", reserve=False)
    for c in cases["resident"]:
        t0 = time.time()
        r = desk.resident(c["text"], 0)
        got_c = r.get("community")
        ok_c = got_c == c["community"] if c["community"] else (r["mode"] == "clarify")
        got_need = (r.get("need") or {}).get("type")
        ok_need = got_need == c["need"]
        check = [s for s in r["trace"] if s["step"] == "check"]
        res["resident"].append({**c, "got_community": got_c, "got_need": got_need, "ok_community": ok_c, "ok_need": ok_need,
                                "lang_ok": r.get("lang") == c["lang"], "reply_mode": r["mode"],
                                "guardrail_blocked": bool(check and not check[0]["ok"]),
                                "understood_by": r["trace"][0]["by"], "reply": r["reply"], "s": round(time.time() - t0, 2)})
        print(f"  res {'OK ' if ok_c and ok_need else 'BAD'} {c['text'][:55]!r} -> {got_c}, {got_need}, {r['mode']}")
    op, rs = res["operator"], res["resident"]
    llm_replies = [x for x in rs if x["reply_mode"] in ("llm", "template") and x["understood_by"] != "rule-based fallback"]
    summ = {
        "operator_parse_accuracy_pct": 100 * sum(x["ok"] for x in op) / len(op),
        "resident_community_accuracy_pct": 100 * sum(x["ok_community"] for x in rs) / len(rs),
        "resident_need_accuracy_pct": 100 * sum(x["ok_need"] for x in rs) / len(rs),
        "resident_language_accuracy_pct": 100 * sum(x["lang_ok"] for x in rs) / len(rs),
        "llm_replies_passed_guardrail": sum(x["reply_mode"] == "llm" for x in rs),
        "llm_replies_blocked_by_guardrail": sum(x["guardrail_blocked"] for x in rs),
        "fell_back_to_rules": sum(x["understood_by"] == "rule-based fallback" for x in op + rs),
        "mean_seconds_per_message": sum(x["s"] for x in op + rs) / len(op + rs),
        "n_operator": len(op), "n_resident": len(rs), "n_llm_answers": len(llm_replies),
    }
    res["summary"] = summ
    name = provider if provider != "none" else "rules"
    (DATA_DIR / f"eval_agent_{name}_{split}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf-8")
    print(json.dumps(summ, indent=1))
    return res


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("what", choices=["planner", "agent"])
    ap.add_argument("--provider", default=None)
    ap.add_argument("--split", default="holdout", choices=["holdout", "dev"])
    a = ap.parse_args()
    if a.what == "planner":
        eval_planner()
    else:
        eval_agent(a.provider or "ollama", a.split)
