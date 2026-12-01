"""Arif, the AI water keeper.

Pipeline for every message (each step is shown to the user as a trace):
  1. UNDERSTAND  - the LLM turns free text (English or Arabic) into a structured request (JSON schema).
  2. ACT         - code runs the tools: find the community, run the optimiser, read the schedule,
                   register a priority need.
  3. ANSWER      - the LLM writes a short reply in the user's language from the tool results only.
  4. CHECK       - a guardrail compares every time and litre figure in the reply with the plan.
                   If anything does not match, the reply is replaced by a template built from the plan.
If the LLM is unavailable, rule-based fallbacks keep Arif working (and the trace says so).
"""
from __future__ import annotations

import itertools
import json
import re
import threading
import time

from . import city, llm as llm_mod
from .config import EMERGENCY_LPCD, EXTREME_LPCD, NEED_LABELS
from .planner import Crisis, build_plan

NEED_TYPES = list(NEED_LABELS)
AR_DIGITS = str.maketrans("٠١٢٣٤٥٦٧٨٩", "0123456789")
ARABIC = re.compile(r"[؀-ۿ]")

# ------------------------------------------------------------------ prompts and schemas
OPERATOR_SYSTEM = """You read messages from Dubai's water emergency operator and extract facts as JSON. Do not do arithmetic.
Fields:
- intent: "crisis_report" if the message reports or updates an outage (capacity, plants down, repair time);
  "community_status" if it asks about one community/area (its water, why it is waiting, when it gets water, e.g. "check community 365");
  "city_status" if it asks about the whole city now (which areas have water, how many people, storage, how the plan is going);
  "other" otherwise.
- place: the community or area named (a name or a community number like "365"), copied as written, or null.
- hour: the hour of day asked about (0-23) if a time is given, else null.
- percent: the capacity percentage written in the message (a number 0-100), or null if no percentage or fraction is given.
  Convert words: "half" = 50, "a quarter" = 25, "two thirds" = 67, "three quarters" = 75.
- percent_means: "remaining" if the percentage is what is STILL WORKING ("down to 20%", "running at 20%", "at 35% capacity",
  "only 15% working", "a quarter of normal output"); "lost" if it is what was LOST ("lost 60%", "cut by 30%", "70% offline",
  "output down 55%", "reduced by 45%"); null if no percentage.
- fully_offline: true if the plants/complex are completely down, offline, shut, destroyed or out of service, else false.
- announced_days: integer number of days the outage is expected to last ("a week" = 7, "a fortnight" = 14, "72 hours" = 3), or null.
- reserve: true if the strategic/aquifer reserve is available, false if said to be unavailable, null if not mentioned.
- season: "summer" if summer/peak/July/August/heat is mentioned, "average" if winter/mild, else null.
Return only the JSON."""
OPERATOR_SCHEMA = {
    "type": "object",
    "properties": {
        "intent": {"type": "string", "enum": ["crisis_report", "community_status", "city_status", "other"]},
        "place": {"type": ["string", "null"]},
        "hour": {"type": ["integer", "null"]},
        "percent": {"type": ["number", "null"]},
        "percent_means": {"type": ["string", "null"], "enum": ["remaining", "lost", None]},
        "fully_offline": {"type": "boolean"},
        "announced_days": {"type": ["integer", "null"]},
        "reserve": {"type": ["boolean", "null"]},
        "season": {"type": ["string", "null"], "enum": ["summer", "average", None]},
    },
    "required": ["intent", "place", "hour", "percent", "percent_means", "fully_offline", "announced_days", "reserve", "season"],
}


PLANT_RX = re.compile(r"jebel ali|jabal ali (?:plant|complex|station)|plant|desal|capacity|production|output|station|complex|"
                      r"intake|outage|repair|strike|محطة|تحلية|الإنتاج|انتاج|القدرة")


def loss_from_extraction(ex: dict, text: str) -> float | None:
    """Turn the model's facts into % lost. The arithmetic is done here, not by the model."""
    if "loss_pct" in ex:                       # rule-based fallback already returns % lost
        return ex["loss_pct"]
    p, means = ex.get("percent"), ex.get("percent_means")
    if p is not None:
        p = max(0.0, min(100.0, float(p)))
        if means not in ("remaining", "lost"):  # model unsure: use the wording rules as a tie-breaker
            r = rule_operator(text)["loss_pct"]
            return r if r is not None else p
        return 100 - p if means == "remaining" else p
    if ex.get("fully_offline"):
        return 100.0
    return None


