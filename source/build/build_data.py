"""Build the Scenario Player data bundle from the AEMT Comprehensive 100 case files.

Usage: python3 -I build_data.py <cases_dir> <images_dir> <cases100.json> <out_dir> <PIN>

Writes:
  out_dir/data.enc      AES-GCM encrypted JSON of all cases (key = PBKDF2-SHA256(PIN, salt, 200k))
  out_dir/m/<hash>.ext  media files with scrambled names
  out_dir/manifest.json list of media paths (for the offline cache), no case text
Prints a report: case count, missing images, rubric totals.
"""
import base64, glob, hashlib, json, os, re, runpy, shutil, sys

from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.hazmat.primitives.kdf.pbkdf2 import PBKDF2HMAC
from cryptography.hazmat.primitives import hashes

cases_dir, images_dir, master_json, out_dir, pin = sys.argv[1:6]
ITER = 200_000

# Rubric category -> District Six Companion Form section
STD = ["Scene Size-Up", "Primary", "History", "Secondary", "Monitoring", "Treatment", "Reassess", "Transport", "Report"]
CAT = {
    "Scene Size-Up": "Scene Size-Up", "Scene / Team": "Scene Size-Up", "Scene Safety": "Scene Size-Up", "Safety": "Scene Size-Up",
    "Scene": "Scene Size-Up", "Approach": "Scene Size-Up", "Triage": "Scene Size-Up", "Leadership": "Scene Size-Up",
    "Primary Ax": "Primary", "Airway": "Primary", "Breathing": "Primary", "Circulation": "Primary", "Bleeding": "Primary",
    "History": "History", "TLKW": "History",
    "Secondary": "Secondary", "Assessment": "Secondary", "Neuro": "Secondary", "Stroke Ax": "Secondary", "Sepsis Screen": "Secondary",
    "Monitoring": "Monitoring", "12-Lead": "Monitoring", "12-Lead / BP": "Monitoring",
    "Reassess": "Reassess", "Complications": "Reassess", "Escalation": "Reassess", "Troubleshoot": "Reassess",
    "Transport": "Transport", "Disposition": "Transport", "Destination": "Transport", "Decision": "Transport", "Movement": "Transport", "Scope": "Transport",
    "Report": "Report", "Family": "Report", "Caregiver": "Report",
}

def section_for(cat):
    return CAT.get(cat, "Treatment")

master = json.load(open(master_json))
mcases = {c["id"]: c for c in master["cases"]}
universal_critical = master.get("universal_critical", [])

# index images by stem
stems = {}
for p in glob.glob(os.path.join(images_dir, "*")):
    if os.path.isfile(p):
        stems[os.path.splitext(os.path.basename(p))[0]] = p

media_dir = os.path.join(out_dir, "m")
os.makedirs(media_dir, exist_ok=True)
media_paths, missing = [], []

def media(fname):
    stem = os.path.splitext(fname)[0]
    src = stems.get(stem)
    if not src:
        missing.append(fname); return None
    ext = os.path.splitext(src)[1].lower()
    h = hashlib.sha256((pin + stem).encode()).hexdigest()[:16]
    rel = f"m/{h}{ext}"
    dst = os.path.join(out_dir, rel)
    if not os.path.exists(dst):
        shutil.copyfile(src, dst)
    if rel not in media_paths:
        media_paths.append(rel)
    return rel

def label_for(stem, cid):
    s = stem.split("_", 1)[1] if "_" in stem else stem
    names = {"monitor_initial": "Initial", "monitor_after": "After care", "monitor_worse": "Worsened",
             "12lead": "12-lead", "scene": "Scene", "monitor_rosc": "ROSC", "monitor_vf": "VF", "monitor_pea": "PEA",
             "monitor_asystole": "Asystole", "monitor_cpr": "CPR", "sepsis": "Sepsis screen"}
    return names.get(s, s.replace("monitor_", "").replace("_", " ").capitalize())

