# Arif عريف: the AI water keeper for Dubai's water emergencies

**Team blank · Hack After Hours 2026 · Track: Smart Cities (infrastructure and public services)**

In the old falaj oases of Al Ain and Oman, water was scarce, so it was shared by time. The *arif* was the water keeper: he decided who got water and when, kept the public record of shares, and answered the villagers. **Arif rebuilds that keeper as an AI agent for a modern city.**

If Dubai's desalination plants go down, Arif does three things:
1. It turns the operator's one-line crisis report into a fair water plan for all 224 Dubai communities.
2. It tells every resident, in Arabic or English, exactly when their water comes and how much they get.
3. It turns residents' messages about vulnerable people (home dialysis, newborns, bedridden relatives) into priority needs that update the plan.

> The communities, populations, capacities, storage and emergency targets are **real public data** (sources below). The crisis itself is a **simulation**, and the assumptions are listed in this README and in the app.

---

## 1. Problem and track

**Track:** Smart Cities (infrastructure and public-service innovation).

Dubai drinks desalinated seawater:
- **Capacity:** DEWA's desalination capacity was **495 MIGD** at the end of 2025.
- **Demand:** average demand was **442.5 MIGD**, with a record daily peak of **487 MIG**. In summer the city runs with almost no spare capacity.
- **Storage:** **1,062 MIG** (2025), about 2.4 days of normal use.
- **People:** about **4.58 million** residents (end of 2025).
- **Threat:** in March 2026, Iranian strikes landed about 12 miles from the Jebel Ali desalination complex, which supplies almost all of that water. Red tides and oil spills have also forced Gulf desalination plants to slow down or stop.

The UAE Water Security Strategy 2036 sets the targets for such a crisis: **91 litres per person per day in an emergency** and **30 L in an extreme emergency**. A target is not a plan, though. In an outage, someone has to decide within hours how 224 communities share what is left, protect hospitals, avoid running the tanks dry if repairs take longer than announced, and explain all of this to millions of people in several languages before panic starts. Cape Town's 2018 "Day Zero" showed that communication fails first.

Who is affected: every Dubai resident, and above all people who cannot cope without water: dialysis patients, newborns, the elderly and hospital patients.

## 2. Solution and architecture

```
 Operator: "Jebel Ali down to 20% for ~6 days"        Resident: "أنا في النهدة الثانية، والدي على غسيل كلوي"
                 │                                                    │
                 ▼                                                    ▼
   ┌──────────────────────────── ARIF AGENT ───────────────────────────────────┐
   │ 1 UNDERSTAND  LLM -> structured request (JSON schema)                     │
   │ 2 ACT         tools: run_plan · find_community · get_community_plan ·     │
   │               city_status · register_need                                 │
   │ 3 ANSWER      LLM writes the reply in the user's language from tool facts │
   │ 4 CHECK       guardrail: every time and litre figure must match the plan, │
   │               otherwise the reply is replaced by the plan's own template   │
   └──────────────┬────────────────────────────────────────────────────────────┘
                  ▼
   ┌──────────── PLANNER (linear program, SciPy HiGHS, re-solved daily) ───────┐
   │ hospitals 100% → approved priority needs → 0-30 L → 30-91 L → normal use  │
   │ max-min fair across days · plans for 1.5x the announced outage            │
   └──────────────┬────────────────────────────────────────────────────────────┘
                  ▼
   Falaj-style rotation: each community gets its hours, load spread over 24 h,
   order rotates daily → map, resident replies, public schedule
```

| Part | File |
|---|---|
| Real data build (224 communities, population, map shapes, hospitals) | `backend/scripts/build_data.py` |
| Constants with sources | `backend/arif/config.py` |
| Community lookup (English, Arabic, popular names, ambiguity detection) | `backend/arif/city.py` |
| Planner, baselines, rotation schedule | `backend/arif/planner.py` |
| Agent pipeline, guardrail, priority needs | `backend/arif/agent.py` |
| LLM providers: Ollama (local) and Gemini (API) | `backend/arif/llm.py` |
| API (FastAPI), which also serves the UI | `backend/app/main.py` |
| One-screen UI (React, Leaflet, Recharts) | `frontend/src` |

