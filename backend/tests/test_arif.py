"""Run from the repo root:  python -m pytest backend/tests -q"""
import pytest

from backend.arif import city
from backend.arif.agent import ArifDesk, guardrail, rule_operator, rule_resident
from backend.arif.config import EXTREME_LPCD, POPULATION_TOTAL, STORAGE_FLOOR_FRAC, STORAGE_MIG
from backend.arif.planner import Crisis, build_plan, schedule, simulate, windows_text


# ------------------------------------------------------------------ real data
def test_real_communities_loaded():
    cs = city.communities()
    assert len(cs) == 224
    assert abs(city.total_population() - POPULATION_TOTAL) < 50
    assert all(c["name_ar"] and c["name_en"] for c in cs)
    assert len(city.hospitals()) >= 15


@pytest.mark.parametrize("q,expect", [
    ("Al Nahda Second", "241"), ("النهدة الثانية", "241"), ("انا في الكرامة", "318"), ("Dubai Marina", "392"),
    ("I live in Al Qusais near the park", "232"), ("JVC", "681"), ("mirdif", "251"),
])
def test_find_community(q, expect):
    assert city.find_community(q)["match"] == expect


def test_ambiguous_community_asks():
    r = city.find_community("water in Al Nahda?")
    assert r["match"] is None and set(r["candidates"]) == {"231", "241"}


# ------------------------------------------------------------------ planner
@pytest.mark.parametrize("cr", [Crisis(1.0, 7, 7, "summer", False), Crisis(1.0, 7, 10, "summer", False),
                                Crisis(0.8, 6, 10, "summer", True), Crisis(0.5, 7, 7, "average", True)])
def test_arif_protects_hospitals_and_storage(cr):
    s = simulate(cr, "arif")
    assert s["summary"]["hospital_min_pct"] >= 99.9
    assert min(s["storage_mig"]) >= STORAGE_FLOOR_FRAC * STORAGE_MIG - 1e-6


def test_arif_survives_overrun_when_equal_cut_runs_dry():
    cr = Crisis(1.0, 7, 10, "summer", False)          # announced 7 days, actually 10, no reserve
    arif, eq, none = (simulate(cr, p)["summary"] for p in ("arif", "equal_cut", "no_plan"))
    assert eq["min_lpcd"] == 0 and none["min_lpcd"] == 0          # both run the tanks dry
    assert arif["min_lpcd"] > 20 and arif["hospital_min_pct"] >= 99.9 # Arif still delivers water, hospitals kept


def test_registered_needs_are_served():
    cr = Crisis(1.0, 7, 7, "summer", False, needs=[{"community": "241", "type": "home_dialysis", "persons": 3}])
    assert simulate(cr, "arif")["summary"]["needs_min_pct"] >= 99.9


def test_schedule_and_windows():
    rows = schedule(91, 252, 0)
    assert len(rows) == 224 and all(sum(r) == sum(rows["241"]) for r in rows.values())
    assert all(sum(r) == 24 for r in schedule(252, 252, 0).values())
    assert windows_text([1] * 3 + [0] * 18 + [1] * 3) == ["21:00-03:00"]
    assert windows_text([0] * 20 + [1] * 4) == ["20:00-24:00"]
    # rotation: the start hour of a community changes from day to day
    assert schedule(91, 252, 0)["241"] != schedule(91, 252, 1)["241"]


# ------------------------------------------------------------------ agent (no LLM needed)
def test_rule_parsers():
    assert rule_operator("Jebel Ali down to 20% for about 6 days, no reserve")["loss_pct"] == 80
    assert rule_operator("Jebel Ali down to 20% for about 6 days, no reserve")["announced_days"] == 6
    assert rule_operator("Jebel Ali down to 20% for about 6 days, no reserve")["reserve"] is False
    assert rule_resident("والدي على غسيل كلوي في النهدة")["need_type"] == "home_dialysis"
    assert rule_resident("my baby needs water")["need_type"] == "infant"


def test_loss_arithmetic_done_in_code():
    from backend.arif.agent import loss_from_extraction
    assert loss_from_extraction({"percent": 20, "percent_means": "remaining"}, "") == 80
    assert loss_from_extraction({"percent": 60, "percent_means": "lost"}, "") == 60
    assert loss_from_extraction({"percent": None, "percent_means": None, "fully_offline": True}, "") == 100
    assert loss_from_extraction({"percent": 20, "percent_means": None}, "Jebel Ali down to 20%") == 80


def test_guardrail_catches_invented_numbers():
    facts = {"_times": ["17:00-23:00"], "_litres": [91.0]}
    assert guardrail("Your water comes 17:00-23:00, 91 L per person.", facts) == []
    assert guardrail("Your water comes 18:00-23:00.", facts)
    assert guardrail("You get 150 litres.", facts)
    assert guardrail("حصتك ٩١ لتر", facts) == []


