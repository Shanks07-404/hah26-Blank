"""Arif's water plan: how much water Dubai can give each day of an outage, and who gets it when.

Optimisation (linear program, SciPy HiGHS), re-solved every day of the crisis:
  priority 1  hospitals (DHA beds x WHO litres/bed)            - never rationed
  priority 2  registered priority needs (dialysis, infants...)  - verified households
  priority 3  0-30 L/person/day   (UAE strategy: extreme emergency minimum)
  priority 4  30-91 L/person/day  (UAE strategy: emergency level)
  priority 5  above 91 L: homes back to normal and businesses/government, shared in proportion to
              their normal use (DEWA 2025: residential 62.5%, commercial 28.7%, industrial 2.9%, others 5.9%)
Within each priority band the plan is max-min fair across days, so water is not spent early and missed later.
Arif plans for an outage longer than announced (safety factor) and re-plans daily as the truth is revealed.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
from scipy.optimize import linprog
from scipy.sparse import lil_matrix

from . import city
from .config import (AVG_DEMAND_MIGD, CONSUMPTION_2025_MIG, DELIVERY_EFFICIENCY, DESAL_CAPACITY_MIGD,
                     EMERGENCY_LPCD, EXTREME_LPCD, HOME_LPCD_AVG, HOSPITAL_BEDS, HOSPITAL_L_PER_BED, L_PER_MIG,
                     NEED_EXTRA_LPD, PEAK_DEMAND_MIGD, PEAK_FLOW_FACTOR, SAFETY_FACTOR, SAFETY_MIN_EXTRA_DAYS,
                     STORAGE_FLOOR_FRAC, STORAGE_MIG, STORAGE_START_FRAC, STRATEGIC_RESERVE_MIGD)

RECOVERY_DAYS = 3


@dataclass
class Crisis:
    loss: float = 0.8             # fraction of desalination capacity lost (0-1)
    announced_days: int = 6       # how long the authorities expect the outage to last
    actual_days: int | None = None  # true duration (simulation only); None = same as announced
    season: str = "summer"        # summer -> record peak demand; average -> 2025 average demand
    reserve: bool = True          # strategic aquifer reserve available
    needs: list[dict] = field(default_factory=list)   # [{community, type, persons}]

    @property
    def true_days(self) -> int:
        return self.actual_days if self.actual_days is not None else self.announced_days

    @property
    def k(self) -> float:         # demand scale vs the 2025 average day
        return PEAK_DEMAND_MIGD / AVG_DEMAND_MIGD if self.season == "summer" else 1.0


def hospital_migd() -> float:
    return HOSPITAL_BEDS * HOSPITAL_L_PER_BED / L_PER_MIG


def needs_migd(needs: list[dict]) -> float:
    return sum(NEED_EXTRA_LPD.get(n["type"], 0.0) * n.get("persons", 1) for n in needs) / L_PER_MIG


def demand_split(cr: Crisis) -> dict:
    """Normal daily demand at the tap (MIG/day), from DEWA's 2025 consumption by category."""
    pop = city.total_population()
    home_lpcd = HOME_LPCD_AVG * cr.k
    home = home_lpcd * pop / L_PER_MIG
    business = (CONSUMPTION_2025_MIG["commercial"] + CONSUMPTION_2025_MIG["industrial"]
                + CONSUMPTION_2025_MIG["others"]) / 365 * cr.k - hospital_migd()
    return {"home_lpcd": home_lpcd, "home": home, "business": max(business, 0.0), "hospital": hospital_migd(),
            "total_tap": home + max(business, 0.0) + hospital_migd()}


def normal_lpcd(cr: Crisis) -> float:
    return demand_split(cr)["home_lpcd"]


