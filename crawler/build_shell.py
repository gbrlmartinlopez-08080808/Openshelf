#!/usr/bin/env python3
"""Bundle the page (site/index.html minus its script tags) and site/app.js into
site/data/shell.json. The tiny loader in hosting/index.html fetches it, so the
host never needs a redeploy when the design or code changes."""
import json, re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
page = (ROOT / "site" / "index.html").read_text()
page = re.sub(r"<script\b[^>]*>.*?</script>\s*", "", page, flags=re.S)
app = (ROOT / "site" / "app.js").read_text()
(ROOT / "site" / "data" / "shell.json").write_text(json.dumps({"page": page, "app": app}, separators=(",", ":")))
print("shell.json", len(page) + len(app), "chars")
