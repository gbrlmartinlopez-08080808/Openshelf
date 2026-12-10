#!/usr/bin/env python3
"""Publish site/data to the gh-pages branch (served free by GitHub Pages).

gh-pages is replaced by one fresh commit each run, so the repository never
grows. If GitHub's push protection rejects the push because some project's
README contains an example API key, the flagged detail files have their
README and release-note text removed and the push is retried, so one odd
README can never block the daily update.

Usage: python3 crawler/publish.py   (needs GITHUB_TOKEN and GITHUB_REPOSITORY)
"""
import json, os, re, shutil, subprocess, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PAGES = ROOT / "pages"
# In Actions: push with the workflow token. Locally: PUBLISH_REMOTE=origin.
URL = os.environ.get("PUBLISH_REMOTE") or \
    f"https://x-access-token:{os.environ['GITHUB_TOKEN']}@github.com/{os.environ['GITHUB_REPOSITORY']}.git"


def fresh_shell():
    """Rebuild shell.json from the newest site code on main, so a long crawl
    that started before a site change never publishes the older page."""
    r = subprocess.run(["git", "-C", str(ROOT), "fetch", "-q", "--depth", "1", "origin", "main"], capture_output=True, text=True)
    if r.returncode != 0:
        return
    try:
        page = subprocess.run(["git", "-C", str(ROOT), "show", "FETCH_HEAD:site/index.html"], capture_output=True, text=True, check=True).stdout
        app = subprocess.run(["git", "-C", str(ROOT), "show", "FETCH_HEAD:site/app.js"], capture_output=True, text=True, check=True).stdout
    except subprocess.CalledProcessError:
        return
    page = re.sub(r"<script\b[^>]*>.*?</script>\s*", "", page, flags=re.S)
    (PAGES / "data" / "shell.json").write_text(json.dumps({"page": page, "app": app}, separators=(",", ":")))
    print("shell.json rebuilt from the latest main")


def git(*a, check=True):
    return subprocess.run(["git", "-C", str(PAGES), *a], capture_output=True, text=True, check=check)


def prepare():
    if PAGES.exists():
        shutil.rmtree(PAGES)
    PAGES.mkdir()
    shutil.copytree(ROOT / "site" / "data", PAGES / "data")
    (PAGES / "index.html").write_text('<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" '
                                      'content="0; url=https://openshelf-apps.vercel.app/"><title>OpenShelf</title>')
    (PAGES / ".nojekyll").write_text("")
    if os.environ.get("FRESH_SHELL", "1") == "1":
        fresh_shell()
    git("init", "-q", "-b", "gh-pages")
    git("config", "user.name", "github-actions[bot]")
    git("config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com")


def commit(amend=False):
    git("add", "-A")
    git("commit", "-q", *(["--amend"] if amend else []), "-m", "Catalog update")


def strip_text(path):
    """Remove free text (README, release notes) from a flagged data file."""
    p = PAGES / path
    try:
        data = json.loads(p.read_text())
    except Exception:
        return False
    if path.startswith("data/apps/"):
        for app in data.values():
            app["readme"] = None
            if app.get("release"):
                app["release"]["notes"] = ""
            for v in app.get("versions") or []:
                v["notes"] = ""
    else:
        return False
    p.write_text(json.dumps(data, separators=(",", ":")))
    return True


def main():
    prepare()
    commit()
    for attempt in range(6):
        r = git("push", "-q", "--force", URL, "gh-pages", check=False)
        if r.returncode == 0:
            print("published to gh-pages")
            return 0
        out = (r.stderr or "") + (r.stdout or "")
        flagged = sorted(set(re.findall(r"path:\s*(\S+?):\d+", out)))
        print(f"push rejected (attempt {attempt + 1}); flagged files: {flagged or 'none'}")
        print("\n".join(line for line in out.splitlines() if "x-access-token" not in line)[:3000])
        fixed = [f for f in flagged if strip_text(f)]
        if not fixed:
            return 1
        commit(amend=True)
    return 1


if __name__ == "__main__":
    sys.exit(main())
