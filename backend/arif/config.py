"""Every number Arif uses, with where it comes from.

REAL  = published figure (source given)
ASSUMPTION = our modelling choice, stated openly in the README and the UI
"""
from __future__ import annotations

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "backend" / "data"
RAW_DIR = DATA_DIR / "raw"

M3_PER_MIG = 4546.09            # 1 million imperial gallons = 4,546.09 m3
L_PER_MIG = M3_PER_MIG * 1000

# ---------------------------------------------------------------- REAL: DEWA
DESAL_CAPACITY_MIGD = 495.0     # DEWA installed desalination capacity, end-2025 (Annual Statistics 2025)
AVG_DEMAND_MIGD = 442.48        # DEWA average daily desalinated water demand 2025 (Sustainability Report 2025)
PEAK_DEMAND_MIGD = 487.0        # DEWA record daily peak demand 2025
STORAGE_MIG = 1062.0            # DEWA water storage capacity 2025 (Annual Statistics Booklet 2025)

# DEWA water consumption by category, 2025 (MIG per year, billed at the meter) - Annual Statistics Booklet 2025
CONSUMPTION_2025_MIG = {"residential": 92_857, "commercial": 42_548, "industrial": 4_356, "others": 8_709}
DESAL_PRODUCED_2025_MIG = 161_505   # desalinated water supplied to the system in 2025
# share of produced water that reaches a meter (the rest is network losses / non-revenue water)
DELIVERY_EFFICIENCY = sum(CONSUMPTION_2025_MIG.values()) / DESAL_PRODUCED_2025_MIG     # ~0.919
RESIDENTIAL_SHARE = CONSUMPTION_2025_MIG["residential"] / sum(CONSUMPTION_2025_MIG.values())  # ~0.625
STRATEGIC_RESERVE_MIGD = 50.0   # DEWA aquifer storage & recovery: 50 MIGD for 90 days (planned, DEWA 2021)

# ---------------------------------------------------------------- REAL: population
POPULATION_TOTAL = 4_580_300    # Dubai Data and Statistics Establishment, resident population end-2025
POPULATION_BASE_YEAR = "2022"   # latest year with per-community figures (DSC via Dubai Pulse)

# ---------------------------------------------------------------- REAL: UAE Water Security Strategy 2036
EMERGENCY_LPCD = 91.0           # "91 litres of water per person per day in cases of emergency"
EXTREME_LPCD = 30.0             # "30 litres per person per day in cases of extreme emergencies"

# ---------------------------------------------------------------- REAL: hospitals
HOSPITAL_BEDS = 6400            # DHA: 52 hospitals, 6,400 beds (2021 statistics, published Nov 2022)
HOSPITAL_L_PER_BED = 300.0      # WHO: 220-300 L per bed per day for in-patient care (upper end)

# ---------------------------------------------------------------- derived
# Normal household water per resident = DEWA residential consumption / population  (~252 L/person/day on average)
HOME_LPCD_AVG = CONSUMPTION_2025_MIG["residential"] / 365 * L_PER_MIG / POPULATION_TOTAL

# ---------------------------------------------------------------- ASSUMPTIONS
STORAGE_START_FRAC = 0.90       # reservoirs ~90% full when the outage starts
STORAGE_FLOOR_FRAC = 0.05       # last 5% can't be pumped out (dead storage)
SAFETY_FACTOR = 1.5             # Arif plans for an outage 1.5x longer than announced ...
SAFETY_MIN_EXTRA_DAYS = 2       # ... and at least 2 days longer
PEAK_FLOW_FACTOR = 2.0          # when a community's valves are open, pipes carry up to 2x average flow
NEED_EXTRA_LPD = {              # extra litres per day per registered person (planning allowances)
    "home_dialysis": 150.0,
    "infant": 15.0,
    "elderly_or_bedridden": 25.0,
    "pregnancy": 10.0,
    "other_medical": 25.0,
}
NEED_LABELS = {
    "home_dialysis": {"en": "Home dialysis", "ar": "غسيل كلوي منزلي"},
    "infant": {"en": "Infant under 2", "ar": "رضيع"},
    "elderly_or_bedridden": {"en": "Elderly / bedridden", "ar": "مسن أو طريح الفراش"},
    "pregnancy": {"en": "Pregnancy", "ar": "حمل"},
    "other_medical": {"en": "Other medical need", "ar": "حاجة طبية أخرى"},
}

# ---------------------------------------------------------------- LLM (values come from .env, never committed)
def _load_dotenv():
    p = ROOT / ".env"
    if p.exists():
        for line in p.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                v = v.split(" #", 1)[0].strip().strip('"').strip("'")   # allow inline comments and quotes
                os.environ.setdefault(k.strip(), v)


_load_dotenv()
LLM_PROVIDER = os.environ.get("LLM_PROVIDER", "ollama").lower()       # ollama | gemini | none
OLLAMA_URL = os.environ.get("OLLAMA_URL", "http://127.0.0.1:11434")
OLLAMA_MODEL = os.environ.get("OLLAMA_MODEL", "qwen3:8b")
GEMINI_API_KEY = os.environ.get("GEMINI_API_KEY", "")
GEMINI_MODEL = os.environ.get("GEMINI_MODEL", "gemini-flash-latest")
LLM_TIMEOUT_S = float(os.environ.get("LLM_TIMEOUT_S", "60"))
