"""Real Dubai communities (official numbers, EN/AR names, DSC population) and community-name lookup."""
from __future__ import annotations

import difflib
import json
import re
import unicodedata
from functools import lru_cache

from .config import DATA_DIR


@lru_cache(maxsize=1)
def geojson() -> dict:
    return json.loads((DATA_DIR / "communities.geojson").read_text(encoding="utf-8"))


@lru_cache(maxsize=1)
def communities() -> list[dict]:
    return [f["properties"] for f in geojson()["features"]]


@lru_cache(maxsize=1)
def by_id() -> dict[str, dict]:
    return {c["id"]: c for c in communities()}


def total_population() -> int:
    return sum(c["population"] for c in communities())


def hospitals() -> list[dict]:
    out = []
    for c in communities():
        for h in c["hospitals"]:
            out.append({"name": h, "community": c["id"], "lon": c["centroid"][0], "lat": c["centroid"][1]})
    return out


# ------------------------------------------------------------------ name lookup
_AR_DIACRITICS = re.compile(r"[ً-ْـ]")


def _norm(s: str) -> str:
    s = unicodedata.normalize("NFKC", s).lower().strip()
    s = _AR_DIACRITICS.sub("", s)
    s = s.replace("أ", "ا").replace("إ", "ا").replace("آ", "ا").replace("ة", "ه").replace("ى", "ي")
    s = s.replace("'", "").replace("\u2019", "")
    s = re.sub(r"[^\w\s]", " ", s)
    s = re.sub(r"\bthe\s+", "", s)                  # "the springs" == "springs"
    s = re.sub(r"\b(al|el)[\s-]+", "al", s)        # "al nahda" == "alnahda"
    s = re.sub(r"(^|\s)(?:و|ب|ف)?(?:ال|لل)", r"\1", s)   # Arabic article / prefixes: "في الكرامة" -> "في كرامه"
    for a, b in SPELLINGS:
        s = re.sub(rf"\b{a}\b", b, s)
    return re.sub(r"\s+", " ", s).strip()


# common alternative English spellings -> the spelling used in the official layer
SPELLINGS = [("alquoz", "alqouz"), ("jumeirah", "jumeira"), ("jebel", "jabal"), ("muhaisnah", "muhaisanah"),
             ("muhaisna", "muhaisanah"), ("warqa", "alwarqa"), ("alwarqaa", "alwarqa"), ("mizhar", "almizhar"),
             ("rashidiya", "alrashidiya"), ("rashidiyah", "alrashidiya"), ("garhoud", "algarhoud"),
             ("karama", "alkarama"), ("qusais", "alqusais"), ("nahda", "alnahda"), ("barsha", "albarsha"),
             ("satwa", "alsatwa"), ("twar", "altwar"), ("safa", "alsafa"), ("wasl", "alwasl")]


@lru_cache(maxsize=1)
def _index() -> list[tuple[str, str]]:
    idx = []
    for c in communities():
        for name in [c["name_en"], c["name_ar"], *c.get("aliases", [])]:
            idx.append((_norm(name), c["id"]))
    return idx


ORDINALS = {"first", "second", "third", "fourth", "fifth", "sixth",
            "اولي", "ثانيه", "ثالثه", "رابعه", "خامسه", "سادسه", "ind"}


def _strip_ordinal(n: str) -> str:
    parts = n.split()
    return " ".join(p for p in parts if p not in ORDINALS and not p.isdigit())


def find_community(text: str) -> dict:
    """Return {'match': id|None, 'candidates': [ids]} for a free-text place name (EN or AR)."""
    q = _norm(text or "")
    if not q:
        return {"match": None, "candidates": []}
    idx = _index()
    exact = sorted({cid for n, cid in idx if n == q})
    if len(exact) == 1:
        return {"match": exact[0], "candidates": exact}
    # same base name with different ordinals, e.g. "Al Nahda" -> Al Nahda First / Second
    family = sorted({cid for n, cid in idx if _strip_ordinal(n) == q})
    if len(family) == 1:
        return {"match": family[0], "candidates": family}
    if family:
        return {"match": None, "candidates": family}
    # name contained in the query ("I live in al barsha first near the mall")
    contained = sorted({cid for n, cid in idx if len(n) >= 3 and re.search(rf"(^|\s){re.escape(n)}($|\s)", q)},
                       key=lambda cid: -max(len(n) for n, c in idx if c == cid))
    if not contained:   # base name inside a sentence: "water in al nahda?" -> Al Nahda First / Second
        fam = sorted({cid for n, cid in idx if len(_strip_ordinal(n)) >= 4
                      and re.search(rf"(^|\s){re.escape(_strip_ordinal(n))}($|\s)", q)})
        if fam:
            return {"match": fam[0] if len(fam) == 1 else None, "candidates": fam}
    if contained:
        best = max(len(n) for n, c in idx if c == contained[0])
        top = [cid for cid in contained if max(len(n) for n, c in idx if c == cid) == best]
        return {"match": top[0] if len(top) == 1 else None, "candidates": top}
    close = difflib.get_close_matches(q, [n for n, _ in idx], n=3, cutoff=0.82)
    cands = sorted({cid for n, cid in idx if n in close})
    return {"match": cands[0] if len(cands) == 1 else None, "candidates": cands}