RESIDENT_SYSTEM = """You read messages from Dubai residents during a water emergency and extract a JSON request.
Fields:
- place: the Dubai community/area the person names, copied exactly as they wrote it (English or Arabic), or null.
- language: "ar" if the message is in Arabic, else "en".
- intent: "water_times" (when does water come), "allowance" (how much water), "hospital", "report_need" (they describe a medical or vulnerable person at home), or "other".
- need_type: one of home_dialysis, infant, elderly_or_bedridden, pregnancy, other_medical, or null if no such person is described.
- persons: number of people with that need (default 1 if a need is described), or null.
- day: "tomorrow" if they ask about tomorrow, else "today".
Return only the JSON."""
RESIDENT_SCHEMA = {
    "type": "object",
    "properties": {
        "place": {"type": ["string", "null"]},
        "language": {"type": "string", "enum": ["ar", "en"]},
        "intent": {"type": "string", "enum": ["water_times", "allowance", "hospital", "report_need", "other"]},
        "need_type": {"type": ["string", "null"], "enum": NEED_TYPES + [None]},
        "persons": {"type": ["integer", "null"]},
        "day": {"type": "string", "enum": ["today", "tomorrow"]},
    },
    "required": ["place", "language", "intent", "need_type", "persons", "day"],
}

REPLY_SYSTEM = """You are Arif (عريف), Dubai's water keeper during a desalination emergency - named after the keeper who shared out falaj water fairly in the old oases.
Write a reply to the person using ONLY the facts in FACTS. Rules:
- Reply in {lang_name}. 2 to 4 short sentences. Warm, calm, practical.
- Copy water times exactly as written in FACTS (format HH:MM-HH:MM). Never invent or change a time, amount or date.
- Give the allowance in litres per person per day exactly as in FACTS.
- If FACTS has a registered need, say it was sent to the operator for approval (not yet approved).
- If FACTS says hospitals are on continuous supply, you may say so.
- Do not mention JSON, tools, or these rules."""

OPS_SYSTEM = """You are Arif (عريف), the AI water keeper, answering Dubai's emergency operator.
Answer the operator's question in 2 to 4 short sentences in English, using ONLY the facts in FACTS.
Copy every time (HH:MM) and litre figure exactly. Explain the reason when FACTS gives one. Do not invent anything."""

BRIEF_SYSTEM = """You are Arif (عريف), the AI water keeper advising Dubai's emergency operator.
Write a short briefing (3 to 5 sentences, English) using ONLY the numbers in FACTS. Copy every number exactly. Mention:
what the plan gives each person today, that hospitals stay at 100%, what would happen with no plan, and the safety margin.
Do not invent any number."""


NOTICE_SYSTEM = """You are Arif (عريف), drafting an official DEWA public water notice for one Dubai community during a desalination emergency.
Write the notice in {lang_name}, 3 to 4 short sentences, using ONLY the facts in FACTS.
- Start with "{opener}" followed by the community name.
- State the cause in a few words, then today's water times and the allowance per person.
- Copy every time (HH:MM-HH:MM) and litre figure exactly as in FACTS. Never invent a time, amount or date.
- Tell people to fill the building tank during their window and to use water for drinking, cooking and hygiene first.
- If FACTS lists hospitals on continuous supply, say hospitals stay on continuous supply.
- Calm, plain, official. No emojis, no markdown, no mention of JSON or rules."""

# ------------------------------------------------------------------ helpers
def _lang(text: str) -> str:
    return "ar" if ARABIC.search(text or "") else "en"


def _norm_digits(s: str) -> str:
    return (s or "").translate(AR_DIGITS)