# ------------------------------------------------------------------ the LP
def solve(storage0: float, prod: np.ndarray, reserve_cap: np.ndarray, cr: Crisis) -> dict:
    """Plan over len(prod) days. Volumes in MIG; deliveries measured at the tap (network losses from DEWA 2025)."""
    T = len(prod)
    pop = city.total_population()
    dem = demand_split(cr)
    hosp, need = dem["hospital"], needs_migd(cr.needs)
    amax = pop * EXTREME_LPCD / L_PER_MIG
    bmax = pop * (EMERGENCY_LPCD - EXTREME_LPCD) / L_PER_MIG
    c_home = max(dem["home"] - amax - bmax, 0.0)
    cmax = c_home + dem["business"]               # above 91 L, homes and businesses share proportionally
    floor, cap = STORAGE_FLOOR_FRAC * STORAGE_MIG, STORAGE_MIG
    eff = DELIVERY_EFFICIENCY

    names = ["H", "N", "A", "B", "C", "R", "S"]
    off = {n: i * T for i, n in enumerate(names)}
    iuA, iuB, iuC = 7 * T, 7 * T + 1, 7 * T + 2
    nv = 7 * T + 3

    c = np.zeros(nv)
    c[off["H"]:off["H"] + T] = -1e6
    c[off["N"]:off["N"] + T] = -1e5
    c[off["A"]:off["A"] + T] = -1e3 / max(amax, 1e-9)
    c[off["B"]:off["B"] + T] = -10 / max(bmax, 1e-9)
    c[off["C"]:off["C"] + T] = -1 / max(cmax, 1e-9)
    c[off["R"]:off["R"] + T] = 1e-3
    c[off["S"] + T - 1] = -0.2 / STORAGE_MIG
    c[iuA] = -1e4 * T
    c[iuB] = -1e2 * T
    c[iuC] = -1.0 * T

    bounds = ([(0, hosp)] * T + [(0, need)] * T + [(0, amax)] * T + [(0, bmax)] * T + [(0, cmax)] * T
              + [(0, float(r)) for r in reserve_cap] + [(floor, cap)] * T + [(0, 1), (0, 1), (0, 1)])

    # S_t <= S_{t-1} + prod_t + R_t - (H+N+A+B+C)/eff      (spill allowed when storage is full)
    A_ub = lil_matrix((4 * T, nv))
    b_ub = np.zeros(4 * T)
    for t in range(T):
        A_ub[t, off["S"] + t] = 1
        if t > 0:
            A_ub[t, off["S"] + t - 1] = -1
        for n in ("H", "N", "A", "B", "C"):
            A_ub[t, off[n] + t] = 1 / eff
        A_ub[t, off["R"] + t] = -1
        b_ub[t] = prod[t] + (storage0 if t == 0 else 0.0)
        A_ub[T + t, iuA] = 1
        A_ub[T + t, off["A"] + t] = -1 / max(amax, 1e-9)
        A_ub[2 * T + t, iuB] = 1
        A_ub[2 * T + t, off["B"] + t] = -1 / max(bmax, 1e-9)
        A_ub[3 * T + t, iuC] = 1
        A_ub[3 * T + t, off["C"] + t] = -1 / max(cmax, 1e-9)
    res = linprog(c, A_ub=A_ub.tocsr(), b_ub=b_ub, bounds=bounds, method="highs")
    if res.status != 0:
        raise RuntimeError(f"planner LP failed: {res.message}")
    x = res.x
    g = lambda n: x[off[n]:off[n] + T]  # noqa: E731
    home_c = g("C") * (c_home / cmax if cmax > 0 else 0)
    home = g("A") + g("B") + home_c
    return {"hospital_migd": g("H"), "needs_migd": g("N"), "home_migd": home, "business_migd": g("C") - home_c,
            "home_lpcd": home * L_PER_MIG / pop, "reserve_migd": g("R"), "storage_mig": g("S")}


# ------------------------------------------------------------------ crisis simulation (rolling re-plan)
def _believed_remaining(cr: Crisis, t: int) -> int:
    """Days of outage the operator believes are left at the start of day t (0-based)."""
    if t >= cr.true_days:
        return 0                                       # plants are back: everyone can see it
    left = cr.announced_days - t
    return left if left > 0 else 2                     # overran the announcement: assume 2 more days, re-check daily


def _supply(cr: Crisis, outage_days_left: int, horizon: int):
    prod = np.full(horizon, DESAL_CAPACITY_MIGD)
    prod[:outage_days_left] = DESAL_CAPACITY_MIGD * (1 - cr.loss)
    res = np.zeros(horizon)
    if cr.reserve:
        res[:outage_days_left] = STRATEGIC_RESERVE_MIGD
    return prod, res


