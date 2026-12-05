#!/usr/bin/env python3
"""Package site/ for a static host.

  python3 crawler/package.py dist              # full site with data/ (GitHub Pages, Netlify...)
  python3 crawler/package.py dist --shell      # index.html + app.js only; data served elsewhere

Optional environment variables, written into window.OPENSHELF:
  OPENSHELF_DATA   base URL of the data files (default: "data/")
  SUPABASE_URL     project URL, enables reviews outside claude.ai
  SUPABASE_KEY     the project's publishable (anon) key - safe to expose
site/index.html has no <!doctype>/<head> skeleton (claude.ai adds one), so this adds it."""
import json, os, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
args = [a for a in sys.argv[1:] if not a.startswith("--")]
shell = "--shell" in sys.argv
out = Path(args[0] if args else "dist").resolve()
if out.exists():
    shutil.rmtree(out)
if shell:
    out.mkdir(parents=True)
    shutil.copy(ROOT / "site" / "app.js", out / "app.js")
else:
    shutil.copytree(ROOT / "site", out)

cfg = {}
if os.environ.get("OPENSHELF_DATA"):
    cfg["data"] = os.environ["OPENSHELF_DATA"].rstrip("/") + "/"
if os.environ.get("SUPABASE_URL") and os.environ.get("SUPABASE_KEY"):
    cfg["supabase"] = {"url": os.environ["SUPABASE_URL"].rstrip("/"), "key": os.environ["SUPABASE_KEY"]}
body = (ROOT / "site" / "index.html").read_text()
if cfg:
    body = body.replace('<script src="app.js"></script>',
                        f"<script>window.OPENSHELF = {json.dumps(cfg)};</script>\n<script src=\"app.js\"></script>")
(out / "index.html").write_text(
    '<!doctype html><html lang="en"><head><meta charset="utf-8">'
    '<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">'
    '<link rel="icon" href="data:image/svg+xml,%3Csvg xmlns=%22http://www.w3.org/2000/svg%22 viewBox=%220 0 32 32%22%3E%3Crect width=%2232%22 height=%2232%22 rx=%229%22 fill=%22%23161615%22/%3E%3Cpath d=%22M8 22.5h16M9 9.5h4.2v13H9zM14.6 12h3.8v10.5h-3.8zM19.8 10.4l3.4-.9 2.6 12.1-3.4.9z%22 fill=%22none%22 stroke=%22white%22 stroke-width=%221.7%22/%3E%3C/svg%3E">'
    "<style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}"
    "body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style>"
    f"</head><body>{body}</body></html>")
(out / ".nojekyll").write_text("")
print("packaged", out, "(shell)" if shell else "", json.dumps(cfg) if cfg else "")