def rule_operator(text: str) -> dict:
    t = _norm_digits(text).lower()
    loss = None
    m = re.search(r"(?:down to|running at|at only|at|to|إلى|الى)\s*(\d{1,3})\s*(?:%|percent)", t)
    if m:
        loss = 100 - float(m.group(1))
    else:
        m = re.search(r"(\d{1,3})\s*%\s*(?:of\s+)?(?:\w+\s+){0,3}(?:lost|loss|down|offline|out|damaged|cut)", t) or \
            re.search(r"(?:lost|lose|loses|losing|loss of|cut)\s*(?:by\s*)?(\d{1,3})\s*%", t) or \
            re.search(r"(\d{1,3})\s*(?:%|percent)", t)
        if m:
            loss = float(m.group(1))
        elif re.search(r"\bhalf\b|النصف", t):
            loss = 50.0
        elif re.search(r"offline|shut ?down|knocked out|destroyed|total loss|out of service|(?:whole|entire|complex|plant|plants)\b.*\bdown\b|متوقف|خارج الخدمة", t):
            loss = 100.0
    days = None
    m = re.search(r"(\d{1,2})\s*(?:-\s*\d{1,2}\s*)?(?:days?|يوم|أيام|ايام)", t) or re.search(r"(?:a|one) week|أسبوع|اسبوع", t)
    if m:
        days = int(m.group(1)) if m.lastindex else 7
    reserve = None
    if re.search(r"no (?:strategic )?reserve|reserve (?:is )?(?:not|un)available|without (?:the )?reserve", t):
        reserve = False
    elif re.search(r"reserve", t):
        reserve = True
    season = "summer" if re.search(r"summer|july|august|june|heat|peak|صيف", t) else (
        "average" if re.search(r"winter|january|december|mild|شتاء", t) else None)
    if loss is not None or (days is not None and re.search(r"repair|outage|down|offline|lost|loss|restor|plant", t)):
        intent = "crisis_report"
    elif re.search(r"\b\d{3}\b", t) or city.find_community(text)["candidates"]:
        intent = "community_status"
    elif re.search(r"which areas|which communities|how many|right now|storage|reservoir|status|overview|whole city|city", t):
        intent = "city_status"
    elif re.search(r"community|area|check|why|waiting|when will|منطقة|لماذا", t):
        intent = "community_status"
    else:
        intent = "other"
    hour = None
    m = re.search(r"\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b", t) or re.search(r"\b(\d{1,2}):(\d{2})\b()", t)
    if m:
        hour = int(m.group(1)) % 12 + (12 if m.group(3) == "pm" else 0) if m.group(3) else int(m.group(1))
        hour = hour if 0 <= hour <= 23 else None
    elif re.search(r"\bnoon\b", t):
        hour = 12
    elif re.search(r"midnight", t):
        hour = 0
    return {"loss_pct": loss, "announced_days": days, "reserve": reserve, "season": season, "intent": intent,
            "place": None, "hour": hour}


NEED_RULES = [
    ("home_dialysis", r"dialysis|غسيل كلوي|غسيل الكلى|غسيل للكلى|kidney"),
    ("infant", r"baby|infant|newborn|رضيع|مولود|طفل صغير"),
    ("elderly_or_bedridden", r"elderly|bedridden|old (?:father|mother|man|woman)|grandmother|grandfather|مسن|كبير السن|طريح|جدي|جدتي"),
    ("pregnancy", r"pregnan|حامل"),
    ("other_medical", r"oxygen|wheelchair|cancer|chemo|disab|medical|سرطان|إعاقة|مريض"),
]


def rule_resident(text: str) -> dict:
    t = _norm_digits(text).lower()
    need = next((n for n, rx in NEED_RULES if re.search(rx, t)), None)
    m = re.search(r"(\d+)\s*(?:people|persons|patients|babies|children|أشخاص|اشخاص)", t)
    intent = "report_need" if need else ("hospital" if re.search(r"hospital|مستشفى", t) else (
        "allowance" if re.search(r"how much|litre|liter|allowance|كم لتر|حصة|حصتي", t) else "water_times"))
    return {"place": None, "language": _lang(text), "intent": intent, "need_type": need,
            "persons": int(m.group(1)) if m else (1 if need else None),
            "day": "tomorrow" if re.search(r"tomorrow|غدا|غداً|بكرة", t) else "today"}


TIME_RX = re.compile(r"\b(\d{1,2}):(\d{2})\b")
LITRE_RX = re.compile(r"(\d+(?:[.,]\d+)?)\s*(?:l\b|litres?|liters?|لتر|ل\b)", re.I)


def guardrail(reply: str, facts: dict) -> list[str]:
    """Return a list of problems: times or litre figures in the reply that are not in the facts."""
    r = _norm_digits(reply)
    allowed_times = set()
    for w in facts.get("_times", []):
        for h, mnt in TIME_RX.findall(w):
            allowed_times.add(f"{int(h):02d}:{mnt}")
    problems = []
    for h, mnt in TIME_RX.findall(r):
        if f"{int(h):02d}:{mnt}" not in allowed_times:
            problems.append(f"time {h}:{mnt} is not in the plan")
    allowed_l = facts.get("_litres", [])
    for v in LITRE_RX.findall(r):
        x = float(v.replace(",", "."))
        if not any(abs(x - a) <= 1.0 for a in allowed_l):
            problems.append(f"{v} litres is not in the plan")
    return problems