class FakeLLM:
    """Stands in for Ollama/Gemini in tests: returns fixed JSON and a reply with a wrong time."""
    label = "fake"

    def __init__(self, reply):
        self.reply = reply

    def status(self):
        return {"ok": True, "detail": "fake"}

    def json(self, system, user, schema):
        if "operator" in system:
            return {"percent": None, "percent_means": None, "fully_offline": True, "announced_days": 7,
                    "reserve": False, "season": "summer"}
        return {"place": "Al Nahda Second", "language": "en", "intent": "report_need", "need_type": "home_dialysis",
                "persons": 1, "day": "today"}

    def text(self, system, user):
        return self.reply


def test_agent_pipeline_and_guardrail_replacement():
    d = ArifDesk("none")
    d.llm = FakeLLM("Water comes at 03:00-04:00 and you get 999 L.")   # invented facts
    r = d.operator("Jebel Ali hit, fully offline for a week, no reserve")
    assert r["plan"]["crisis"]["loss"] == 1.0 and r["mode"] == "template"
    r = d.resident("Al Nahda Second, father on dialysis")
    assert r["community"] == "241" and r["need"]["status"] == "pending"
    assert r["mode"] == "template" and any(s["step"] == "check" and not s["ok"] for s in r["trace"])
    out = d.decide_need(r["need"]["id"], True)
    assert out["need"]["status"] == "approved"
    assert d.plan["crisis"]["needs"][0]["community"] == "241"


def test_build_plan_shape():
    p = build_plan(Crisis(0.8, 6, 6, "summer", True))
    assert set(p["policies"]) == {"arif", "equal_cut", "no_plan"}
    assert len(p["days"]) == 6 + 3 and len(p["days"][0]["windows"]) == 224


def test_api_smoke():
    from fastapi.testclient import TestClient
    from backend.app.main import app, desk
    desk.set_provider("none")
    c = TestClient(app)
    assert c.get("/api/city").status_code == 200
    r = c.post("/api/operator", json={"text": "Jebel Ali down to 20% for 6 days"}).json()
    assert r["plan"]["crisis"]["loss"] == pytest.approx(0.8)
    r = c.post("/api/resident", json={"text": "متى تصل المياه في الكرامة؟"}).json()
    assert r["community"] == "318" and r["lang"] == "ar"


def test_operator_questions_are_answered_from_the_plan():
    d = ArifDesk("none")
    d.operator("Jebel Ali fully offline for a week, reserve available")
    r = d.operator("community 365 is waiting for water, check that", 1, 18)
    assert r["community"] == "365" and "365" in r["reply"] and r["plan"] is None
    w = d.plan["days"][1]["windows"]["365"][0]
    assert w.split("-")[0] in r["reply"] or "flowing now" in r["reply"]
    r = d.operator("which areas have water right now?", 1, 3)
    assert "of 224" in r["reply"] and "03:00" in r["reply"]
    r = d.operator("is Mirdif getting water at 9pm?", 1, 18)
    assert r["community"] == "251" and "21:00" in r["reply"]


class MisreadingLLM(FakeLLM):
    """Simulates the small model mistaking a question about one area for an outage report."""
    def json(self, system, user, schema):
        if "operator" in system:
            return {"intent": "crisis_report", "place": "springs 1", "hour": None, "percent": None,
                    "percent_means": None, "fully_offline": True, "announced_days": None, "reserve": None, "season": None}
        return super().json(system, user, schema)


def test_area_question_never_replans_the_city():
    d = ArifDesk("none")
    d.operator("Jebel Ali down to 20% for 6 days")
    before = d.plan["crisis"]["loss"]
    d.llm = MisreadingLLM("ok")
    r = d.operator("what happened to springs 1 the water is not there?", 0, 18)
    assert d.plan["crisis"]["loss"] == before and r["plan"] is None
    assert r["community"] == "394"


def test_public_notice_is_written_by_the_llm_and_checked():
    d = ArifDesk("none")
    win = d.plan["days"][0]["windows"]["241"][0]
    lit = round(d.plan["days"][0]["lpcd"])
    d.llm = FakeLLM(f"DEWA water notice for Al Nahda Second: water today {win}, {lit} L per person.")
    r = d.notice("241", 0)
    assert r["mode_en"] == "llm" and r["mode_ar"] == "llm"
    assert all(s["ok"] for s in r["trace"] if s["step"] == "check")
    d.llm = FakeLLM("DEWA water notice: water at 03:00-04:00, 999 L each.")   # invented facts
    r = d.notice("241", 0)
    assert r["mode_en"] == "template" and win in r["en"] and "999" not in r["en"]
