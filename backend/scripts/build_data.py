"""Build backend/data/communities.geojson from the two real public datasets in backend/data/raw/.

- dm_communities.json: Dubai Municipality GIS community layer (224 communities, official numbers,
  English + Arabic names, centroids, bounding boxes) via Dubai Data (Open Data Licence),
  packaged by github.com/trivoslabs/dubai-communities.
- dsc_population_by_community.csv: Dubai Statistics Center "Population by Community" (Dubai Pulse open
  dataset dsc_population_by_community-open), years 2018-2022.

Map shapes are approximate: Voronoi cells of the official centroids, clipped to each community's official
bounding box and to the coastline. Run:  python -m backend.scripts.build_data
"""
import csv
import json

import numpy as np
from scipy.spatial import Voronoi
from shapely.geometry import Point, Polygon, box, mapping

from backend.arif.config import DATA_DIR, POPULATION_BASE_YEAR, POPULATION_TOTAL, RAW_DIR

# Approximate coastline of the Dubai mainland, south-west to north-east, then inland boundary.
COAST = [(54.89, 24.94), (54.965, 24.985), (55.02, 25.01), (55.07, 25.035), (55.115, 25.07), (55.135, 25.088),
         (55.16, 25.11), (55.2, 25.145), (55.225, 25.17), (55.245, 25.2), (55.262, 25.232), (55.272, 25.258),
         (55.29, 25.27), (55.305, 25.285), (55.33, 25.295), (55.355, 25.305), (55.375, 25.31)]
INLAND = [(55.38, 25.33), (55.43, 25.30), (55.52, 25.25), (55.66, 25.10), (55.66, 24.62), (55.05, 24.62), (54.89, 24.80)]
# Offshore islands that are real, populated communities: keep their bbox as land
ISLANDS = {"381", "501", "101", "302", "304"}

# Major hospitals (names from DHA / hospital websites; placed in their community)
HOSPITALS = [
    ("Rashid Hospital", "315"), ("Latifa Hospital", "315"), ("Mediclinic City Hospital", "315"),
    ("Dubai Hospital", "122"), ("Al Jalila Children's Hospital", "326"), ("American Hospital Dubai", "319"),
    ("Saudi German Hospital", "375"), ("Al Zahra Hospital", "373"), ("Mediclinic Parkview", "673"),
    ("King's College Hospital Dubai", "631"), ("NMC Royal Hospital DIP", "598"), ("Hatta Hospital", "891"),
    ("Prime Hospital", "214"), ("Mediclinic Welcare", "214"), ("Zulekha Hospital", "232"),
    ("Aster Hospital Mankhool", "317"), ("Canadian Specialist Hospital", "126"), ("Fakeeh University Hospital", "626"),
    ("Emirates Hospital Jumeirah", "332"), ("Iranian Hospital", "334"),
]

# Popular names people use for official communities (only mappings we are sure of)
ALIASES = {
    "392": ["Dubai Marina", "Marina", "JBR", "Jumeirah Beach Residence", "دبي مارينا"],
    "381": ["Palm Jumeirah", "The Palm", "نخلة جميرا"],
    "621": ["International City", "المدينة العالمية"],
    "626": ["Dubai Silicon Oasis", "Silicon Oasis", "DSO", "واحة دبي للسيليكون"],
    "631": ["Dubai Hills", "Dubai Hills Estate", "دبي هيلز"],
    "345": ["Downtown Dubai", "Downtown", "وسط مدينة دبي"],
    "346": ["Business Bay"],
    "681": ["JVC", "Jumeirah Village Circle", "قرية جميرا الدائرية"],
    "591": ["Discovery Gardens", "Al Furjan", "Furjan"],
    "326": ["Al Jaddaf", "Jaddaf"],
    "317": ["Al Mankhool", "Mankhool"],
    "251": ["Mirdif", "Mirdiff", "مردف"],
    "221": ["Dubai Airport", "DXB"],
    # popular development names -> official community (matched by locating the development inside the
    # official community bounding boxes; approximate, see README)
    "394": ["The Springs", "Springs", "The Meadows", "Meadows", "The Lakes", "الينابيع", "المروج"],
    "388": ["Emirates Hills"],
    "393": ["JLT", "Jumeirah Lakes Towers", "Jumeirah Park", "Jumeirah Islands", "أبراج بحيرات جميرا"],
    "383": ["The Greens", "Greens", "Barsha Heights", "Tecom", "The Views"],
    "664": ["Arabian Ranches", "المرابع العربية"],
    "674": ["Motor City", "مدينة السيارات"],
    "682": ["Sports City", "Dubai Sports City", "مدينة دبي الرياضية"],
    "676": ["Damac Hills", "Akoya"],
    "685": ["Jumeirah Golf Estates", "IMPZ", "Dubai Production City"],
    "347": ["Meydan"],
    "415": ["Dubai Creek Harbour", "Creek Harbour"],
    "412": ["Dubai Festival City", "Festival City"],
    "336": ["DIFC"],
    "343": ["City Walk"],
}