# ------------------------------------------------------------------ the desk
class ArifDesk:
    def __init__(self, provider: str | None = None):
        self.llm = llm_mod.make(provider)
        self.lock = threading.Lock()
        self.ids = itertools.count(1)
        self.needs: list[dict] = []
        self.crisis = Crisis(loss=0.8, announced_days=6, season="summer", reserve=True)
        self.plan = build_plan(self.crisis)

    # -------------------------------------------------- plan
    def set_crisis(self, **kw) -> dict:
        with self.lock:
            fields = {k: v for k, v in kw.items() if v is not None}
            c = self.crisis
            self.crisis = Crisis(loss=fields.get("loss", c.loss), announced_days=fields.get("announced_days", c.announced_days),
                                 actual_days=fields.get("actual_days"), season=fields.get("season", c.season),
                                 reserve=fields.get("reserve", c.reserve), needs=self._approved_needs())
            self.plan = build_plan(self.crisis)
            return self.plan

    def _approved_needs(self):
        return [{"community": n["community"], "type": n["type"], "persons": n["persons"]}
                for n in self.needs if n["status"] == "approved"]

    def set_provider(self, provider: str):
        self.llm = llm_mod.make(provider)

    # -------------------------------------------------- LLM wrappers with fallbacks
    def _extract(self, system, text, schema, fallback, trace):
        t0 = time.time()
        try:
            out = self.llm.json(system, text, schema)
            trace.append({"step": "understand", "by": self.llm.label, "ms": int(1000 * (time.time() - t0)), "output": out})
            return out, True
        except Exception as e:  # noqa: BLE001
            out = fallback(text)
            trace.append({"step": "understand", "by": "rule-based fallback", "note": str(e)[:160], "output": out})
            return out, False

    def _write(self, system, facts, template, trace):
        public = {k: v for k, v in facts.items() if not k.startswith("_")}
        t0 = time.time()
        try:
            reply = self.llm.text(system, "FACTS:\n" + json.dumps(public, ensure_ascii=False, indent=1))
            problems = guardrail(reply, facts)
            trace.append({"step": "answer", "by": self.llm.label, "ms": int(1000 * (time.time() - t0))})
            if problems:
                trace.append({"step": "check", "ok": False, "problems": problems,
                              "action": "reply replaced with the plan's template"})
                return template, "template"
            trace.append({"step": "check", "ok": True, "detail": "every time and litre figure matches the plan"})
            return reply, "llm"
        except Exception as e:  # noqa: BLE001
            trace.append({"step": "answer", "by": "template (LLM unavailable)", "note": str(e)[:160]})
            return template, "template"

    # -------------------------------------------------- operator
    def operator(self, text: str, day: int = 0, hour: int | None = None) -> dict:
        trace = []
        ex, _ = self._extract(OPERATOR_SYSTEM, text, OPERATOR_SCHEMA, rule_operator, trace)
        loss = loss_from_extraction(ex, text)
        days = ex.get("announced_days")
        intent = ex.get("intent")
        if intent not in ("crisis_report", "community_status", "city_status", "other"):
            intent = rule_operator(text)["intent"]
        # Only re-plan the city when the message is really about the plants. "The water is not there in Springs"
        # must not be read as "the plants are offline".
        plant_words = bool(PLANT_RX.search(_norm_digits(text).lower()))
        has_percent = ex.get("percent") is not None or ex.get("loss_pct") is not None
        place_found = self._community_in(ex, text)
        plant_event = plant_words and (has_percent or bool(ex.get("fully_offline")) or loss is not None)
        if place_found and not plant_event:
            intent = "community_status"
        elif intent == "crisis_report" and not plant_event:
            intent = "community_status" if place_found else "city_status"
        has_crisis_numbers = intent == "crisis_report" and (loss is not None or days is not None)
        if intent != "crisis_report":
            loss, days = None, None
        if ex.get("hour") is not None and 0 <= int(ex["hour"]) <= 23:
            hour = int(ex["hour"])
        day = max(0, min(day, len(self.plan["days"]) - 1))
        if hour is None:
            hour = 18
        if intent == "community_status" or (intent != "crisis_report" and not has_crisis_numbers and self._community_in(ex, text)):
            return self._community_status(ex, text, day, hour, trace)
        if intent == "city_status" or (intent == "other" and not has_crisis_numbers):
            return self._city_status(day, hour, trace)
        if not has_crisis_numbers:
            return {"reply": "I could not find the outage size or duration in that message. Tell me, for example: "
                             "'Jebel Ali down to 20% for about 6 days', or ask about an area: 'check community 365'.",
                    "trace": trace, "plan": None, "mode": "template"}
        kw = {"loss": max(0.0, min(100.0, float(loss))) / 100 if loss is not None else None,
              "announced_days": max(1, min(30, int(days))) if days else None,
              "reserve": ex.get("reserve"), "season": ex.get("season")}
        t0 = time.time()
        plan = self.set_crisis(**kw)
        trace.append({"step": "act", "tool": "run_plan", "ms": int(1000 * (time.time() - t0)),
                      "input": {k: v for k, v in kw.items() if v is not None}})
        facts = self.brief_facts()
        reply, mode = self._write(BRIEF_SYSTEM, facts, self.brief_template(facts), trace)
        return {"reply": reply, "trace": trace, "plan": plan, "mode": mode}

    # -------------------------------------------------- operator questions
    @staticmethod
    def _lookup(ex: dict, text: str) -> dict:
        for src in (ex.get("place") or "", text):
            m = re.search(r"\b(\d{3})\b", _norm_digits(src))
            if m and m.group(1) in city.by_id():
                return {"match": m.group(1), "candidates": [m.group(1)]}
        found = city.find_community(ex.get("place") or "")
        if not found["match"] and not found["candidates"]:
            found = city.find_community(text)
        return found

    def _community_in(self, ex: dict, text: str) -> bool:
        f = self._lookup(ex, text)
        return bool(f["match"] or f["candidates"])

    def _community_status(self, ex: dict, text: str, day: int, hour: int, trace: list) -> dict:
        found = self._lookup(ex, text)
        trace.append({"step": "act", "tool": "find_community", "input": ex.get("place") or text[:60], "output": found})
        if not found["match"]:
            out = self._clarify(found["candidates"], "en", trace)
            out["plan"] = None
            return out
        cid = found["match"]
        c = city.by_id()[cid]
        d = self.plan["days"][day]
        row = d["rows"][cid]
        wins = d["windows"][cid]
        flowing = bool(row[hour])
        nxt, nxt_label = None, None
        if not flowing:
            later = [h for h in range(hour + 1, 24) if row[h]]
            if later:
                nxt, nxt_label = later[0], f"{later[0]:02d}:00 today"
            elif day + 1 < len(self.plan["days"]):
                tom = [h for h in range(24) if self.plan["days"][day + 1]["rows"][cid][h]]
                if tom:
                    nxt, nxt_label = tom[0], f"{tom[0]:02d}:00 tomorrow"
        on_now = sum(1 for r in d["rows"].values() if r[hour])
        hours = sum(row)
        needs_here = [n for n in self.needs if n["community"] == cid and n["status"] != "rejected"]
        q = city._norm(f"{ex.get('place') or ''} {text}")
        alias = next((a for a in sorted(c.get("aliases", []), key=len, reverse=True)
                      if len(city._norm(a)) >= 3 and re.search(rf"(^|\s){re.escape(city._norm(a))}($|\s)", q)), None)
        label = f"{alias}, in {c['name_en']} (community {cid})" if alias else f"{c['name_en']} (community {cid})"
        facts = {
            "community": label,
            "residents": c["population"],
            "day": day + 1,
            "time_asked": f"{hour:02d}:00",
            "water_flowing_at_that_time": "yes" if flowing else "no",
            "water_windows_today": "normal supply all day" if hours == 24 else wins,
            "next_water_starts_at": None if flowing else nxt_label,
            "hours_of_supply_today": hours,
            "litres_per_person_today": round(d["lpcd"]),
            "why": ("Supply is normal, no rotation." if hours == 24 else
                    f"Water is rationed by rotation like falaj shares: every community gets {hours} hours today, "
                    f"start times are spread over the day so pressure holds, and the order rotates daily. "
                    f"{on_now} of 224 communities have water at {hour:02d}:00."),
            "hospitals_in_area_on_continuous_supply": c["hospitals"] or None,
            "priority_households_in_area": [f"{n['type_label']} ({n['status']})" for n in needs_here] or None,
        }
        facts["_times"] = list(wins) + ([f"{nxt:02d}:00"] if nxt is not None else []) + [f"{hour:02d}:00"]
        facts["_litres"] = [d["lpcd"]]
        trace.append({"step": "act", "tool": "get_community_plan", "input": {"community": cid, "day": day + 1, "hour": hour},
                      "output": {k: v for k, v in facts.items() if not k.startswith("_")}})
        f = facts
        if hours == 24:
            tmpl = f"{f['community']}: normal supply all day on day {f['day']}, {f['litres_per_person_today']} L per person."
        elif flowing:
            tmpl = (f"{f['community']}: water is flowing now ({f['time_asked']}). Today's windows: {', '.join(wins)}, "
                    f"{f['litres_per_person_today']} L per person. {f['why']}")
        else:
            tmpl = (f"{f['community']} is waiting for its turn at {f['time_asked']}. Its water starts at "
                    f"{f['next_water_starts_at']} (today's {'windows were' if 'tomorrow' in (f['next_water_starts_at'] or '') else 'windows'}: {', '.join(wins)}), {f['litres_per_person_today']} L per person. "
                    f"{f['why']}")
        if c["hospitals"]:
            tmpl += " Hospitals here stay on continuous supply."
        reply, mode = self._write(OPS_SYSTEM, facts, tmpl, trace)
        return {"reply": reply, "trace": trace, "plan": None, "mode": mode, "community": cid, "day": day}

    def _city_status(self, day: int, hour: int, trace: list) -> dict:
        d = self.plan["days"][day]
        a = self.plan["policies"]["arif"]
        on = [cid for cid, r in d["rows"].items() if r[hour]]
        pop_on = sum(city.by_id()[c]["population"] for c in on)
        biggest = sorted(on, key=lambda c: -city.by_id()[c]["population"])[:5]
        sp = d["split_mig"]
        facts = {
            "day": day + 1, "time_asked": f"{hour:02d}:00",
            "outage_in_progress": "yes" if d["in_outage"] else "no, plants restored",
            "communities_with_water_now": f"{len(on)} of 224",
            "residents_with_water_now": pop_on,
            "largest_communities_with_water_now": [city.by_id()[c]["name_en"] for c in biggest],
            "litres_per_person_today": round(d["lpcd"]),
            "water_in_reservoirs_end_of_day_MIG": round(a["storage_mig"][day]),
            "homes_MIG_today": sp["homes"], "business_and_government_MIG_today": sp["business_gov"],
            "hospitals": "100% on continuous supply" if a["hospital_pct"][day] >= 99.5 else f"{round(a['hospital_pct'][day])}%",
            "priority_households_pending": sum(1 for n in self.needs if n["status"] == "pending"),
        }
        facts["_times"] = [f"{hour:02d}:00"]
        facts["_litres"] = [d["lpcd"]]
        trace.append({"step": "act", "tool": "city_status", "input": {"day": day + 1, "hour": hour},
                      "output": {k: v for k, v in facts.items() if not k.startswith("_")}})
        tmpl = (f"Day {facts['day']}, {facts['time_asked']}: {facts['communities_with_water_now']} communities "
                f"({facts['residents_with_water_now']:,} residents) have water flowing, including "
                f"{', '.join(facts['largest_communities_with_water_now'][:3]) or 'none'}. Allowance today is "
                f"{facts['litres_per_person_today']} L per person; hospitals {facts['hospitals']}; "
                f"{facts['water_in_reservoirs_end_of_day_MIG']} MIG left in the reservoirs at the end of the day. "
                f"{facts['priority_households_pending']} priority households waiting for approval.")
        reply, mode = self._write(OPS_SYSTEM, facts, tmpl, trace)
        return {"reply": reply, "trace": trace, "plan": None, "mode": mode, "day": day}

    def brief_facts(self) -> dict:
        p, c = self.plan, self.crisis
        a, n = p["policies"]["arif"]["summary"], p["policies"]["no_plan"]["summary"]
        e = p["policies"]["equal_cut"]["summary"]
        today = p["days"][0]["lpcd"]
        facts = {
            "capacity_lost_pct": round(c.loss * 100),
            "announced_outage_days": c.announced_days,
            "strategic_reserve": "available" if c.reserve else "not available",
            "arif_today_litres_per_person": round(today),
            "arif_lowest_day_litres_per_person": round(a["min_lpcd"]),
            "uae_emergency_level_litres": EMERGENCY_LPCD, "uae_extreme_minimum_litres": EXTREME_LPCD,
            "hospitals_supply_pct": round(a["hospital_min_pct"]),
            "no_plan_taps_run_dry_on_day": n["dry_day"] or "never in this scenario",
            "no_plan_hospitals_lowest_pct": round(n["hospital_min_pct"]),
            "equal_cut_lowest_day_litres_per_person": round(e["min_lpcd"]),
            "safety_margin": "Arif plans for the outage lasting 1.5x longer than announced (at least 2 extra days) and re-plans daily",
        }
        facts["_times"] = []
        facts["_litres"] = [today, a["min_lpcd"], EMERGENCY_LPCD, EXTREME_LPCD, e["min_lpcd"], n["min_lpcd"],
                            p["normal_lpcd"], a["mean_lpcd"]]
        return facts

    @staticmethod
    def brief_template(f: dict) -> str:
        dry = f["no_plan_taps_run_dry_on_day"]
        return (f"Plan ready for a {f['capacity_lost_pct']}% loss lasting about {f['announced_outage_days']} days "
                f"(reserve {f['strategic_reserve']}). Every person gets {f['arif_today_litres_per_person']} L today, "
                f"never less than {f['arif_lowest_day_litres_per_person']} L/day, and hospitals stay at "
                f"{f['hospitals_supply_pct']}%. With no plan, "
                + (f"taps run dry on day {dry} and hospitals fall to {f['no_plan_hospitals_lowest_pct']}%. "
                   if isinstance(dry, int) else f"hospitals fall to {f['no_plan_hospitals_lowest_pct']}%. ")
                + "Arif keeps a safety margin in case repairs take longer, and re-plans every day.")

    # -------------------------------------------------- resident
    def resident(self, text: str, day: int = 0, home: str | None = None) -> dict:
        """home: the resident's community from their login, used when the message names no place."""
        trace = []
        ex, used_llm = self._extract(RESIDENT_SYSTEM, text, RESIDENT_SCHEMA, rule_resident, trace)
        lang = ex.get("language") or _lang(text)
        if lang not in ("ar", "en"):
            lang = _lang(text)
        # find the community: the model's place first, then the whole message
        found = city.find_community(ex.get("place") or "")
        if not found["match"] and not found["candidates"]:
            found = city.find_community(text)
        if not found["match"] and not found["candidates"] and home in city.by_id():
            found = {"match": home, "candidates": [home], "from": "resident's registered community"}
        trace.append({"step": "act", "tool": "find_community", "input": ex.get("place") or text[:60], "output": found})
        if not found["match"]:
            return self._clarify(found["candidates"], lang, trace)
        cid = found["match"]
        c = city.by_id()[cid]
        if ex.get("day") == "tomorrow":
            day += 1
        day = max(0, min(day, len(self.plan["days"]) - 1))
        registered = None
        need = ex.get("need_type")
        if need not in NEED_TYPES:   # second opinion from the keyword rules
            need = rule_resident(text)["need_type"]
        if need:
            registered = self._register_need(cid, need, int(ex.get("persons") or 1), text)
            trace.append({"step": "act", "tool": "register_need", "output": registered})
        facts = self.resident_facts(cid, day, lang, registered)
        trace.append({"step": "act", "tool": "get_community_plan", "input": {"community": c["name_en"], "day": day + 1},
                      "output": {k: v for k, v in facts.items() if not k.startswith("_")}})
        name = {"ar": "Arabic", "en": "English"}[lang]
        reply, mode = self._write(REPLY_SYSTEM.format(lang_name=name), facts, self.resident_template(facts, lang), trace)
        return {"reply": reply, "trace": trace, "mode": mode, "community": cid, "day": day, "lang": lang,
                "need": registered}

    def resident_facts(self, cid: str, day: int, lang: str, registered: dict | None) -> dict:
        c = city.by_id()[cid]
        d = self.plan["days"][day]
        wins = d["windows"][cid]
        nxt = self.plan["days"][day + 1]["windows"][cid] if day + 1 < len(self.plan["days"]) else None
        normal = all(w == "00:00-24:00" for w in wins)
        facts = {
            "community": c["name_ar"] if lang == "ar" else c["name_en"],
            "day": day + 1,
            "water_windows_today": "normal supply all day" if normal else wins,
            "litres_per_person_today": round(d["lpcd"]),
            "water_windows_next_day": (None if nxt is None else ("normal supply all day" if all(w == "00:00-24:00" for w in nxt) else nxt)),
            "advice": "Fill the building tank during your window; use water for drinking, cooking and hygiene first.",
            "hospitals_in_area_on_continuous_supply": c["hospitals"] or None,
        }
        if registered:
            facts["registered_need"] = {"type": NEED_LABELS[registered["type"]][lang], "persons": registered["persons"],
                                        "status": "sent to the operator for approval", "reference": registered["id"]}
        facts["_times"] = list(wins) + list(nxt or [])
        facts["_litres"] = [d["lpcd"]]
        return facts

    @staticmethod
    def resident_template(f: dict, lang: str) -> str:
        w = f["water_windows_today"]
        if lang == "ar":
            when = "إمداد طبيعي طوال اليوم" if isinstance(w, str) else "، ".join(w)
            s = f"{f['community']}: موعد وصول المياه اليوم {when}. حصتك {f['litres_per_person_today']} لتر للشخص في اليوم."
            if f.get("hospitals_in_area_on_continuous_supply"):
                s += " المستشفيات في منطقتك على إمداد مستمر."
            if f.get("registered_need"):
                s += f" تم تسجيل حالة ({f['registered_need']['type']}) وإرسالها للمشغّل للموافقة، رقم المرجع {f['registered_need']['reference']}."
            return s + " املأ خزان المبنى خلال موعدك."
        when = "normal supply all day" if isinstance(w, str) else ", ".join(w)
        s = f"{f['community']}: your water comes today {when}. Your allowance is {f['litres_per_person_today']} L per person per day."
        if f.get("hospitals_in_area_on_continuous_supply"):
            s += " Hospitals in your area stay on continuous supply."
        if f.get("registered_need"):
            s += (f" I have registered your household ({f['registered_need']['type']}) and sent it to the operator "
                  f"for approval, reference {f['registered_need']['reference']}.")
        return s + " Fill your building tank during your window."

    # -------------------------------------------------- public notice (case study)
    def notice(self, cid: str, day: int = 0) -> dict:
        """Draft a bilingual public notice for one community. The LLM writes it from the plan's facts;
        the guardrail checks every time and litre figure, and the code template replaces it if anything is off."""
        out, trace = {}, []
        for lang, name, opener in (("en", "English", "DEWA water notice for"), ("ar", "Arabic", "إشعار من هيئة كهرباء ومياه دبي لمنطقة")):
            facts = self.resident_facts(cid, day, lang, None)
            facts["cause"] = ("damage at the Jebel Ali desalination plants" if lang == "en"
                              else "أضرار في محطات تحلية المياه في جبل علي")
            sub = []
            text, mode = self._write(NOTICE_SYSTEM.format(lang_name=name, opener=opener), facts,
                                     self.notice_template(facts, lang), sub)
            for t in sub:
                t["lang"] = lang
            trace += sub
            out[lang] = text
            out[f"mode_{lang}"] = mode
        return {**out, "trace": trace, "community": cid, "day": day}

    @staticmethod
    def notice_template(f: dict, lang: str) -> str:
        w = f["water_windows_today"]
        if lang == "ar":
            when = "إمداد طبيعي طوال اليوم" if isinstance(w, str) else "، ".join(w)
            s = (f"إشعار من هيئة كهرباء ومياه دبي لمنطقة {f['community']}: بسبب أضرار في محطات التحلية في جبل علي، توزَّع المياه بالدور. "
                 f"موعد المياه اليوم: {when}. الحصة: {f['litres_per_person_today']} لتر للشخص. "
                 "املأ خزان المبنى خلال موعدك واستخدم المياه للشرب والطبخ والنظافة أولاً.")
            if f.get("hospitals_in_area_on_continuous_supply"):
                s += " المستشفيات على إمداد مستمر."
            return s
        when = "normal supply all day" if isinstance(w, str) else ", ".join(w)
        s = (f"DEWA water notice for {f['community']}: because of damage at the Jebel Ali desalination plants, water is shared by turns. "
             f"Your water today: {when}. Allowance: {f['litres_per_person_today']} L per person. "
             "Fill your building tank during your window and use water for drinking, cooking and hygiene first.")
        if f.get("hospitals_in_area_on_continuous_supply"):
            s += " Hospitals stay on continuous supply."
        return s

    def _clarify(self, cands: list[str], lang: str, trace: list) -> dict:
        names = [city.by_id()[c]["name_ar" if lang == "ar" else "name_en"] for c in cands[:5]]
        if lang == "ar":
            reply = ("أي منطقة تقصد؟ " + " أو ".join(names)) if names else "في أي منطقة من دبي تسكن؟"
        else:
            reply = ("Which one do you mean: " + ", ".join(names) + "?") if names else "Which Dubai community do you live in?"
        trace.append({"step": "answer", "by": "clarifying question"})
        return {"reply": reply, "trace": trace, "mode": "clarify", "community": None, "candidates": cands[:5], "lang": lang}

    # -------------------------------------------------- needs
    def _register_need(self, cid: str, need: str, persons: int, message: str) -> dict:
        with self.lock:
            for n in self.needs:   # same household reporting twice
                if n["community"] == cid and n["type"] == need and n["message"] == message:
                    return n
            n = {"id": f"N{next(self.ids):03d}", "community": cid, "community_name": city.by_id()[cid]["name_en"],
                 "type": need, "type_label": NEED_LABELS[need]["en"], "persons": max(1, min(persons, 20)),
                 "status": "pending", "message": message}
            self.needs.append(n)
            return n

    def decide_need(self, nid: str, approve: bool) -> dict:
        n = next((x for x in self.needs if x["id"] == nid), None)
        if n is None:
            raise KeyError(nid)
        before = self.plan["days"][0]["lpcd"]
        n["status"] = "approved" if approve else "rejected"
        self.set_crisis(loss=self.crisis.loss, announced_days=self.crisis.announced_days,
                        actual_days=self.crisis.actual_days, season=self.crisis.season, reserve=self.crisis.reserve)
        after = self.plan["days"][0]["lpcd"]
        return {"need": n, "lpcd_before": before, "lpcd_after": after}

    def state(self) -> dict:
        return {"crisis": self.plan["crisis"], "needs": self.needs, "llm": {"label": self.llm.label, **self.llm.status()}}