**Case study (DEWA portal → "Case study").** A guided incident for 2 March 2026, built on the real strike date with hypothetical plant damage. The alert is editable, so anyone can type their own crisis. Arif reads it live with the LLM, assesses it, compares three plans, proposes tanker runs (shown moving on the map), has the LLM draft the bilingual public notice (checked by the guardrail), re-plans when repairs slip on day 3, and flags a dialysis household from a public message. A person approves every step, and each step shows "How Arif decided", including the live trace: which model read or wrote, which tools ran and whether the check passed.

**Portals:** a landing page, a DEWA operator portal and a resident portal (English and Arabic). Each has a "How to use" pop-up. The prototype login stores no passwords; a real deployment would use DEWA single sign-on and UAE Pass.

**The screen:**
- **Three numbers at the top:** what happens with no plan, what Arif gives each person, and hospital supply.
- **Live map:** a real satellite map of Dubai (switchable to a dark street map) with one point per community, at its official centroid and sized by population. Points light up when that community's water is flowing, hour by hour. A panel shows where Dubai's water goes today (homes, business and government, hospitals) against DEWA's normal split.
- **Chat:** an operator mode and a resident mode, with a "How Arif worked" trace on every reply.
- **Priority-household queue:** the operator approves or rejects needs, and the plan re-optimises.
- **"What if" panel:** repairs take longer, summer or average demand, reserve on or off.

## 3. The AI component

### What it does
1. **Understands crisis reports.** The LLM reads free text in English or Arabic, such as "running at 20%", "lost two thirds" or "a fortnight", and extracts the outage size, duration, reserve and season.
2. **Answers the operator's questions.** For example: *"Community 365 is waiting for water, check that"*, *"Why is Al Karama waiting?"*, *"Is Mirdif getting water at 9pm?"* or *"Which areas have water right now?"*. The LLM classifies the question and picks out the area and time. The tools read that community's or the city's status from the live plan: whether water is flowing, the next window, why (the rotation), reservoir level, hospitals, and pending households.
3. **Understands residents.** The LLM extracts the place, the intent, the type of vulnerable person and the language. Code then resolves the place against the official community list, and asks a clarifying question when a name is ambiguous ("Al Nahda" could be First or Second).
4. **Decides the allocation.** A linear program re-plans the whole outage every day:
   - Priority order: hospitals (6,400 beds × 300 L), then approved priority households, then the 30 L minimum, then the 91 L emergency level. Above 91 L, homes and businesses/government share what is left in proportion to their normal use. That split comes from DEWA's 2025 consumption by category: residential 62.5%, commercial 28.7%, industrial 2.9%, others 5.9%. The 8% network losses are included.
   - Water is spread fairly across days.
   - It plans for an outage 1.5× longer than announced (at least 2 extra days), so the tanks do not run dry if repairs overrun.
5. **Explains, grounded.** The LLM writes each reply from the plan's facts only. A guardrail checks every time and litre figure against the plan before anything is shown. If a figure doesn't match, Arif sends a template built from the plan, and the trace shows the replacement.
6. **Closes the loop.** A message like "my father is on home dialysis" becomes a pending priority need. When the operator approves it, the planner reserves that household's extra water from then on.

### Why this design
- **An LLM where language is messy, and exact maths where lives depend on it.** The LLM never decides who gets water. The LP does, and it guarantees the priority order. This is the same split recent research recommends: LLM agents are good at understanding context but not at producing reliable control actions directly.
- **Local first.** Ollama runs on a laptop with no internet, which suits a crisis where networks may be degraded. Gemini can be switched on with an API key for better language understanding.
- **Rules as a safety net.** If the LLM is down, rule-based parsers and templates keep Arif working, and the UI says so.

### How we tested it
Run the tests with `python -m pytest backend/tests -q` and the evaluations with `python -m backend.scripts.evaluate ...`.

**1. Planner vs baselines.** 144 scenarios: loss {50, 70, 85, 100}% × announced {3, 7, 10} days × overrun {0, +3, +6} days × {summer peak, average} × reserve {yes, no}. All three policies are simulated with the same water balance. The baselines are:
- **Equal cut:** a sensible human plan that protects hospitals and cuts everyone else equally so that storage lasts exactly the announced outage.
- **No plan:** everyone uses water normally until the tanks hit bottom.