def load():
    geo = json.loads((RAW_DIR / "dm_communities.json").read_text(encoding="utf-8"))
    pop = {}
    with open(RAW_DIR / "dsc_population_by_community.csv", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            if r["year"] == POPULATION_BASE_YEAR:
                pop[r["community_number_community_name_en"].split("-")[0]] = int(r["population"] or 0)
    return geo, pop


def main():
    geo, pop = load()
    comms = geo["communities"]
    base_total = sum(pop.get(c["communityNumber"], 0) for c in comms)
    scale = POPULATION_TOTAL / base_total

    k = np.cos(np.radians(25.1))  # make distances roughly isotropic
    land = Polygon([(x * k, y) for x, y in COAST + INLAND]).buffer(0)
    pts = np.array([(c["centroid"][0] * k, c["centroid"][1]) for c in comms])
    far = [(pts[:, 0].mean() + dx, pts[:, 1].mean() + dy) for dx in (-6, 0, 6) for dy in (-6, 0, 6) if dx or dy]
    vor = Voronoi(np.vstack([pts, far]))

    feats = []
    for i, c in enumerate(comms):
        num = c["communityNumber"]
        b = c["bbox"]
        bb = box(b[0] * k, b[1], b[2] * k, b[3])
        cell = Polygon([vor.vertices[v] for v in vor.regions[vor.point_region[i]]]).buffer(0)
        # bounding box widened a little so neighbouring cells meet; islands are not clipped to the coastline
        clip = bb if num in ISLANDS else bb.buffer(0.012, join_style=2).intersection(land)
        shape = cell.intersection(clip)
        if shape.is_empty:
            shape = Point(pts[i]).buffer(0.004)
        if shape.geom_type != "Polygon":
            parts = [g for g in getattr(shape, "geoms", []) if g.geom_type == "Polygon"]
            shape = max(parts, key=lambda g: g.area) if parts else Point(pts[i]).buffer(0.004)
        shape = shape.simplify(0.0005)
        ring = [[round(x / k, 5), round(y, 5)] for x, y in shape.exterior.coords]
        p22 = pop.get(num, 0)
        feats.append({
            "type": "Feature",
            "properties": {
                "id": num,
                "name_en": c["nameDisplay"]["en"],
                "name_ar": c["nameDisplay"]["ar"],
                "sector": c["sector"],
                "pop_2022": p22,
                "population": int(round(p22 * scale)),
                "centroid": c["centroid"],
                "aliases": ALIASES.get(num, []),
                "hospitals": [h for h, n in HOSPITALS if n == num],
            },
            "geometry": {"type": "Polygon", "coordinates": [ring]},
        })
    out = {
        "type": "FeatureCollection",
        "features": feats,
        "meta": {
            "population_source": f"Dubai Statistics Center, population by community {POPULATION_BASE_YEAR}, "
                                 f"scaled x{scale:.3f} to the end-2025 total of {POPULATION_TOTAL:,}",
            "boundary_source": "Dubai Municipality GIS community layer (Community_20260815) via Dubai Data; "
                               "shapes approximated from official centroids and bounding boxes",
        },
    }
    (DATA_DIR / "communities.geojson").write_text(json.dumps(out, ensure_ascii=False), encoding="utf-8")
    print(f"{len(feats)} communities, population {sum(f['properties']['population'] for f in feats):,} "
          f"(2022 base {base_total:,}, scale {scale:.3f}); hospitals placed: {sum(len(f['properties']['hospitals']) for f in feats)}")


if __name__ == "__main__":
    main()
