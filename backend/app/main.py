"""Arif API.  Run from the repo root:  uvicorn backend.app.main:app --port 8000   then open http://127.0.0.1:8000"""
from __future__ import annotations

from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from backend.arif import city, config
from backend.arif.agent import ArifDesk

ROOT = Path(__file__).resolve().parents[2]
DIST = ROOT / "frontend" / "dist"

app = FastAPI(title="Arif - AI water keeper for Dubai")
desk = ArifDesk()

SOURCES = [
    {"what": "Desalination capacity 495 MIGD (end-2025)", "source": "DEWA Annual Statistics Booklet 2025"},
    {"what": "Average demand 442.48 MIGD, record peak 487 MIG (2025)", "source": "DEWA Sustainability Report 2025; DEWA FY2025 results"},
    {"what": "Storage 1,062 MIG (2025)", "source": "DEWA Annual Statistics Booklet 2025"},
    {"what": "Water use by category 2025: residential 62.5%, commercial 28.7%, industrial 2.9%, others 5.9%; 8% network losses", "source": "DEWA Annual Statistics Booklet 2025"},
    {"what": "Strategic aquifer reserve 50 MIGD for 90 days (planned)", "source": "DEWA, 2021"},
    {"what": "Emergency 91 L, extreme emergency 30 L per person per day", "source": "UAE Water Security Strategy 2036"},
    {"what": "Population 4,580,300 (end-2025)", "source": "Dubai Data and Statistics Establishment"},
    {"what": "Population by community (2022, scaled to 2025 total)", "source": "Dubai Statistics Center via Dubai Pulse"},
    {"what": "224 communities, official numbers, Arabic and English names", "source": "Dubai Municipality GIS layer via Dubai Data (Open Data Licence)"},
    {"what": "6,400 hospital beds in 52 hospitals (2021)", "source": "Dubai Health Authority"},
    {"what": "300 L per hospital bed per day", "source": "WHO guidance for health-care facilities (220-300 L)"},
]


class CrisisIn(BaseModel):
    loss: float = Field(0.8, ge=0, le=1)
    announced_days: int = Field(6, ge=1, le=30)
    actual_days: int | None = Field(None, ge=1, le=30)
    season: str = Field("summer", pattern="^(summer|average)$")
    reserve: bool = True


class TextIn(BaseModel):
    text: str = Field(..., min_length=1, max_length=1000)
    day: int = Field(0, ge=0, le=60)
    hour: int | None = Field(None, ge=0, le=23)
    community: str | None = Field(None, max_length=5)


class NoticeIn(BaseModel):
    community: str = Field(..., min_length=1, max_length=5)
    day: int = Field(0, ge=0, le=60)


class ProviderIn(BaseModel):
    provider: str = Field(..., pattern="^(ollama|gemini|none)$")


@app.get("/api/city")
def get_city():
    gj = city.geojson()
    return {"geojson": gj, "hospitals": city.hospitals(), "sources": SOURCES,
            "constants": {"capacity_migd": config.DESAL_CAPACITY_MIGD, "storage_mig": config.STORAGE_MIG,
                          "emergency_lpcd": config.EMERGENCY_LPCD, "extreme_lpcd": config.EXTREME_LPCD,
                          "population": city.total_population(), "hospital_beds": config.HOSPITAL_BEDS}}


@app.get("/api/state")
def get_state():
    return {**desk.state(), "plan": desk.plan}


@app.post("/api/plan")
def post_plan(c: CrisisIn):
    plan = desk.set_crisis(loss=c.loss, announced_days=c.announced_days, actual_days=c.actual_days,
                           season=c.season, reserve=c.reserve)
    return {**desk.state(), "plan": plan}


@app.post("/api/operator")
def post_operator(m: TextIn):
    r = desk.operator(m.text, m.day, m.hour)
    return {**r, "state": desk.state(), "plan": desk.plan}


@app.post("/api/resident")
def post_resident(m: TextIn):
    r = desk.resident(m.text, m.day, m.community)
    return {**r, "state": desk.state()}


@app.post("/api/notice")
def post_notice(m: NoticeIn):
    try:
        return desk.notice(m.community, m.day)
    except (KeyError, IndexError):
        raise HTTPException(404, "no such community or day")


@app.post("/api/needs/{nid}/{decision}")
def post_need(nid: str, decision: str):
    if decision not in ("approve", "reject"):
        raise HTTPException(400, "decision must be approve or reject")
    try:
        r = desk.decide_need(nid, decision == "approve")
    except KeyError:
        raise HTTPException(404, "no such need")
    return {**r, "state": desk.state(), "plan": desk.plan}


@app.post("/api/llm")
def post_llm(p: ProviderIn):
    desk.set_provider(p.provider)
    return desk.state()


if DIST.exists():
    app.mount("/assets", StaticFiles(directory=DIST / "assets"), name="assets")

    @app.get("/")
    def index():
        return FileResponse(DIST / "index.html")