Litres below are household water per person per day. Normal is about 252 L on an average day and 278 L at the summer peak.

| Policy | Scenarios where anyone gets < 30 L | Scenarios < 91 L | Scenarios with hospitals cut | Average lowest day (L/person) | Average L/person/day | Business & government, average worst day |
|---|---|---|---|---|---|---|
| **Arif** | **10** | **34** | **0** | **132** | **154** | 29% |
| Equal cut | 24 | 66 | 12 | 113 | 146 | 43% |
| No plan | 34 | 84 | 136 | 93 | 146 | 35% |

When repairs overrun the announcement (96 scenarios), Arif's average lowest day is **117 L**, against **82 L** for both baselines. The 10 scenarios where Arif still dips below 30 L are total losses with no reserve and repairs running late; there, the equal cut and no plan reach **0 L**.

The trade-off, stated honestly: Arif protects homes and hospitals by cutting businesses and government harder (29% of normal on their worst day, against 43% with an equal cut). It also keeps a safety margin in case repairs run late.

**2. Language understanding.** The test cases are in `backend/data/eval_cases.json`:
- a **development set** (20 operator and 30 resident messages), on which the rule-based fallback was tuned;
- a **hold-out set** (15 operator and 20 resident messages, English and Arabic), written once and never used for tuning.

| Hold-out set | Operator reports parsed exactly | Community found | Vulnerable person detected | Language |
|---|---|---|---|---|
| Rule-based fallback | 13% | 95% | 95% | 100% |

The LLM providers (Gemini, or Ollama `qwen3:8b` offline) run on the same hold-out set with one command each, for example `python -m backend.scripts.evaluate agent --provider gemini --split holdout`. Their scores depend on the model version and on API rate limits, so we report the reproducible command rather than a one-off number. In the live demo, every LLM step shows in the "How Arif decided" trace, including whether the guardrail check passed.

The rules score 100% on the development set but only 13% of operator reports on the hold-out set. Phrases like "two thirds", "a fortnight", "fell from 495 to 99 MIGD" or "ثلاثة أرباع" break them. That gap is why the LLM does the understanding.

**3. Guardrail.** Unit tests feed the agent a fake LLM that invents a time and an amount. The guardrail catches both, and the reply is replaced by the plan's template. The evaluation also counts how many real LLM replies passed or were blocked.

**4. Unit tests (25).** They cover the real-data load, community lookup in English and Arabic, hospital protection, the storage floor, the overrun case, priority needs, the rotation schedule, the parsers, the loss arithmetic, operator questions (an area question never re-plans the city), the guardrail, the full agent pipeline, the LLM-written public notice and the API.