def simulate(cr: Crisis, policy: str = "arif") -> dict:
    days = cr.true_days + RECOVERY_DAYS
    pop = city.total_population()
    dem = demand_split(cr)
    eff = DELIVERY_EFFICIENCY
    hosp_need, needs_need = dem["hospital"], needs_migd(cr.needs)
    floor = STORAGE_FLOOR_FRAC * STORAGE_MIG
    s = STORAGE_START_FRAC * STORAGE_MIG
    out = {k: [] for k in ("resident_lpcd", "business_pct", "hospital_pct", "needs_pct", "storage_mig", "production_migd")}
    equal_cut_level = None
    for t in range(days):
        in_outage = t < cr.true_days
        prod_t = DESAL_CAPACITY_MIGD * (1 - cr.loss) if in_outage else DESAL_CAPACITY_MIGD
        res_t = STRATEGIC_RESERVE_MIGD if (in_outage and cr.reserve) else 0.0
        if policy == "arif":
            left = _believed_remaining(cr, t)
            plan_days = max(math.ceil(left * SAFETY_FACTOR), left + SAFETY_MIN_EXTRA_DAYS) if left else 0
            H = plan_days + RECOVERY_DAYS
            prod, rcap = _supply(cr, plan_days, H)
            prod[0], rcap[0] = prod_t, res_t            # today is known
            p = solve(s, prod, rcap, cr)
            h, n, home, bus = p["hospital_migd"][0], p["needs_migd"][0], p["home_migd"][0], p["business_migd"][0]
            use_res = p["reserve_migd"][0]
        else:
            total = dem["total_tap"] + needs_need
            if policy == "no_plan":
                want = total
            elif policy == "equal_cut":
                if equal_cut_level is None:   # set once on day 1: make storage last the announced outage exactly
                    D = max(cr.announced_days, 1)
                    avail = (s - floor + (prod_t + res_t) * D) * eff
                    equal_cut_level = min(1.0, avail / (total * D))
                want = total * (equal_cut_level if in_outage else 1.0)
            else:
                raise ValueError(policy)
            got = min(want, (max(s - floor, 0) + prod_t + res_t) * eff)
            frac = got / total
            if policy == "equal_cut":   # a sensible human plan: hospitals protected, everyone else cut equally
                h = min(hosp_need, got)
                rest = (got - h) / max(total - hosp_need, 1e-9)
            else:                       # no plan: whoever opens the tap first; hospitals get the same share
                h, rest = hosp_need * frac, frac
            n, home, bus = needs_need * rest, dem["home"] * rest, dem["business"] * rest
            use_res = res_t
        outflow = (h + n + home + bus) / eff
        s = min(STORAGE_MIG, s + prod_t + min(use_res, res_t) - outflow)
        s = max(s, floor)
        out["resident_lpcd"].append(float(min(home * L_PER_MIG / pop, dem["home_lpcd"])))
        out["business_pct"].append(float(100 * bus / dem["business"]) if dem["business"] else 100.0)
        out["hospital_pct"].append(float(100 * h / hosp_need))
        out["needs_pct"].append(float(100 * n / needs_need) if needs_need > 0 else 100.0)
        out["storage_mig"].append(float(s))
        out["production_migd"].append(float(prod_t))
    l = np.array(out["resident_lpcd"])
    crisis = l[: cr.true_days]
    below30 = np.where(crisis < EXTREME_LPCD - 0.5)[0]
    out["summary"] = {
        "dry_day": int(below30[0]) + 1 if len(below30) else None,       # first day below the 30 L minimum
        "min_lpcd": float(crisis.min()),
        "mean_lpcd": float(crisis.mean()),
        "days_below_30": int((crisis < EXTREME_LPCD - 0.5).sum()),
        "days_below_91": int((crisis < EMERGENCY_LPCD - 0.5).sum()),
        "hospital_min_pct": float(min(out["hospital_pct"][: cr.true_days])),
        "needs_min_pct": float(min(out["needs_pct"][: cr.true_days])),
        "business_min_pct": float(min(out["business_pct"][: cr.true_days])),
        "storage_min_mig": float(min(out["storage_mig"])),
    }
    out["normal_lpcd"] = dem["home_lpcd"]
    out["demand"] = dem
    return out