cases, report = [], []
for f in sorted(glob.glob(os.path.join(cases_dir, "*.py"))):
    d = runpy.run_path(f).get("CASE")
    if not d:
        continue
    cid = d["id"]                      # "AEMT M-15"
    code = cid.replace("AEMT ", "")     # "M-15"
    m = mcases.get(cid, {})
    draws = {}
    for typ, fn, params in d.get("draw", []):
        draws[os.path.splitext(fn)[0]] = (typ, params)
    # media list: case images in guide order, then any drawn monitor not listed
    items, seen = [], set()
    for im in d.get("images", []):
        stem = os.path.splitext(im["file"])[0]
        seen.add(stem)
        rel = media(im["file"])
        typ, params = draws.get(stem, (None, None))
        kind = "monitor" if typ == "monitor" else ("12lead" if typ == "twelve_lead" else ("card" if typ else "photo"))
        items.append({"src": rel, "kind": kind, "slot": im.get("slot") or ("vitals" if kind != "photo" else "scene"),
                      "when": im.get("when", ""), "caption": im.get("caption", ""), "label": label_for(stem, code),
                      "mon": params if typ == "monitor" else None})
    for stem, (typ, params) in draws.items():
        if stem in seen:
            continue
        rel = media(stem + ".png")
        kind = "monitor" if typ == "monitor" else ("12lead" if typ == "twelve_lead" else "card")
        items.append({"src": rel, "kind": kind, "slot": "reassess" if "worse" in stem else "vitals", "when": "", "caption": "",
                      "label": label_for(stem, code), "mon": params if typ == "monitor" else None})
    rubric = [{"cat": r[0], "sec": section_for(r[0]), "item": r[1], "pts": r[2], "crit": bool(r[3])} for r in d["rubric"]]
    total = sum(r["pts"] for r in rubric)
    report.append((code, total, len(items)))
    keep = ["acuity", "title", "debrief_min", "emce", "objectives", "instructor_summary", "teaching_points", "sim_patient",
            "setup", "dispatch", "scene", "primary", "opqrst", "hpi_narrative", "sample", "pe", "vitals", "vitals_note",
            "impression", "treatment", "math", "progression", "branches", "reassess", "report", "vt_assessment",
            "vt_treatment", "not_carried", "critical", "specific", "debrief"]
    c = {k: d.get(k) for k in keep}
    c.update({"id": code, "level": "AEMT", "series": re.match(r"[A-Z]+", code).group(0), "lab": m.get("lab", ""),
              "minutes": m.get("minutes"), "age": m.get("age"), "sex": m.get("sex"), "wt": m.get("wt"),
              "chapters": m.get("chapters", []), "media": items, "rubric": rubric})
    cases.append(c)

def sortkey(c):
    order = {"M": 0, "T": 1, "P": 2, "OB": 3}
    s = c["series"]; n = int(re.search(r"\d+", c["id"]).group(0))
    return (order.get(s, 9), n)
cases.sort(key=sortkey)

bundle = {"version": 1, "sections": STD, "universal_critical": universal_critical,
          "labs": master.get("labs", []), "cases": cases}
raw = json.dumps(bundle, separators=(",", ":")).encode()
salt, iv = os.urandom(16), os.urandom(12)
key = PBKDF2HMAC(algorithm=hashes.SHA256(), length=32, salt=salt, iterations=ITER).derive(pin.encode())
ct = AESGCM(key).encrypt(iv, raw, None)
enc = {"v": 1, "iter": ITER, "salt": base64.b64encode(salt).decode(), "iv": base64.b64encode(iv).decode(),
       "ct": base64.b64encode(ct).decode()}
json.dump(enc, open(os.path.join(out_dir, "data.enc"), "w"))
# remove stale media
for p in glob.glob(os.path.join(media_dir, "*")):
    if "m/" + os.path.basename(p) not in media_paths:
        os.remove(p)
json.dump({"media": sorted(media_paths)}, open(os.path.join(out_dir, "manifest.json"), "w"))

bad = [r for r in report if r[1] != 100]
print(f"cases={len(cases)} media={len(media_paths)} missing={len(missing)} rubric_not_100={len(bad)} bundle_kb={len(raw)//1024}")
if missing: print("MISSING:", missing)
if bad: print("RUBRIC:", bad)