### Limits
- Home water is split evenly per resident (DEWA's residential total ÷ population), and business water is handled city-wide. Real deployment would use DEWA's per-community meter data.
- The map tiles need internet. Offline, the map shows the points on a dark background.
- There is no pipe-level hydraulic model. Rotation windows assume pipes can carry 2× average flow while a community's valves are open.
- Community populations are 2022 figures scaled to the end-2025 total. Map points are the official community centroids.
- Popular development names (The Springs, JLT, Arabian Ranches, Motor City…) are mapped to official communities by locating them inside the official community bounding boxes. This mapping is approximate.
- Priority-need allowances (e.g. +150 L/day for home dialysis) are planning assumptions, not medical advice.

## 4. Data, models, libraries and credits

| Item | Use | Source / licence |
|---|---|---|
| 224 Dubai communities: official numbers, Arabic and English names, centroids, bounding boxes | Communities, map, lookup | Dubai Municipality GIS layer Community_20260815 via Dubai Data (data.dubai), **Dubai Data Open Data Licence**; packaged by github.com/trivoslabs/dubai-communities |
| Population by community 2018–2022 | Population per community | Dubai Statistics Center, Dubai Pulse open dataset `dsc_population_by_community-open` (copy from github.com/aidopter0/population-data) |
| Population 4,580,300 (end-2025) | Total population | Dubai Data and Statistics Establishment |
| Capacity 495 MIGD, demand 442.48 / peak 487 MIGD (2025), storage 1,062 MIG, 50 MIGD aquifer reserve (planned) | Water balance | DEWA Annual Statistics 2025, Sustainability Report 2025, FY2025 results, DEWA news (2021) |
| Water consumption by category 2025 (residential 92,857 / commercial 42,548 / industrial 4,356 / others 8,709 MIG) and 161,505 MIG desalinated | Home vs business split, network losses, home litres per person | DEWA Annual Statistics Booklet 2025 |
| Base map tiles | Map background | Esri World Imagery + World Boundaries and Places (satellite, English labels) and Esri World Dark Gray Canvas (Esri, Maxar, Earthstar Geographics, HERE, Garmin, © OpenStreetMap contributors); fallback: OpenStreetMap standard tiles (ODbL) |
| Emergency 91 L, extreme emergency 30 L per person per day | Allocation bands | UAE Water Security Strategy 2036 |
| 52 hospitals, 6,400 beds (2021) | Hospital reserve | Dubai Health Authority |
| 220–300 L per bed per day | Hospital reserve | WHO guidance for health-care facilities |
| Hospital names and locations (20 major hospitals) | Map markers | Public hospital information |
| Qwen3 8B via Ollama | Local LLM | Apache 2.0 (Qwen); Ollama MIT |
| Google Gemini API (`gemini-flash-latest`) | Optional cloud LLM | Google API terms; key kept in `.env`, never committed |
| SciPy (HiGHS) | Linear program | BSD-3 (HiGHS MIT) |
| NumPy | Arrays | BSD-3 |
| Shapely | Map build script | BSD-3 |
| FastAPI, Uvicorn, Pydantic, HTTPX | API | MIT / BSD-3 / MIT / BSD-3 |
| React, Vite, Tailwind CSS | UI | MIT |
| Leaflet | Map | BSD-2 |
| Recharts | Charts | MIT |

## 5. Team

**Team blank**

| Member | Role |
|---|---|
| Vrushank Tipnis | Full-Stack|

---

## Run it

Requires **Python 3.10+** and, for the AI, **Ollama** with `qwen3:8b` pulled (`ollama pull qwen3:8b`). Node 20+ is only needed to change the UI.

```bash
# from the repo root
python -m venv .venv
# Windows: .venv\Scripts\activate     macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
copy .env.example .env        # macOS/Linux: cp .env.example .env   (then edit if needed)

uvicorn backend.app.main:app --port 8000
# open http://127.0.0.1:8000
```

The built UI (`frontend/dist`) and the processed data (`backend/data`) are committed, so nothing else is needed. If Ollama is not running, Arif works in rule-based mode and the header says so. To use Gemini, put your key in `.env` (`LLM_PROVIDER=gemini`, `GEMINI_API_KEY=...`) or switch provider in the header.

**Evaluate and rebuild (optional)**
```bash
python -m pytest backend/tests -q
python -m backend.scripts.evaluate planner
python -m backend.scripts.evaluate agent --provider ollama      # hold-out set; add --split dev for the dev set
python -m backend.scripts.evaluate agent --provider gemini
python -m backend.scripts.build_data                            # rebuild communities.geojson from backend/data/raw
cd frontend && npm install && npm run build                     # UI dev mode: npm run dev (proxies /api to :8000)
```

**Demo script (2 minutes)**
1. Operator: *"Jebel Ali fully offline for a week, it is July, reserve available."* The plan appears.
2. Show the three numbers, then press ▶ on the map to watch the water rotate through the city.
3. Resident (Arabic): *"أنا في الكرامة، متى تصل المياه غداً؟"* Arif answers with exact hours. Open "How Arif worked".
4. Resident: *"I live in Al Nahda Second and my father is on home dialysis…"* Arif flags it, and the operator approves it.
5. What if: drag "repairs actually take" to +3 days. The equal cut runs dry, and Arif doesn't.

## Repository layout
```
backend/
  arif/       config, city, planner, agent, llm
  app/        FastAPI app
  scripts/    build_data, evaluate
  data/       communities.geojson, eval_cases.json, eval_*.json, raw/ (source datasets)
  tests/
frontend/     React app (src/) and built bundle (dist/)
pitch/        arif-pitch.pdf (Canva export)
```
