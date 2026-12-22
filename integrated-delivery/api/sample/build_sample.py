"""Builds sample/area.json: a small synthetic area in the shape the service expects.

Nothing here comes from the hackathon sandbox. Coordinates are an invented 2.2 km by 1.2 km area.
Run:  python sample/build_sample.py
"""
import json
import random
from pathlib import Path

LAT0, LON0 = 25.0, 85.0
KM_LAT, KM_LON = 1 / 111.32, 1 / 100.9   # degrees per km at this latitude


def pt(x_km, y_km):
    return round(LAT0 + y_km * KM_LAT, 6), round(LON0 + x_km * KM_LON, 6)


def rect(x0, x1, y0=-0.75, y1=0.75):
    corners = [(x0, y0), (x1, y0), (x1, y1), (x0, y1), (x0, y0)]
    return [[pt(x, y)[1], pt(x, y)[0]] for x, y in corners]   # GeoJSON order: lon, lat


random.seed(7)
programmes = [
    {"id": "PRG-SMC", "name": "Seasonal malaria chemoprevention", "intervention": "MR-DN", "hierarchyType": "ADMIN",
     "beneficiaryType": "INDIVIDUAL", "needsColdChain": False, "carryUnits": 0.1,
     "rules": [{"condition": "3<=age<11", "product": "SPAQ 1", "quantity": 1},
               {"condition": "12<=age<59", "product": "SPAQ 2", "quantity": 1}],
     "boundaries": [{"code": "ADMIN_WARD_014", "polygon": rect(-1.2, 0.45)}]},
    {"id": "PRG-ITN", "name": "Bed net distribution", "intervention": "Bednet", "hierarchyType": "ITN",
     "beneficiaryType": "HOUSEHOLD", "needsColdChain": False, "carryUnits": 3.0,
     "rules": [{"condition": "memberCount>=1andmaxCount<=3", "product": "ITN", "quantity": 1},
               {"condition": "memberCount>=4andmaxCount<=6", "product": "ITN", "quantity": 2},
               {"condition": "memberCount>=7", "product": "ITN", "quantity": 3}],
     "boundaries": [{"code": "ITN_HUB_231", "polygon": rect(-0.35, 1.2)}]},
    {"id": "PRG-POLIO", "name": "Polio vaccination", "intervention": "POLIO", "hierarchyType": "ADMIN",
     "beneficiaryType": "INDIVIDUAL", "needsColdChain": True, "carryUnits": 0.2,
     "rules": [{"condition": "0<=age<59", "product": "bOPV", "quantity": 1}],
     "boundaries": [{"code": "ADMIN_WARD_014", "polygon": rect(-1.2, 0.45)},
                    {"code": "ADMIN_WARD_015", "polygon": rect(0.45, 1.2)}]},
]

# (x km, y km, ages in months of the children, number of other members)
layout = [
    (-0.95, 0.30, [8], 3), (-0.80, -0.25, [30, 70], 2), (-0.62, 0.10, [], 2), (-0.45, -0.40, [5, 40], 4),
    (-0.30, 0.35, [18], 2), (-0.15, -0.10, [], 5), (0.00, 0.25, [9, 26, 50], 3), (0.12, -0.35, [44], 1),
    (0.25, 0.05, [], 3), (0.38, 0.40, [2], 2), (0.52, -0.20, [15, 33], 5), (0.65, 0.15, [], 1),
    (0.78, -0.40, [61], 3), (0.88, 0.30, [7], 6), (0.98, -0.05, [20, 48], 2),
]
households = []
for i, (x, y, ages, others) in enumerate(layout, start=1):
    lat, lon = pt(x + random.uniform(-0.02, 0.02), y + random.uniform(-0.02, 0.02))
    members = [{"id": f"IND-{i:02d}-{k}", "ageMonths": a, "gender": random.choice(["MALE", "FEMALE"])}
               for k, a in enumerate(ages, start=1)]
    members += [{"id": f"IND-{i:02d}-A{k}", "ageMonths": random.randint(216, 720), "gender": random.choice(["MALE", "FEMALE"])}
                for k in range(1, others + 1)]
    households.append({"id": f"HH-{i:02d}", "latitude": lat, "longitude": lon, "memberCount": len(members),
                       "members": members, "sourceProgramme": "PRG-SMC"})

hf, hub = pt(-0.50, 0.00), pt(0.70, 0.20)
data = {
    "note": "Synthetic. Built by sample/build_sample.py. Not sandbox data.",
    "programmes": programmes,
    "households": households,
    "workers": [
        {"id": "WKR-1", "role": "HEALTH_FACILITY_WORKER", "interventions": ["POLIO", "MR-DN"], "transport": "MOTORBIKE",
         "rangeKm": 10, "coldChain": True, "carryCapacity": 20, "maxVisitsPerDay": 5},
        {"id": "WKR-2", "role": "COMMUNITY_DISTRIBUTOR", "interventions": ["MR-DN"], "transport": "FOOT",
         "rangeKm": 1.2, "coldChain": False, "carryCapacity": 10, "maxVisitsPerDay": 4},
        {"id": "WKR-3", "role": "DISTRIBUTOR", "interventions": ["MR-DN", "Bednet"], "transport": "MOTORBIKE",
         "rangeKm": 10, "coldChain": False, "carryCapacity": 12, "maxVisitsPerDay": 4},
    ],
    "facilities": [
        {"id": "FAC-HF-1", "name": "Health facility", "kind": "Health Facility", "latitude": hf[0], "longitude": hf[1],
         "stock": {"SPAQ 1": 40, "SPAQ 2": 60, "bOPV": 30}},
        {"id": "FAC-HUB-1", "name": "Distribution hub", "kind": "Distribution Hub", "latitude": hub[0], "longitude": hub[1],
         "stock": {"ITN": 9}},
    ],
}
out = Path(__file__).with_name("area.json")
out.write_text(json.dumps(data, indent=1))
print("wrote", out, len(households), "households")