# ------------------------------------------------------------------ falaj-style rotating windows
def schedule(lpcd: float, normal: float, day: int, needs_by_comm: dict[str, int] | None = None) -> dict[str, list[int]]:
    """24-hour on/off rows per community. Communities share the day like falaj shares:
    each gets enough hours to receive its allowance, start times are spread so the network load is even,
    and the order rotates every day so nobody always gets the night slot."""
    comms = city.communities()
    if lpcd >= 0.97 * normal:
        return {c["id"]: [1] * 24 for c in comms}
    hours = max(1, min(23, math.ceil(24 * (lpcd / normal) / PEAK_FLOW_FACTOR)))
    load = np.zeros(24)
    rows = {}
    for c in sorted(comms, key=lambda c: -c["population"]):
        pref = (int(c["id"]) * 7 + day * 5) % 24
        best, best_cost = 0, None
        for start in range(24):
            hrs = [(start + k) % 24 for k in range(hours)]
            night = sum(1 for h in hrs if h < 5)               # 00:00-05:00 slots are less convenient
            dist = min((start - pref) % 24, (pref - start) % 24)
            cost = load[hrs].max() + c["population"] * (0.15 * night + 0.02 * dist)
            if best_cost is None or cost < best_cost:
                best, best_cost = start, cost
        row = [0] * 24
        for k in range(hours):
            row[(best + k) % 24] = 1
            load[(best + k) % 24] += c["population"]
        rows[c["id"]] = row
    return rows


def windows_text(row: list[int]) -> list[str]:
    if all(row):
        return ["00:00-24:00"]
    if not any(row):
        return []
    start_at = row.index(0)
    out, i = [], 0
    while i < 24:
        h = (start_at + i) % 24
        if row[h]:
            j = i
            while j < 24 and row[(start_at + j) % 24]:
                j += 1
            out.append(f"{h:02d}:00-{(start_at + j) % 24:02d}:00".replace("-00:00", "-24:00"))
            i = j
        else:
            i += 1
    return out


def build_plan(cr: Crisis) -> dict:
    """The full plan Arif publishes: Arif vs baselines, daily allowance, and every community's windows."""
    sims = {p: simulate(cr, p) for p in ("arif", "equal_cut", "no_plan")}
    arif = sims["arif"]
    normal = arif["normal_lpcd"]
    needs_by_comm: dict[str, int] = {}
    for n in cr.needs:
        needs_by_comm[n["community"]] = needs_by_comm.get(n["community"], 0) + n.get("persons", 1)
    days = []
    for t, l in enumerate(arif["resident_lpcd"]):
        rows = schedule(l, normal, t, needs_by_comm)
        dem = arif["demand"]
        home_mig = l * city.total_population() / L_PER_MIG
        days.append({
            "day": t + 1,
            "in_outage": t < cr.true_days,
            "lpcd": round(l, 1),
            "split_mig": {"homes": round(home_mig, 1),
                          "business_gov": round(arif["business_pct"][t] / 100 * dem["business"], 1),
                          "hospitals": round(arif["hospital_pct"][t] / 100 * dem["hospital"], 2),
                          "priority_households": round(arif["needs_pct"][t] / 100 * needs_migd(cr.needs), 3)},
            "windows": {cid: windows_text(r) for cid, r in rows.items()},
            "rows": rows,
        })
    return {
        "crisis": {"loss": cr.loss, "announced_days": cr.announced_days, "actual_days": cr.true_days,
                   "season": cr.season, "reserve": cr.reserve, "needs": cr.needs},
        "normal_lpcd": round(normal, 1),
        "bands": {"extreme": EXTREME_LPCD, "emergency": EMERGENCY_LPCD},
        "hospital_mld": round(hospital_migd() * L_PER_MIG / 1e6, 2),
        "demand": {k: round(v, 2) for k, v in arif["demand"].items()},
        "policies": {k: {"summary": v["summary"], "resident_lpcd": v["resident_lpcd"], "business_pct": v["business_pct"],
                         "storage_mig": v["storage_mig"], "hospital_pct": v["hospital_pct"]} for k, v in sims.items()},
        "days": days,
    }
