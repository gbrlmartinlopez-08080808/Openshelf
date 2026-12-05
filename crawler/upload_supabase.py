#!/usr/bin/env python3
"""Upload site/data/*.json to a public Supabase Storage bucket.

  SUPABASE_URL=... SUPABASE_KEY=... python3 crawler/upload_supabase.py [bucket] [prefix]

SUPABASE_KEY must be allowed to write the bucket: the service_role key (keep it
secret, e.g. a GitHub Actions secret), or the anon key while a temporary upload
policy exists."""
import concurrent.futures as cf, os, sys
from pathlib import Path
import requests

ROOT = Path(__file__).resolve().parent.parent
url, key = os.environ["SUPABASE_URL"].rstrip("/"), os.environ["SUPABASE_KEY"]
bucket = sys.argv[1] if len(sys.argv) > 1 else "openshelf"
prefix = sys.argv[2] if len(sys.argv) > 2 else "data"
files = sorted(list((ROOT / "site" / "data").rglob("*.json")) + list((ROOT / "site" / "data").glob("*.png")))
H = {"apikey": key, "x-upsert": "true", "Content-Type": "application/json", "cache-control": "max-age=900"}
if not key.startswith("sb_"):
    H["Authorization"] = f"Bearer {key}"

def up(p):
    rel = p.relative_to(ROOT / "site" / "data").as_posix()
    h = dict(H, **({"Content-Type": "image/png"} if p.suffix == ".png" else {}))
    for i in range(3):
        r = requests.post(f"{url}/storage/v1/object/{bucket}/{prefix}/{rel}", headers=h, data=p.read_bytes(), timeout=120)
        if r.ok:
            return rel, "ok"
    return rel, f"FAILED {r.status_code} {r.text[:120]}"

with cf.ThreadPoolExecutor(6) as ex:
    res = list(ex.map(up, files))
bad = [r for r in res if r[1] != "ok"]
print(f"uploaded {len(res) - len(bad)}/{len(res)} files to {bucket}/{prefix}")
for r in bad:
    print(" ", *r)
sys.exit(1 if bad else 0)
