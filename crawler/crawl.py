#!/usr/bin/env python3
"""OpenShelf crawler.

Finds open-source Windows and macOS apps on GitHub, checks how trustworthy
each one looks, and writes the static data files the site reads.

Sources (all public, no API keys needed):
  * Homebrew cask catalog (formulae.brew.sh)      -> macOS apps + install command
  * Scoop "Extras" bucket (GitHub)                -> Windows apps + install command
  * GitHub search API (topics such as tauri-app)  -> new apps, repo details
  * ungh.cc (cached GitHub mirror)                -> releases, assets, README
  * OpenSSF Scorecard API                         -> security practice checks
  * repos.ecosyste.ms                             -> contributor counts

Usage:
  python3 crawler/crawl.py all          # discover -> enrich -> images -> build
  python3 crawler/crawl.py discover|meta|enrich|images|build

Every stage caches its results in crawler/.cache, so a daily run only
re-fetches what is stale. Set GITHUB_TOKEN to raise GitHub search limits.
"""
import base64, collections, concurrent.futures as cf, datetime as dt, hashlib, io, json, math
import os, re, subprocess, sys, threading, time, urllib.parse
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / "crawler" / ".cache"
OUT = ROOT / "site" / "data"
CACHE.mkdir(parents=True, exist_ok=True)

MAX_APPS = int(os.environ.get("MAX_APPS", "12000"))      # catalog size cap
MIN_STARS = int(os.environ.get("MIN_STARS", "50"))
STALE_DAYS = float(os.environ.get("STALE_DAYS", "3"))    # refresh period per app
SWEEP_DAYS = float(os.environ.get("SWEEP_DAYS", "3"))    # wide discovery sweep period
RUN_BUDGET = float(os.environ.get("RUN_BUDGET_MIN", "270")) * 60   # stop slow stages in time to publish
T0 = time.time()
KNOWN = {a["repo"].lower(): a for a in json.loads((Path(__file__).resolve().parent / "known_apps.json").read_text())["apps"]}
ALTS = {k: v for k, v in json.loads((Path(__file__).resolve().parent / "alternatives.json").read_text())["alternatives"].items() if not v.get("skip")}
UA = "OpenShelf-crawler/1.0 (open-source app catalog)"
NOW = dt.datetime.now(dt.timezone.utc)

S = requests.Session()
S.headers["User-Agent"] = UA
_tok = os.environ.get("CRAWLER_TOKEN")
GH_HEADERS = {"Accept": "application/vnd.github+json"}
if _tok:
    GH_HEADERS["Authorization"] = f"Bearer {_tok}"


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def load(name, default):
    p = CACHE / name
    if p.exists():
        try:
            return json.loads(p.read_text())
        except Exception:
            pass
    return default


def save(name, obj):
    p = CACHE / name
    tmp = p.with_suffix(".tmp")
    tmp.write_text(json.dumps(obj, separators=(",", ":")))
    tmp.replace(p)


def get(url, *, headers=None, tries=3, timeout=30, ok404=True):
    for i in range(tries):
        try:
            r = S.get(url, headers=headers, timeout=timeout)
            if r.status_code == 200:
                return r
            if r.status_code in (404, 410, 451) and ok404:
                return None
            if r.status_code in (403, 429, 502, 503, 504):
                time.sleep(2 + i * 4)
                continue
            return None
        except requests.RequestException:
            time.sleep(1 + i * 2)
    return None


def parse_time(s):
    if not s:
        return None
    try:
        return dt.datetime.fromisoformat(s.replace("Z", "+00:00"))
    except ValueError:
        return None


def days_since(s):
    t = parse_time(s)
    return (NOW - t).total_seconds() / 86400 if t else None


def out_of_time(reserve_min=0):
    """True once the run has used its time budget minus a reserve for later stages."""
    return time.time() - T0 > RUN_BUDGET - reserve_min * 60


def chunks(xs, n=200):
    for i in range(0, len(xs), n):
        yield xs[i:i + n]


# Example keys inside READMEs and release notes would make GitHub's push
# protection reject the published data, so anything shaped like a credential
# is blanked before publishing. (These are other projects' docs, not ours.)
SECRET_RX = re.compile("|".join([
    r"GOCSPX-[A-Za-z0-9_-]{20,}",                                  # Google OAuth client secret
    r"\b\d{6,}-[a-z0-9]{20,}\.apps\.googleusercontent\.com\b",     # Google OAuth client id
    r"\bAIza[0-9A-Za-z_-]{35}\b",                                   # Google API key
    r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b",                                # AWS access key id
    r"\bgh[pousr]_[A-Za-z0-9]{30,}\b", r"\bgithub_pat_[A-Za-z0-9_]{40,}\b",
    r"\bxox[abposr]-[A-Za-z0-9-]{10,}\b", r"https://hooks\.slack\.com/services/[A-Za-z0-9/]+",
    r"\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b",                     # Stripe
    r"\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}\b",                     # OpenAI / Anthropic
    r"\bSG\.[A-Za-z0-9_-]{16,}\.[A-Za-z0-9_-]{16,}\b",               # SendGrid
    r"\bnpm_[A-Za-z0-9]{36}\b", r"\bpypi-[A-Za-z0-9_-]{50,}\b", r"\bglpat-[A-Za-z0-9_-]{20,}\b",
    r"\b(?:AC|SK)[0-9a-f]{32}\b",                                    # Twilio
    r"\b[MN][A-Za-z\d]{23,25}\.[\w-]{6}\.[\w-]{27,}\b",               # Discord bot token
    r"\bhf_[A-Za-z0-9]{30,}\b", r"\bdop_v1_[a-f0-9]{64}\b", r"\bshp(?:at|ss|pa)_[a-fA-F0-9]{32}\b",
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)",
    r"(?:[Cc]lient_secret|CLIENT_SECRET|api_secret|API_SECRET|secret_key|SECRET_KEY|access_token|ACCESS_TOKEN|auth_token|AUTH_TOKEN)[\"']?\s*[:=]\s*[\"']?[A-Za-z0-9/+_-]{24,}",
]))


def scrub(text):
    return SECRET_RX.sub("[redacted]", text) if text else text


GH_RE = re.compile(r"github\.com/([A-Za-z0-9_.-]+)/([A-Za-z0-9_.-]+)")
SKIP_OWNERS = {"sponsors", "orgs", "topics", "user-attachments", "features", "apps", "marketplace"}


def gh_repo(text):
    """Return 'owner/repo' (lowercase) for the first GitHub repo link in text."""
    if not text:
        return None
    for m in GH_RE.finditer(text):
        owner, repo = m.group(1), m.group(2)
        repo = re.sub(r"\.git$", "", repo)
        if owner.lower() in SKIP_OWNERS or repo.lower() in ("releases", "issues"):
            continue
        return f"{owner}/{repo}".lower()
    return None


# ---------------------------------------------------------------- discover
def cask_rank(token, repo_name=""):
    """Lower is better: stable casks beat nightly/beta/dev variants, and a
    cask named like the repo beats side tools (e.g. insomnia over inso)."""
    bad = bool(re.search(r"nightly|beta|alpha|dev(eloper)?$|preview|insiders|canary|@|-rc|snapshot|edge|tip", token))
    nt, nr = _norm(token), _norm(repo_name)
    near = nt == nr or nt.startswith(nr) or (nr.startswith(nt) and len(nt) >= 0.7 * len(nr))
    return (bad, not near, len(token))


SEARCH_TOPICS = [
    "tauri-app", "electron-app", "desktop-app", "macos-app", "windows-app", "linux-app",
    "menubar-app", "wpf", "winui", "winforms", "swiftui", "appkit", "avalonia", "cross-platform-app",
    "gtk", "gtk4", "qt", "qt6", "flutter-desktop", "wails", "neutralinojs", "egui", "iced", "slint",
    "screenshot", "screen-recorder", "markdown-editor", "password-manager", "video-player",
    "music-player", "note-taking", "file-manager", "clipboard-manager", "pdf-reader", "ebook-reader",
    "download-manager", "torrent-client", "image-viewer", "image-editor", "audio-editor", "video-editor",
    "text-editor", "code-editor", "terminal-emulator", "launcher", "window-manager", "system-monitor",
    "backup-tool", "file-sync", "vpn-client", "email-client", "rss-reader", "podcast-app",
    "productivity-app", "todo-app", "pomodoro", "time-tracker", "emulator", "game-launcher",
    "llm-app", "ai-desktop", "chatgpt-app", "whisper", "ocr", "translation", "diagram",
    "cli-app", "command-line-tool", "tui",
]
AWESOME_LISTS = [
    "https://raw.githubusercontent.com/serhii-londar/open-source-mac-os-apps/master/README.md",
    "https://raw.githubusercontent.com/jaywcjlove/awesome-mac/master/README.md",
    "https://raw.githubusercontent.com/luong-komorebi/Awesome-Linux-Software/master/README.md",
    "https://raw.githubusercontent.com/Awesome-Windows/Awesome/main/README.md",
    "https://raw.githubusercontent.com/0PandaDEV/awesome-windows/main/README.md",
    "https://raw.githubusercontent.com/agarrharr/awesome-cli-apps/master/readme.md",
    "https://raw.githubusercontent.com/Axorax/awesome-free-apps/main/README.md",
    "https://raw.githubusercontent.com/sb2nov/mac-setup/main/README.md",
]
SCOOP_BUCKETS = ["Extras", "Games", "Nonportable"]
DATA_URL = os.environ.get("OPENSHELF_DATA_URL", "https://gbrlmartinlopez-08080808.github.io/Openshelf/data/")
SUPABASE = os.environ.get("OPENSHELF_SUPABASE_URL", "https://ojynxqftqaaeiuphctqr.supabase.co")
SUPABASE_KEY = os.environ.get("OPENSHELF_SUPABASE_KEY", "sb_publishable_7DXcXfhLrA1r_3cgp09fpg__UwAtbty")


def discover():
    cands = {}

    def add(repo, src, info):
        if not repo:
            return
        cands.setdefault(repo, {})[src] = info

    log("discover: Homebrew casks")
    r = get("https://formulae.brew.sh/api/cask.json", timeout=120)
    casks = r.json() if r else []
    for c in casks:
        repo = gh_repo(c.get("url")) or gh_repo(c.get("homepage"))
        if not repo:
            continue
        old = (cands.get(repo) or {}).get("brew")
        rname = repo.split("/")[1]
        if old and cask_rank(old["token"], rname) <= cask_rank(c["token"], rname):
            continue
        add(repo, "brew", {
            "token": c["token"], "name": (c.get("name") or [None])[0],
            "desc": c.get("desc"), "homepage": c.get("homepage"),
            "version": c.get("version"), "auto_updates": bool(c.get("auto_updates")),
            "gatekeeper_fail": "gatekeeper" in str(c.get("deprecation_reason") or "") + str(c.get("disable_reason") or ""),
            "deprecated": bool(c.get("deprecated") or c.get("disabled")),
            "deprecation_reason": c.get("deprecation_reason") or c.get("disable_reason"),
            "min_macos": json.dumps((c.get("depends_on") or {}).get("macos")) if (c.get("depends_on") or {}).get("macos") else None,
        })

    for bname in SCOOP_BUCKETS:
        log(f"discover: Scoop {bname} bucket")
        bucket = CACHE / f"scoop-{bname.lower()}"
        if bucket.exists():
            subprocess.run(["git", "-C", str(bucket), "pull", "-q", "--depth", "1"], check=False)
        else:
            subprocess.run(["git", "clone", "-q", "--depth", "1",
                            f"https://github.com/ScoopInstaller/{bname}.git", str(bucket)], check=False)
        for f in sorted((bucket / "bucket").glob("*.json")):
            try:
                m = json.loads(f.read_text(encoding="utf-8-sig"))
            except Exception:
                continue
            cv = m.get("checkver")
            cv_gh = cv.get("github") if isinstance(cv, dict) else None
            url = m.get("url") or json.dumps(m.get("architecture") or {})
            repo = gh_repo(cv_gh) or gh_repo(str(url)) or gh_repo(m.get("homepage"))
            if repo and "scoop" not in cands.get(repo, {}):
                add(repo, "scoop", {"name": f.stem, "bucket": bname.lower(), "desc": m.get("description"),
                                    "homepage": m.get("homepage"), "version": m.get("version")})

    log("discover: GitHub topic search")
    for topic in SEARCH_TOPICS:
        for page in (1, 2):
            q = f"topic:{topic} stars:>={max(MIN_STARS, 300)} archived:false"
            items = gh_search(q, page=page)
            for it in items:
                add(it["full_name"].lower(), "search", {"topic": topic})
                remember_meta(it)
            if len(items) < 100:
                break

    discover_more(add)
    discover_known(add, {c["token"]: c for c in casks})
    try:
        sweep(add)
    except Exception as e:                 # a failed sweep must never stop the daily update
        log("sweep failed:", e)

    # Keep any repo that was in the previous catalog so apps never vanish
    # just because a source changed shape for a day.
    prev = load("candidates.json", {})
    for repo, srcs in prev.items():
        cands.setdefault(repo, srcs)
    save("candidates.json", cands)
    save("meta.json", META)
    log(f"discover: {len(cands)} candidate repos "
        f"(brew {sum('brew' in v for v in cands.values())}, "
        f"scoop {sum('scoop' in v for v in cands.values())}, "
        f"search {sum('search' in v for v in cands.values())}, "
        f"flathub {sum('flathub' in v for v in cands.values())}, "
        f"lists {sum('list' in v for v in cands.values())}, "
        f"submitted {sum('submitted' in v for v in cands.values())})")


def discover_more(add):
    """Flathub, curated 'awesome' lists, and apps suggested on the site."""
    log("discover: Flathub")
    fh = load("flathub.json", {})
    r = get("https://flathub.org/api/v2/appstream", timeout=60)
    ids = r.json() if r else []
    todo = [i for i in ids if i not in fh or (days_since(fh[i].get("fetched")) or 99) > 7]

    def one(app_id):
        x = get(f"https://flathub.org/api/v2/appstream/{app_id}", timeout=30)
        try:
            j = x.json() if x else None
        except ValueError:
            j = None
        if not j:
            return app_id, {"fetched": NOW.isoformat()}
        urls = j.get("urls") or {}
        shots = []
        for sc in (j.get("screenshots") or [])[:3]:
            sizes = sc.get("sizes") or {} if isinstance(sc, dict) else {}
            if isinstance(sizes, list):   # some entries use [{width, src}, ...]
                sizes = {f"{x.get('width', 0)}x{x.get('height', 0)}": x.get("src") for x in sizes if isinstance(x, dict)}
            best = None
            for k, v in sizes.items():
                try:
                    w = int(str(k).split("x")[0])
                except ValueError:
                    continue
                if not isinstance(v, str):
                    continue
                if 600 <= w <= 1400 and (best is None or abs(w - 900) < abs(best[0] - 900)):
                    best = (w, v)
            if best:
                shots.append(best[1])
        return app_id, {"fetched": NOW.isoformat(), "name": j.get("name"), "summary": j.get("summary"),
                        "icon": j.get("icon"), "homepage": urls.get("homepage"),
                        "repo": gh_repo(urls.get("vcs_browser")) or gh_repo(urls.get("homepage")) or gh_repo(urls.get("bugtracker")),
                        "license": j.get("project_license"), "free": j.get("is_free_license"),
                        "categories": j.get("categories") or [], "shots": shots, "eol": bool(j.get("is_eol"))}

    def safe(app_id):
        try:
            return one(app_id)
        except Exception:
            return app_id, {"fetched": NOW.isoformat()}

    with cf.ThreadPoolExecutor(8) as ex:
        for app_id, info in ex.map(safe, todo):
            fh[app_id] = info
    save("flathub.json", fh)
    for app_id, info in fh.items():
        if info.get("repo") and info.get("free") is not False and not info.get("eol"):
            add(info["repo"], "flathub", {"id": app_id, "name": info.get("name"), "summary": info.get("summary")})

    log("discover: curated lists")
    for url in AWESOME_LISTS:
        r = get(url, timeout=60)
        if not r:
            continue
        n = 0
        for m in GH_RE.finditer(r.text):
            repo = gh_repo(m.group(0))
            if repo and not repo.startswith(url.split("/")[3].lower() + "/"):
                add(repo, "list", {"from": url.split("/")[3] + "/" + url.split("/")[4]})
                n += 1
        log(f"  {url.split('/')[3]}/{url.split('/')[4]}: {n} links")

    log("discover: suggested on the site")
    try:
        r = S.post(f"{SUPABASE}/rest/v1/rpc/openshelf_list_submissions", json={},
                   headers={"apikey": SUPABASE_KEY, "Content-Type": "application/json"}, timeout=30)
        for row in (r.json() if r.ok else []):
            repo = gh_repo("github.com/" + row["repo"])
            if repo:
                add(repo, "submitted", {"at": row.get("created_at")})
    except Exception as e:
        log("  submissions unavailable:", e)


def scoop_manifest(ref):
    """'extras/gimp' -> parsed manifest from that Scoop bucket (cloned on demand)."""
    bk, name = ref.split("/", 1)
    bucket = CACHE / f"scoop-{bk.lower()}"
    if not bucket.exists():
        subprocess.run(["git", "clone", "-q", "--depth", "1",
                        f"https://github.com/ScoopInstaller/{bk.capitalize()}.git", str(bucket)], check=False)
    f = bucket / "bucket" / f"{name}.json"
    try:
        return json.loads(f.read_text(encoding="utf-8-sig"))
    except Exception:
        return None


def discover_known(add, casks):
    """Famous apps that live outside GitHub releases (GIMP, LibreOffice, VLC...).
    Package ids are checked against the live package lists, so a renamed
    package is skipped instead of producing a broken install command."""
    log(f"discover: {len(KNOWN)} well-known apps")
    fh = load("flathub.json", {})
    for repo, k in KNOWN.items():
        add(repo, "known", {"name": k["name"], "download": k.get("download"), "home": k.get("home")})
        for tok in ([k["brew"]] if isinstance(k.get("brew"), str) else k.get("brew") or []):
            c = casks.get(tok)
            if c:
                add(repo, "brew", {
                    "token": c["token"], "name": (c.get("name") or [None])[0], "desc": c.get("desc"),
                    "homepage": c.get("homepage"), "version": c.get("version"),
                    "auto_updates": bool(c.get("auto_updates")), "gatekeeper_fail": False,
                    "deprecated": bool(c.get("deprecated") or c.get("disabled")),
                    "deprecation_reason": c.get("deprecation_reason") or c.get("disable_reason"), "min_macos": None})
                break
        if k.get("scoop"):
            mf = scoop_manifest(k["scoop"])
            if mf:
                bk, name = k["scoop"].split("/", 1)
                add(repo, "scoop", {"name": name, "bucket": bk, "desc": mf.get("description"),
                                    "homepage": mf.get("homepage"), "version": mf.get("version")})
        if k.get("flathub") and k["flathub"] in fh:
            info = fh[k["flathub"]]
            add(repo, "flathub", {"id": k["flathub"], "name": info.get("name"), "summary": info.get("summary")})


SWEEP_TOPICS = [
    # app frameworks and platforms
    "electron", "tauri", "desktop", "desktop-application", "gui", "gui-application", "macos", "windows",
    "linux-desktop", "cross-platform", "menubar", "system-tray", "tray-app", "qt5", "pyqt", "pyqt5", "pyside6",
    "wxwidgets", "javafx", "maui", "dotnet-maui", "uwp", "win32", "libadwaita", "gnome-app", "kde", "flutter-app",
    "compose-desktop", "compose-multiplatform", "fyne", "dioxus", "imgui", "react-native-windows", "nwjs",
    # what people look for
    "photo-editor", "image-editor", "drawing", "painting", "pixel-art", "vector-graphics", "3d", "cad", "3d-printing",
    "animation", "screen-recording", "screenshot-tool", "video-downloader", "youtube-downloader", "media-player",
    "music", "audio", "daw", "synthesizer", "podcast", "radio", "subtitles", "streaming", "obs-plugin",
    "notes", "knowledge-base", "pkm", "zettelkasten", "wiki", "writing", "journal", "mind-map", "kanban", "todo",
    "calendar", "habit-tracker", "flashcards", "reading", "epub", "pdf", "pdf-editor", "office", "spreadsheet",
    "presentation", "diagrams", "whiteboard", "budget", "personal-finance", "accounting", "invoice",
    "chat", "messenger", "matrix", "irc", "email", "mastodon", "fediverse", "nostr", "discord-client",
    "browser", "web-browser", "privacy", "security-tools", "encryption", "2fa", "authenticator", "vpn",
    "firewall", "adblock", "password", "file-transfer", "file-sharing", "sync", "backup", "cloud-storage",
    "remote-desktop", "ssh-client", "sftp", "ftp-client", "network", "network-monitor", "proxy",
    "git-client", "git-gui", "database-gui", "sql-client", "api-client", "http-client", "rest-client",
    "devtools", "ide", "text-editor", "markdown", "terminal", "shell", "docker-gui", "kubernetes-gui",
    "clipboard", "launcher", "productivity", "automation", "hotkeys", "keyboard", "mouse", "window-management",
    "tiling-window-manager", "wallpaper", "desktop-widgets", "system-utility", "disk-usage", "file-explorer",
    "cleaner", "uninstaller", "battery", "monitoring", "benchmark", "hardware-monitor", "fan-control",
    "game", "games", "game-engine", "game-mod", "mod-manager", "modding", "retro-gaming", "game-launcher",
    "minecraft-launcher", "steam", "emulation", "chess", "education", "learning", "language-learning",
    "science", "astronomy", "math", "chemistry", "electronics", "gis", "maps", "weather", "health",
    "local-llm", "llm-client", "chatgpt-desktop", "ai-assistant", "speech-to-text", "text-to-speech",
    "image-generation", "stable-diffusion-webui", "comfyui", "translation-app", "ocr-app", "rag",
]
SWEEP_WORDS = ["desktop app", "desktop application", "for macOS", "for Windows", "menu bar app",
               "cross-platform app", "open-source alternative", "native app", "electron app", "tauri app"]


def sweep(add):
    """Wide search for apps, every SWEEP_DAYS: many more topics, phrases, and
    repos created recently, so new apps are found without anyone adding them."""
    state = load("state.json", {})
    last = state.get("last_sweep")
    if last and (days_since(last) or 99) < SWEEP_DAYS and os.environ.get("FORCE_SWEEP") != "1":
        log(f"sweep: last wide sweep {last[:10]}, next in {SWEEP_DAYS - days_since(last):.1f} days")
        return
    found = set()

    def run(q, pages=2):
        for page in range(1, pages + 1):
            if out_of_time(200):
                return
            items = gh_search(q, page=page)
            for it in items:
                r = it["full_name"].lower()
                add(r, "search", {"topic": q[:60]})
                remember_meta(it)
                found.add(r)
            if len(items) < 100:
                break

    log(f"sweep: {len(SWEEP_TOPICS)} topics, {len(SWEEP_WORDS)} phrases, new repos")
    for t in SWEEP_TOPICS:
        run(f"topic:{t} stars:>={max(MIN_STARS, 100)} archived:false")
    for w in SWEEP_WORDS:
        run(f'"{w}" in:description stars:>={max(MIN_STARS, 150)} archived:false', pages=3)
    # brand-new apps: created in the last ~4 months, already getting attention
    since = (NOW - dt.timedelta(days=120)).date().isoformat()
    for t in ("desktop-app", "electron", "tauri", "macos", "windows", "linux", "gui", "app", "desktop", "cross-platform",
              "swiftui", "flutter", "qt", "gtk", "productivity", "llm", "ai", "privacy", "self-hosted", "open-source"):
        run(f"topic:{t} created:>{since} stars:>={MIN_STARS}", pages=2)
    for w in ("desktop app", "macOS app", "Windows app", "menu bar"):
        run(f'"{w}" in:description created:>{since} stars:>={MIN_STARS}', pages=2)
    state["last_sweep"] = NOW.isoformat()
    state["last_sweep_found"] = len(found)
    save("state.json", state)
    log(f"sweep: {len(found)} repos seen")


# ---------------------------------------------------------------- metadata
META = load("meta.json", {})
_search_lock = threading.Lock()
_last_search = [0.0]


def gh_search(q, page=1):
    with _search_lock:
        wait = 2.1 - (time.time() - _last_search[0])
        if wait > 0:
            time.sleep(wait)
        _last_search[0] = time.time()
    url = "https://api.github.com/search/repositories?" + urllib.parse.urlencode(
        {"q": q, "per_page": 100, "page": page, "sort": "stars"})
    for i in range(4):
        r = S.get(url, headers=GH_HEADERS, timeout=30)
        if r.status_code == 200:
            return r.json().get("items", [])
        if r.status_code in (403, 429):
            reset = int(r.headers.get("x-ratelimit-reset", time.time() + 30))
            time.sleep(min(70, max(5, reset - time.time() + 1)))
            continue
        if r.status_code == 422:
            return []
        time.sleep(3)
    return []


def remember_meta(it):
    lic = it.get("license") or {}
    META[it["full_name"].lower()] = {
        "full_name": it["full_name"], "id": it["id"],
        "description": it.get("description"), "homepage": it.get("homepage"),
        "stars": it.get("stargazers_count", 0), "forks": it.get("forks_count", 0),
        "open_issues": it.get("open_issues_count", 0), "language": it.get("language"),
        "topics": it.get("topics", []), "license": lic.get("spdx_id"),
        "license_name": lic.get("name"), "archived": it.get("archived", False),
        "fork": it.get("fork", False), "created_at": it.get("created_at"),
        "pushed_at": it.get("pushed_at"), "default_branch": it.get("default_branch"),
        "size": it.get("size", 0), "owner": it["owner"]["login"],
        "owner_type": it["owner"].get("type"), "owner_id": it["owner"].get("id"),
        "owner_avatar": it["owner"].get("avatar_url"),
        "fetched": NOW.isoformat(),
    }


def fetch_meta():
    cands = load("candidates.json", {})
    todo = [r for r in cands if r not in META
            or (days_since(META[r].get("fetched")) or 99) > STALE_DAYS]
    log(f"meta: {len(todo)} of {len(cands)} repos need fresh details")
    batch, length = [], 0
    done = 0

    def flush():
        nonlocal batch, length, done
        if not batch:
            return
        q = " ".join(f"repo:{b}" for b in batch)
        found = set()
        for it in gh_search(q):
            remember_meta(it)
            found.add(it["full_name"].lower())
        for b in batch:
            if b not in found and b not in META:
                META[b] = {"missing": True, "fetched": NOW.isoformat()}
            elif b not in found:
                META[b]["fetched"] = NOW.isoformat()  # renamed/moved; keep old data
        done += len(batch)
        if done % 200 < len(batch):
            log(f"meta: {done}/{len(todo)}")
            save("meta.json", META)
        batch, length = [], 0

    for repo in todo:
        piece = len(repo) + 6
        if length + piece > 240 or len(batch) >= 10:
            flush()
        batch.append(repo)
        length += piece
    flush()
    save("meta.json", META)


# ---------------------------------------------------------------- assets
WIN_EXT = (".exe", ".msi", ".msix", ".msixbundle", ".appx", ".appxbundle")
MAC_EXT = (".dmg", ".pkg")
SKIP_WORDS = ("blockmap", "symbols", "debug", "pdb", "dsym", "dbgsym", "source", "src", "sha256", "sha512",
              "checksum", ".sig", ".asc", ".minisig", ".yml", ".yaml", ".json", ".txt")
MOBILE_WORDS = ("android", ".apk", "ios", ".ipa", ".aab")
LINUX_EXT = (".appimage", ".deb", ".rpm", ".flatpak", ".flatpakref", ".snap", ".pkg.tar.zst")


def arch_of(n):
    n = n.lower()
    if "universal" in n:
        return "universal"
    if re.search(r"arm-?64|aarch64|apple|silicon|\bm1\b", n):
        return "arm64"
    if re.search(r"armv7|armhf|arm32|armv6", n):
        return "arm32"
    if re.search(r"x86[_-]64|x64|amd64|win64|intel|64bit|64-bit", n):
        return "x64"
    if re.search(r"x86|ia32|win32|i386|i686|32bit|32-bit", n):
        return "x86"
    return None


def classify(asset):
    n = asset["name"].lower()
    if any(w in n for w in SKIP_WORDS) or any(w in n for w in MOBILE_WORDS):
        return None
    kind = None
    if n.endswith(LINUX_EXT):
        kind = ("linux", "portable" if n.endswith(".appimage") else "installer")
    elif "linux" in n and n.endswith((".tar.gz", ".tar.xz", ".tar.bz2", ".zip", ".tgz")):
        kind = ("linux", "archive")
    elif "linux" in n:
        return None
    elif n.endswith(WIN_EXT):
        kind = ("windows", "installer" if not re.search(r"portable|standalone", n) else "portable")
        if n.endswith(".exe") and re.search(r"cli|server|headless", n) and "setup" not in n:
            kind = ("windows", "portable")
    elif n.endswith(MAC_EXT):
        kind = ("mac", "installer")
    elif n.endswith((".zip", ".7z", ".tar.gz", ".tar.xz")):
        if re.search(r"mac|darwin|osx|apple", n):
            kind = ("mac", "archive")
        elif re.search(r"windows|(^|[-_.\s])(win|win32|win64|pc)([-_.\s]|$)", n):
            kind = ("windows", "portable")
    if not kind:
        return None
    return {"os": kind[0], "type": kind[1], "arch": arch_of(n)}


def integrity_files(names):
    low = [n.lower() for n in names]
    return {
        "checksums": any(re.search(r"sha256|sha512|checksum|\.sha\d*$|sums", n) for n in low),
        "signatures": any(n.endswith((".asc", ".sig", ".minisig", ".sigstore", ".pem", ".sigstore.json", ".intoto.jsonl")) for n in low),
        "sbom": any(re.search(r"sbom|spdx|cyclonedx", n) for n in low),
    }


def prepare_release(rel):
    """Filter cached assets and match SHA-256 values to exact release filenames."""
    files = [f for f in rel.get("files") or [] if classify(f)]
    names = {f["name"] for f in files}
    matches = collections.defaultdict(set)
    for line in (rel.get("notes") or "").splitlines():
        # Recognize the explicit "filename: SHA-256" form, not arbitrary hashes.
        m = re.fullmatch(r"(.+?):\s*([0-9a-fA-F]{64})", line.strip().strip("`"))
        if m and m[1].strip().strip("`") in names:
            matches[m[1].strip().strip("`")].add(m[2].lower())
    for f in files:
        hashes = matches.get(f["name"], ())
        if len(hashes) == 1:
            f["sha256"] = next(iter(hashes))
            f["sha256_source"] = "release_notes"
        else:
            f.pop("sha256", None)
            f.pop("sha256_source", None)
    integrity = rel["integrity"] = rel.get("integrity") or {}
    integrity["checksums"] = bool(integrity.get("checksums") or any(f.get("sha256") for f in files))
    rel["files"] = files


# ---------------------------------------------------------------- enrich
DETAIL = load("detail.json", {})
_detail_lock = threading.Lock()


def is_candidate(repo):
    m = META.get(repo)
    if repo in KNOWN:
        return bool(m) and not m.get("missing")   # hand-checked: official mirror of a known app
    if not m or m.get("missing") or m.get("fork"):
        return False
    if (m.get("stars") or 0) < (10 if "submitted" in load_cands().get(repo, {}) else MIN_STARS):
        return False
    if not m.get("license"):
        return False                       # no license = not open source
    if m["license"] in ("NOASSERTION", "OTHER") and not m.get("language"):
        return False                       # release-only mirror of a closed app
    return True


def ungh(path):
    r = get("https://ungh.cc/" + path, timeout=40)
    try:
        return r.json() if r else None
    except ValueError:
        return None


def enrich_one(repo):
    m = META[repo]
    full = m["full_name"]
    d = {"fetched": NOW.isoformat()}
    rel = ungh(f"repos/{full}/releases")
    releases = (rel or {}).get("releases") or []
    d["release_count"] = len(releases)
    total_dl = 0
    chosen = None
    for r in releases:
        assets = r.get("assets") or []
        total_dl += sum(a.get("downloadCount") or 0 for a in assets)
        if chosen or r.get("draft"):
            continue
        plat = [a for a in assets if (classify({"name": a["downloadUrl"].rsplit("/", 1)[-1]}) or {}).get("os") in ("windows", "mac")]
        if plat and not r.get("prerelease"):
            chosen = r
    if not chosen:
        for r in releases:  # fall back to a pre-release if that's all there is
            if any((classify({"name": a["downloadUrl"].rsplit("/", 1)[-1]}) or {}).get("os") in ("windows", "mac") for a in r.get("assets") or []):
                chosen = r
                break
    d["total_downloads"] = total_dl
    if releases:
        d["last_release_at"] = releases[0].get("publishedAt")
    # recent version history with what changed in each one
    d["versions"] = [{"tag": r.get("tag"), "name": r.get("name"), "date": r.get("publishedAt"),
                      "pre": bool(r.get("prerelease")), "notes": scrub((r.get("markdown") or "")[:2400])}
                     for r in releases if not r.get("draft")][:8]
    if chosen:
        names = [a["downloadUrl"].rsplit("/", 1)[-1] for a in chosen.get("assets") or []]
        files = []
        for a in chosen.get("assets") or []:
            name = urllib.parse.unquote(a["downloadUrl"].rsplit("/", 1)[-1])
            c = classify({"name": name})
            if c:
                files.append({**c, "name": name, "url": a["downloadUrl"], "size": a.get("size"),
                              "downloads": a.get("downloadCount") or 0, "date": a.get("updatedAt")})
        d["release"] = {
            "tag": chosen.get("tag"), "name": chosen.get("name"), "date": chosen.get("publishedAt"),
            "prerelease": chosen.get("prerelease"), "notes": (chosen.get("markdown") or "")[:12000],
            "files": files, "integrity": integrity_files(names),
            "all_assets": len(names),
        }
    br = m.get("default_branch") or "HEAD"
    for fn in ("README.md", "readme.md", "Readme.md", "README.MD", "README.markdown", "README.rst", "README.txt", "README", "docs/README.md", ".github/README.md"):
        r = get(f"https://raw.githubusercontent.com/{full}/{br}/{fn}", timeout=30)
        if r is not None and r.text.strip():
            d["readme"] = r.text[:60000]
            break
    sc = get(f"https://api.securityscorecards.dev/projects/github.com/{full}", timeout=30)
    if sc:
        try:
            j = sc.json()
            d["scorecard"] = {"score": j.get("score"), "date": j.get("date"),
                              "checks": [{"name": c["name"], "score": c.get("score"),
                                          "reason": c.get("reason")} for c in j.get("checks", [])]}
        except ValueError:
            pass
    eco = get("https://repos.ecosyste.ms/api/v1/hosts/GitHub/repositories/" + urllib.parse.quote(full, safe=""), timeout=30)
    if eco:
        try:
            cs = eco.json().get("commit_stats") or {}
            d["committers"] = cs.get("total_committers")
            d["commits"] = cs.get("total_commits")
        except ValueError:
            pass
    return repo, d


def enrich():
    cands = load("candidates.json", {})
    pool = [r for r in cands if is_candidate(r)]
    pool.sort(key=lambda r: -(META[r].get("stars") or 0))
    pool = pool[: int(MAX_APPS * 1.6)]     # head-room: some will have no desktop builds
    for r in KNOWN:
        if r in cands and is_candidate(r) and r not in pool:
            pool.append(r)
    todo = [r for r in pool if r not in DETAIL or (days_since(DETAIL[r].get("fetched")) or 99) > STALE_DAYS
            or "versions" not in DETAIL[r]]
    # brand-new apps first, then apps with no version history yet (most popular first),
    # then the ones checked longest ago
    todo.sort(key=lambda r: (r in DETAIL, "versions" in DETAIL.get(r, {}),
                             -(META[r].get("stars") or 0) if "versions" not in DETAIL.get(r, {}) else 0,
                             DETAIL.get(r, {}).get("fetched") or ""))
    log(f"enrich: {len(pool)} open-source candidates, {len(todo)} to refresh")
    n = 0

    def safe(repo):
        try:
            return enrich_one(repo)
        except Exception as e:
            log(f"  enrich {repo} failed: {e}")
            return repo, None

    with cf.ThreadPoolExecutor(8) as ex:
        for part in chunks(todo, 160):
            if out_of_time(75):
                log(f"enrich: time budget reached, {len(todo) - n} left for the next run")
                break
            for repo, d in ex.map(safe, part):
                n += 1
                if d is None:
                    continue
                with _detail_lock:
                    DETAIL[repo] = d
            log(f"enrich: {n}/{len(todo)}")
            save("detail.json", DETAIL)
    save("detail.json", DETAIL)


# ---------------------------------------------------------------- images
IMG_DIR = CACHE / "img"
IMG_DIR.mkdir(exist_ok=True)
MD_IMG = re.compile(r"!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+\"[^\"]*\")?\s*\)")
HTML_IMG = re.compile(r"<img[^>]+src=[\"']([^\"']+)[\"']", re.I)
BAD_IMG = re.compile(r"shields\.io|badge|badgen|travis-ci|codecov|circleci|appveyor|"
                     r"sponsor|donate|ko-fi|buymeacoffee|paypal|opencollective|patreon|"
                     r"contrib\.rocks|star-history|api\.star|trendshift|producthunt|"
                     r"\.svg(\?|$)|gitter|discord|liberapay|flathub|microsoft\.com/.*badge|"
                     r"get-it-on|download-on|app-store|f-droid|weblate|crowdin|hosted\.weblate|"
                     r"stargazers|forks|readme-stats|wakatime|komarev|visitor", re.I)


def readme_images(repo, md):
    m = META[repo]
    base = f"https://raw.githubusercontent.com/{m['full_name']}/{m.get('default_branch') or 'HEAD'}/"
    out = []
    for u in MD_IMG.findall(md) + HTML_IMG.findall(md):
        u = u.strip()
        if BAD_IMG.search(u):
            continue
        if u.startswith("//"):
            u = "https:" + u
        elif not u.startswith("http"):
            u = urllib.parse.urljoin(base, u.lstrip("./") if not u.startswith("/") else u[1:])
        u = re.sub(r"github\.com/([^/]+)/([^/]+)/(blob|raw)/", r"raw.githubusercontent.com/\1/\2/", u)
        if u not in out:
            out.append(u)
    return out[:8]


def fetch_image(url, max_bytes=6_000_000):
    r = get(url, timeout=30)
    if not r or len(r.content) > max_bytes:
        return None
    data = r.content
    if url.lower().split("?")[0].endswith(".svg") or "svg" in r.headers.get("content-type", "") or data[:400].lstrip().startswith((b"<svg", b"<?xml")):
        try:  # rasterize SVG logos (optional dependency)
            import cairosvg
            data = cairosvg.svg2png(bytestring=data, output_width=256)
        except Exception:
            return None
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(data))
        im.seek(0)
        im = im.convert("RGBA")
        return im
    except Exception:
        return None


def to_webp(im, size=None, crop=None, q=62, bg=None):
    from PIL import Image
    if crop:  # cover-crop to WxH
        W, H = crop
        s = max(W / im.width, H / im.height)
        im = im.resize((max(1, round(im.width * s)), max(1, round(im.height * s))), Image.LANCZOS)
        left = (im.width - W) // 2
        im = im.crop((left, 0, left + W, H))
    elif size:
        im = im.copy()
        im.thumbnail(size, Image.LANCZOS)
    if bg is not None:
        canvas = Image.new("RGBA", im.size, bg)
        canvas.alpha_composite(im)
        im = canvas
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=q, method=5)
    return buf.getvalue()


def image_one(repo):
    """Icon (README logo or owner avatar) + up to 3 screenshots, as webp files."""
    m, d = META[repo], DETAIL.get(repo, {})
    key = hashlib.sha1(repo.encode()).hexdigest()[:12]
    marker = IMG_DIR / f"{key}.done"
    if marker.exists() and (time.time() - marker.stat().st_mtime) < 30 * 86400:
        return repo, json.loads(marker.read_text())
    res = {"icon": None, "shots": []}
    icon_im = None
    for u in readme_images(repo, d.get("readme") or ""):
        if len(res["shots"]) >= 2 and icon_im is not None:
            break
        im = fetch_image(u)
        if im is None or im.width < 64:
            continue
        ratio = im.width / im.height
        name = u.lower()
        if icon_im is None and 0.8 <= ratio <= 1.25 and im.width <= 1200 and re.search(r"logo|icon|appicon|banner", name):
            icon_im = im
            res["icon_src"] = "readme"
            continue
        if ratio >= 1.15 and im.width >= 480 and len(res["shots"]) < 2 and not re.search(r"logo|icon", name):
            i = len(res["shots"])
            (IMG_DIR / f"{key}-s{i}.webp").write_bytes(to_webp(im, size=(880, 600), q=50, bg=(255, 255, 255, 255)))
            if i == 0:
                (IMG_DIR / f"{key}-t.webp").write_bytes(to_webp(im, crop=(400, 250), q=50, bg=(255, 255, 255, 255)))
            res["shots"].append(f"{key}-s{i}.webp")
    if icon_im is None and m.get("owner_id"):
        icon_im = fetch_image(f"https://avatars.githubusercontent.com/u/{m['owner_id']}?s=160&v=4")
        res["icon_src"] = "avatar"
    if icon_im is not None:
        (IMG_DIR / f"{key}-i.webp").write_bytes(to_webp(icon_im, size=(96, 96), q=75))
        res["icon"] = f"{key}-i.webp"
    if res["shots"]:
        res["thumb"] = f"{key}-t.webp"
    marker.write_text(json.dumps(res))
    return repo, res


def images():
    apps = catalog_repos()
    log(f"images: {len(apps)} apps")
    out = load("images.json", {})
    n = 0

    def safe(repo):
        try:
            return image_one(repo)
        except Exception as e:
            log(f"  images {repo} failed: {e}")
            return repo, None

    with cf.ThreadPoolExecutor(10) as ex:
        for part in chunks(apps, 300):
            if out_of_time(45):
                log("images: time budget reached, the rest waits for the next run")
                break
            for repo, res in ex.map(safe, part):
                n += 1
                if res is not None:
                    out[repo] = res
            if n % 1200 < 300:
                log(f"images: {n}/{len(apps)}")
            save("images.json", out)
    save("images.json", out)


# ---------------------------------------------------------------- icons
ICON_RULES_PNG = [
    (r"src-tauri/icons/(128x128@2x|icon|256x256|512x512)\.png$", 100),
    (r"\.appiconset/[^/]*(1024|512|256)[^/]*\.png$", 96),
    (r"(^|/)build/icons?/(1024x1024|512x512|256x256)\.png$", 95),
    (r"(^|/)build/icon\.(png|icns)$", 93),
    (r"\.appiconset/[^/]*\.png$", 88),
    (r"(^|/)[^/]*\.icns$", 86),
    (r"icons/hicolor/(512x512|256x256|128x128|scalable)/apps/[^/]+\.png$", 90),
    (r"mipmap-xxx?hdpi/ic_launcher(_round)?\.png$", 84),
    (r"(^|/)web/icons/icon-(512|192)\.png$", 84),
    (r"(^|/)(app[-_]?icon|icon|logo)(@2x|-?512|-?256|-?1024)?\.png$", 78),
    (r"(^|/)(resources|assets|res|images|img|media|static|public|data|icons?|branding|logos?|art|design|\.github|packaging|dist|platform|win|mac|macos|windows|linux)/[^/]*(app[-_]?icon|icon|logo)[^/]*\.png$", 72),
    (r"(^|/)[^/]*(app[-_]?icon|logo)[^/]*\.png$", 62),
    (r"(^|/)[^/]*(app[-_]?icon|icon|logo)[^/]*\.ico$", 60),
]
ICON_RULES = [(rx[:-len(r"\.png$")] + r"\.(png|svg)$", sc) if rx.endswith(r"\.png$") else (rx, sc) for rx, sc in ICON_RULES_PNG]
ICON_BAD = re.compile(r"node_modules|vendor|demo|plugin|example|third[_-]?party|/test|tests/|example|sample|fixture|screenshot|badge|flag|emoji|"
                      r"tray|status|toolbar|menu|button|arrow|cursor|(^|/)docs?/|16x16|24x24|32x32|48x48|_16|_32|-16|-32|"
                      r"mask|monochrome|foreground|background|mono|small|tiny|notification|splash|banner|social|preview|og-image", re.I)


def repo_icon_candidates(repo):
    m = META[repo]
    files = ungh(f"repos/{m['full_name']}/files/{m.get('default_branch') or 'main'}")
    out = []
    for f in (files or {}).get("files", []):
        path, size = f.get("path", ""), f.get("size") or 0
        low = path.lower()
        if not low.endswith((".png", ".ico", ".icns", ".svg")) or size < 300 or size > 3_000_000 or (not low.endswith(".svg") and size < 1500):
            continue
        for rx, sc in ICON_RULES:
            if re.search(rx, low):
                if ICON_BAD.search(low):
                    sc -= 30
                sc -= low.count("/") * 0.5
                if low.endswith(".svg"):
                    sc -= 3
                out.append((sc, path))
                break
    out.sort(reverse=True)
    base = f"https://raw.githubusercontent.com/{m['full_name']}/{m.get('default_branch') or 'HEAD'}/"
    return [(sc, base + urllib.parse.quote(p)) for sc, p in out[:4] if sc >= 55]


LINK_RE = re.compile(r"<link\b[^>]*>", re.I)


def homepage_icon_candidates(url):
    if not url or not url.startswith("http") or "github.com" in url:
        return []
    r = get(url, timeout=20)
    if not r or "html" not in r.headers.get("content-type", ""):
        return []
    html = r.text[:400_000]
    out = []
    for tag in LINK_RE.findall(html):
        rel = (re.search(r'rel=["\']([^"\']+)', tag, re.I) or [None, ""])[1].lower()
        href = (re.search(r'href=["\']([^"\']+)', tag, re.I) or [None, ""])[1]
        if not href:
            continue
        full = urllib.parse.urljoin(r.url, href)
        if "apple-touch-icon" in rel:
            out.append((90, full))
        elif "manifest" in rel:
            mf = get(full, timeout=15)
            try:
                for ic in (mf.json().get("icons") or []) if mf else []:
                    sz = max([int(x.split("x")[0]) for x in (ic.get("sizes") or "0x0").split() if "x" in x] or [0])
                    if sz >= 128 and not str(ic.get("src", "")).endswith(".svg"):
                        out.append((80 + min(sz, 512) / 100, urllib.parse.urljoin(full, ic["src"])))
            except Exception:
                pass
        elif "icon" in rel:
            sz = re.search(r'sizes=["\'](\d+)x', tag)
            if href.lower().split("?")[0].endswith(".svg") or "any" in tag.lower():
                out.append((68, full))
            elif sz and int(sz.group(1)) >= 96:
                out.append((70 + int(sz.group(1)) / 100, full))
            elif not sz:
                out.append((50, full))  # unknown size: good_icon rejects anything under 48px
    out.append((45, urllib.parse.urljoin(r.url, "/favicon.ico")))
    out.sort(reverse=True)
    return out[:4]


def good_icon(im):
    if im is None:
        return None
    w, h = im.size
    if w < 48 or h < 48 or not (0.8 <= w / h <= 1.25):
        return None
    # skip images that are nearly one flat colour
    small = im.convert("RGBA").resize((16, 16))
    px = [p for p in small.getdata() if p[3] > 40]
    if len(px) < 20 or len({(r // 32, g // 32, b // 32) for r, g, b, a in px}) < 2:
        return None
    return im


def icon_one(repo):
    key = hashlib.sha1(repo.encode()).hexdigest()[:12]
    marker = IMG_DIR / f"{key}.icon2"
    if marker.exists() and (time.time() - marker.stat().st_mtime) < 30 * 86400:
        return repo, json.loads(marker.read_text())
    m, srcs = META[repo], load_cands().get(repo, {})
    prev = json.loads((IMG_DIR / f"{key}.done").read_text()) if (IMG_DIR / f"{key}.done").exists() else {}
    fh = load_flathub().get((srcs.get("flathub") or {}).get("id"), {})
    tries = []
    if fh.get("icon"):
        tries.append(("flathub", 200, fh["icon"]))
    tries += [("repo", sc, u) for sc, u in repo_icon_candidates(repo)]
    if prev.get("icon_src") == "readme":
        tries.append(("readme", 75, None))
    home = m.get("homepage") or (srcs.get("brew") or {}).get("homepage") or (srcs.get("scoop") or {}).get("homepage") or fh.get("homepage")
    tries += [("homepage", sc, u) for sc, u in homepage_icon_candidates(home)]
    if m.get("owner_type") == "Organization" and m.get("owner_id"):
        tries.append(("org", 40, f"https://avatars.githubusercontent.com/u/{m['owner_id']}?s=160&v=4"))
    tries.sort(key=lambda t: -t[1])
    res = {"icon_src": None}
    for src, sc, url in tries:
        if src == "readme":
            res["icon_src"] = "readme"
            break
        im = good_icon(fetch_image(url))
        if im is not None:
            (IMG_DIR / f"{key}-i.webp").write_bytes(to_webp(im, size=(96, 96), q=78))
            res["icon_src"] = src
            break
    # screenshots from Flathub when the README had none
    if not prev.get("shots") and fh.get("shots"):
        shots = []
        for i, u in enumerate(fh["shots"][:2]):
            im = fetch_image(u)
            if im is None:
                continue
            (IMG_DIR / f"{key}-s{len(shots)}.webp").write_bytes(to_webp(im, size=(880, 600), q=50, bg=(255, 255, 255, 255)))
            if not shots:
                (IMG_DIR / f"{key}-t.webp").write_bytes(to_webp(im, crop=(400, 250), q=50, bg=(255, 255, 255, 255)))
            shots.append(f"{key}-s{len(shots)}.webp")
        if shots:
            res["shots"] = shots
    marker.write_text(json.dumps(res))
    return repo, res


_FH = None


def load_flathub():
    global _FH
    if _FH is None:
        _FH = load("flathub.json", {})
    return _FH


def icons():
    apps = catalog_repos()
    out = load("images.json", {})
    log(f"icons: {len(apps)} apps")
    n = 0

    def safe(repo):
        try:
            return icon_one(repo)
        except Exception as e:
            log(f"  icons {repo} failed: {e}")
            return repo, {"icon_src": "error"}

    def results():
        with cf.ThreadPoolExecutor(10) as ex:
            for part in chunks(apps, 300):
                if out_of_time(25):
                    log("icons: time budget reached, the rest waits for the next run")
                    return
                yield from ex.map(safe, part)

    for repo, res in results():
        if res.get("icon_src") == "error":
            continue
        e = out.setdefault(repo, {"icon": None, "shots": []})
        key = hashlib.sha1(repo.encode()).hexdigest()[:12]
        if res.get("icon_src") in ("flathub", "repo", "homepage", "org"):
            e["icon"], e["icon_src"] = f"{key}-i.webp", res["icon_src"]
        elif res.get("icon_src") is None and e.get("icon_src") == "avatar" and META[repo].get("owner_type") == "User":
            e["icon"] = None
        if res.get("shots") and not e.get("shots"):
            e["shots"], e["thumb"] = res["shots"], f"{key}-t.webp"
        n += 1
        if n % 200 == 0:
            log(f"icons: {n}/{len(apps)}")
            save("images.json", out)
    save("images.json", out)
    c = collections.Counter((out.get(r) or {}).get("icon_src") if (out.get(r) or {}).get("icon") else "none" for r in apps)
    log("icons: sources " + ", ".join(f"{k} {v}" for k, v in c.most_common()))


# ---------------------------------------------------------------- trust
NOT_APP_DESC = re.compile(r"^(an? )?(library|framework|sdk|toolkit|font|typeface|icon)|"
                          r"build cross-platform desktop apps|protocol buffers|physics engine|"
                          r"a simple and easy-to-use library|game programming library|"
                          r"command-line utility that creates projects", re.I)
NOT_APP_TOPICS = {"font", "fonts", "typeface", "icons", "icon-font", "programming-font", "nerd-fonts", "iconfont", "monospace-font"}


def is_app(repo):
    if repo in KNOWN:
        return True
    m, srcs = META[repo], load_cands().get(repo, {})
    if (srcs.get("brew") or {}).get("token", "").startswith("font-"):
        return False
    if NOT_APP_TOPICS & set(m.get("topics") or []):
        return False
    if NOT_APP_DESC.search((m.get("description") or "").strip()):
        return False
    name = m["full_name"].split("/")[1].lower()
    if re.search(r"font|icons$|^awesome-", name):
        return False
    return True


def catalog_repos():
    """Repos that make the catalog: well-known apps first, then by stars."""
    apps = [r for r in DETAIL if r in META and is_candidate(r) and has_desktop(r)]
    apps.sort(key=lambda r: (r not in KNOWN, -(META[r].get("stars") or 0)))
    return apps[:MAX_APPS]


def has_desktop(repo):
    d, srcs = DETAIL.get(repo, {}), load_cands().get(repo, {})
    files = (d.get("release") or {}).get("files") or []
    return is_app(repo) and (bool(files) or repo in KNOWN or "brew" in srcs or "scoop" in srcs or "flathub" in srcs)


_CANDS = None


def load_cands():
    global _CANDS
    if _CANDS is None:
        _CANDS = load("candidates.json", {})
    return _CANDS


OSI_COMMON = {"MIT", "Apache-2.0", "GPL-3.0", "GPL-2.0", "AGPL-3.0", "LGPL-3.0", "LGPL-2.1",
              "BSD-3-Clause", "BSD-2-Clause", "MPL-2.0", "ISC", "Unlicense", "EPL-2.0",
              "GPL-3.0-or-later", "GPL-2.0-or-later", "0BSD", "Zlib", "CC0-1.0", "WTFPL", "BSL-1.0",
              "EUPL-1.2", "Artistic-2.0", "MS-PL", "OFL-1.1"}


def license_of(repo):
    lic = META[repo].get("license")
    if repo in KNOWN and (not lic or lic in ("NOASSERTION", "OTHER")):
        return KNOWN[repo].get("license") or lic
    return lic


def trust(repo):
    """Score 0-100 from five evidence groups. Returns score, parts, pros, cons."""
    m, d, srcs = META[repo], DETAIL.get(repo, {}), load_cands().get(repo, {})
    rel = d.get("release") or {}
    pros, cons = [], []
    stars = m.get("stars") or 0
    age_days = days_since(m.get("created_at")) or 0
    push_days = days_since(m.get("pushed_at"))
    rel_days = days_since(rel.get("date") or d.get("last_release_at"))
    committers = d.get("committers")
    downloads = d.get("total_downloads") or 0

    # 1. Community (0-25): stars, downloads, contributors
    c = min(12, 12 * math.log10(max(stars, 1)) / 4.7)          # 50k stars = full
    c += min(7, 7 * math.log10(max(downloads, 1)) / 6)          # 1M downloads = full
    if committers:
        c += min(6, 6 * math.log10(committers) / 2)             # 100 contributors = full
    else:
        c += 2
    if repo in KNOWN:
        # a hand-picked flagship app: its GitHub mirror's stars and download
        # counts miss most of its users, who download from the official site
        c = max(c, 20)
        pros.append("One of the best-known open-source apps in its field")
    community = round(min(25, c), 1)
    if stars >= 10000:
        pros.append(f"Very widely used: {stars:,} GitHub stars")
    elif stars >= 1000:
        pros.append(f"Established community: {stars:,} GitHub stars")
    elif stars < 400:
        cons.append(f"Small community ({stars:,} stars): fewer people are watching the code")
    if committers and committers >= 50:
        pros.append(f"{committers:,} people have contributed code")
    elif committers is not None and committers <= 2:
        cons.append("Maintained by one or two people: updates depend on them")

    # 2. Maintenance (0-25)
    mt = 0
    if push_days is not None:
        mt += 13 if push_days < 30 else 10 if push_days < 90 else 6 if push_days < 365 else 1
    if rel_days is not None:
        mt += 12 if rel_days < 60 else 9 if rel_days < 180 else 5 if rel_days < 365 else 1
    if repo in KNOWN and not m.get("archived") and any(
            s in srcs and not (srcs[s] or {}).get("deprecated") for s in ("brew", "scoop", "flathub")):
        # released from its own site, so GitHub release dates are missing;
        # current packages in Homebrew/Scoop/Flathub show it is maintained
        mt = max(mt, 20)
        push_days = min(push_days or 0, 29) if push_days is not None and push_days < 400 else push_days
    maintenance = mt
    if m.get("archived"):
        maintenance = 0
        cons.append("The project is archived: it gets no more fixes, including security fixes")
    elif push_days is not None and push_days > 365:
        cons.append("No code changes in over a year")
    elif push_days is not None and push_days < 30:
        pros.append("Actively developed: code changed in the last 30 days")
    if rel_days is not None and rel_days > 540 and not m.get("archived"):
        cons.append("The latest release is more than 18 months old")

    # 3. Security practices (0-20): OpenSSF Scorecard
    sc = (d.get("scorecard") or {}).get("score")
    if sc is not None and repo in KNOWN and sc < 5:
        security = 9.0                     # Scorecard only sees the read-only GitHub mirror
        cons.append("Security checks ran on the GitHub mirror only; main development happens elsewhere")
    elif sc is not None:
        security = round(sc * 2, 1)
        checks = {x["name"]: x.get("score") for x in d["scorecard"].get("checks", [])}
        if sc >= 7:
            pros.append(f"Strong security practices (OpenSSF Scorecard {sc}/10)")
        elif sc < 4:
            cons.append(f"Weak automated security checks (OpenSSF Scorecard {sc}/10)")
        if (checks.get("Vulnerabilities") or 10) < 7 and checks.get("Vulnerabilities", -1) >= 0:
            cons.append("Scorecard found known vulnerabilities in dependencies")
        if checks.get("Code-Review", -1) is not None and checks.get("Code-Review", -1) >= 8:
            pros.append("Code changes are reviewed before merging")
        if checks.get("Dangerous-Workflow", 10) == 0:
            cons.append("Build workflow has a pattern Scorecard flags as dangerous")
    else:
        security = 9.0  # unknown: neutral-low
        cons.append("No OpenSSF Scorecard report yet, so security practices are unverified")

    # 4. Release integrity (0-15)
    integ = rel.get("integrity") or {}
    ri = 0
    if rel.get("files"):
        ri += 6                                 # built and published on GitHub itself
        pros.append("Downloads come straight from the project's own GitHub releases")
    elif repo in KNOWN:
        ri += 6
        pros.append("Downloads come from the project's official website")
        if "brew" in srcs or "scoop" in srcs:
            ri += 4
            pros.append("Homebrew/Scoop packages pin the download's checksum")
    elif "brew" in srcs or "scoop" in srcs:
        ri += 4
    if integ.get("checksums"):
        ri += 4
        pros.append("Checksum evidence found in release notes or attachments")
    if integ.get("signatures"):
        ri += 4
        pros.append("Release files are cryptographically signed")
    if integ.get("sbom"):
        ri += 1
    brew = srcs.get("brew") or {}
    if brew.get("gatekeeper_fail"):
        ri = max(0, ri - 4)
        cons.append("macOS Gatekeeper rejects this app (not notarized by Apple); you'll need to approve it manually")
    if not integ.get("checksums") and not integ.get("signatures") and rel.get("files") and repo not in KNOWN:
        cons.append("OpenShelf didn't find checksums or signatures in the release data it checked")
    integrity = min(15, ri)

    # 5. Transparency (0-15)
    tr = 0
    lic = license_of(repo)
    if lic in OSI_COMMON:
        tr += 5
    elif lic:
        tr += 2
        cons.append("Custom or unusual license: read it before relying on the app")
    if age_days > 3 * 365:
        tr += 4
        pros.append(f"Around since {m['created_at'][:4]}")
    elif age_days > 365:
        tr += 3
    elif age_days < 180:
        cons.append("Young project (under 6 months old)")
    if "brew" in srcs:
        tr += 3
        pros.append("Listed in Homebrew, which reviews submissions")
    if "scoop" in srcs:
        tr += 3
        pros.append("Listed in Scoop's curated Extras bucket")
    transparency = min(15, tr)

    score = round(community + maintenance + security + integrity + transparency)
    if m.get("archived"):
        score = min(score, 45)
    if brew.get("deprecated") and not brew.get("gatekeeper_fail"):
        cons.append(f"Homebrew deprecated it ({(brew.get('deprecation_reason') or 'reason not given').replace('_', ' ')})")
        score -= 5
    score = max(0, min(100, score))
    level = "high" if score >= 75 else "good" if score >= 60 else "caution" if score >= 42 else "low"
    parts = {"community": community, "maintenance": maintenance, "security": security,
             "integrity": integrity, "transparency": transparency}
    return score, level, parts, pros[:6], cons[:6]


# ---------------------------------------------------------------- build
CATS = [
    ("ai", "AI & Machine Learning", r"\b(ai|llm|gpt|chatgpt|ollama|machine-learning|stable-diffusion|whisper|openai|claude|copilot|transcri)"),
    ("dev", "Developer Tools", r"\b(ide|code-editor|developer|devtools|git|terminal|api-client|database|sql|docker|kubernetes|http-client|regex|json|debugger|compiler|vscode|programming)"),
    ("security", "Security & Privacy", r"\b(password|security|privacy|encrypt|vpn|2fa|totp|firewall|authenticator|keepass|tor|antivirus|wireguard|proxy)"),
    ("media", "Video & Audio", r"\b(video|audio|music|player|podcast|stream|obs|youtube|mpv|media|recorder|spotify|radio|sound|ffmpeg|subtitle)"),
    ("graphics", "Graphics & Design", r"\b(image|photo|design|draw|paint|3d|svg|icon|pixel|diagram|whiteboard|screenshot|color|gif|figma|blender|vector)"),
    ("productivity", "Productivity & Notes", r"\b(note|markdown|todo|productivity|calendar|pomodoro|knowledge|writing|wiki|pdf|ebook|reader|office|document|mind-?map|kanban|time-tracking|journal)"),
    ("internet", "Internet & Downloads", r"\b(browser|download|torrent|rss|email|mail|ftp|sync|file-sharing|share|cloud|webdav|bittorrent)"),
    ("chat", "Chat & Social", r"\b(chat|messag|discord|telegram|slack|matrix|irc|social|mastodon|whatsapp|signal|twitter)"),
    ("games", "Games & Emulators", r"\b(game|emulator|gaming|minecraft|steam|retro|nintendo|playstation|launcher)"),
    ("system", "System & Utilities", r"\b(window-manager|menubar|menu-bar|clipboard|system|utility|monitor|launcher|keyboard|mouse|tiling|dock|tray|battery|disk|cleaner|backup|file-manager|finder|explorer|automation|hotkey|shortcut|wallpaper|display|bluetooth|uninstall)"),
]


def categorize(repo):
    m = META[repo]
    srcs = load_cands().get(repo, {})
    text = " ".join([" ".join(m.get("topics") or []), m.get("description") or "",
                     (srcs.get("brew") or {}).get("desc") or "", (srcs.get("scoop") or {}).get("desc") or "",
                     m["full_name"].split("/")[1]]).lower()
    topics = " ".join(m.get("topics") or []).lower()
    best, best_n = "system", 0
    for cid, _, rx in CATS:
        n = len(re.findall(rx, topics)) * 2 + len(re.findall(rx, text))
        if n > best_n:
            best, best_n = cid, n
    return best


def slugify(s):
    s = re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")
    return s or "app"


def _norm(s):
    return re.sub(r"[^a-z0-9]", "", s.lower())


def readme_title(repo):
    md = DETAIL.get(repo, {}).get("readme") or ""
    rn = _norm(META[repo]["full_name"].split("/")[1])
    heads = re.findall(r"^#\s+(.+)$", md, re.M)[:3] + re.findall(r"<h1[^>]*>(.*?)</h1>", md, re.S | re.I)[:2] \
        + re.findall(r"^([^\n]{2,40})\n[=]{3,}\s*$", md, re.M)[:2]
    for raw in heads:
        t = re.sub(r"!\[[^\]]*\](\([^)]*\)|\[[^\]]*\])|<[^>]+>", "", raw)
        t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", t)
        t = re.sub(r"<https?://[^>]+>|https?://\S+", "", t)
        t = re.sub(r"\s+", " ", t).strip(" #*`_:-|")
        if not t or len(t) > 32 or not t.isascii():
            continue
        nt = _norm(t)
        if nt == rn or (nt.startswith(rn) and len(t.split()) <= 3 and len(rn) >= 3):
            return t
    return None


GENERIC = {"desktop", "app", "client", "gui", "ui", "core", "electron", "desktop-app", "mac", "windows"}


def pretty_name(repo):
    if repo in KNOWN:
        return KNOWN[repo]["name"]
    m, srcs = META[repo], load_cands().get(repo, {})
    n = (srcs.get("brew") or {}).get("name")
    if m["full_name"].split("/")[1].lower() in GENERIC:
        if n and len(n) < 40:
            return n
        md = DETAIL.get(repo, {}).get("readme") or ""
        h = re.search(r"^#\s+(.+)$", md, re.M)
        if h:
            t = re.sub(r"\[([^\]]*)\]\([^)]*\)", r"\1", h.group(1)).strip(" #*")
            if t.isascii() and len(t.split()) <= 4:
                return t
    rk = cask_rank(srcs["brew"]["token"], m["full_name"].split("/")[1]) if n else (True, True, 0)
    if n and len(n) < 40 and not rk[0] and not rk[1]:
        return n
    t = readme_title(repo)
    if t:
        return t
    if n and len(n) < 40 and not rk[1]:
        return re.sub(r"\s*(nightly|beta|preview|dev|\(.*\))$", "", n, flags=re.I)
    name = m["full_name"].split("/")[1]
    if name.lower() in ("desktop", "app", "client", "gui", "ui", "electron", "core"):
        name = m["owner"] + " " + name
    if name.lower() == name and "-" in name:
        return " ".join(w.capitalize() for w in name.split("-"))
    return name[0].upper() + name[1:]


def icon_color(key):
    """Average colour of the icon's saturated pixels, for gradient headers."""
    p = IMG_DIR / key if key else None
    if not p or not p.exists():
        return None
    try:
        from PIL import Image
        im = Image.open(p).convert("RGBA").resize((24, 24))
        px = [(r, g, b) for r, g, b, a in im.getdata() if a > 128 and (max(r, g, b) - min(r, g, b)) > 40]
        if len(px) < 12:
            return None
        r, g, b = (sum(c[i] for c in px) // len(px) for i in range(3))
        return f"#{r:02x}{g:02x}{b:02x}"
    except Exception:
        return None


HIST = load("history.json", {})
HIST_FIRST_RUN = not HIST          # the very first catalog is the baseline, not "new"
TODAY = NOW.date().isoformat()


def trend_of(hist, m):
    """Stars gained per week. Uses daily history once it exists, else lifetime velocity for young repos."""
    pts = sorted(hist.get("stars", {}).items())
    if len(pts) >= 2:
        d0, s0 = pts[0]
        for d, v in pts:
            if (dt.date.fromisoformat(TODAY) - dt.date.fromisoformat(d)).days <= 7:
                d0, s0 = d, v
                break
        span = max(1, (dt.date.fromisoformat(pts[-1][0]) - dt.date.fromisoformat(d0)).days)
        if span >= 1 and pts[-1][1] >= s0:
            return round((pts[-1][1] - s0) * 7 / span)
    age = days_since(m.get("created_at")) or 3650
    return round((m.get("stars") or 0) * 7 / max(age, 30)) if age < 730 else 0


def build():
    imgs = load("images.json", {})
    cands = load_cands()
    apps = catalog_repos()
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "apps").mkdir(exist_ok=True)

    used, catalog, details = set(), [], {}
    run_updated = []
    for repo in apps:
        m, d, srcs = META[repo], DETAIL[repo], cands.get(repo, {})
        name = pretty_name(repo)
        slug = slugify(name)
        if slug in used:
            slug = slugify(m["full_name"])
        used.add(slug)
        rel = d.get("release") or {}
        if rel:
            prepare_release(rel)
        score, level, parts, pros, cons = trust(repo)
        files = rel.get("files") or []
        order = {"windows": 0, "mac": 1, "linux": 2}
        plats = sorted({f["os"] for f in files} | ({"mac"} if "brew" in srcs else set()) | ({"windows"} if "scoop" in srcs else set()) | ({"linux"} if "flathub" in srcs else set()), key=order.get)
        if not plats:
            continue
        im = dict(imgs.get(repo, {}))
        if im.get("icon_src") == "avatar" and m.get("owner_type") == "User":
            im["icon"] = None       # a person's profile photo is not an app icon
        install = {}
        if "brew" in srcs:
            install["brew"] = f"brew install --cask {srcs['brew']['token']}"
        if "scoop" in srcs:
            bk = srcs["scoop"].get("bucket", "extras")
            install["scoop"] = f"scoop bucket add {bk}; scoop install {bk}/{srcs['scoop']['name']}"
        if "flathub" in srcs:
            install["flathub"] = f"flatpak install flathub {srcs['flathub']['id']}"
        k = KNOWN.get(repo) or {}
        desc = k.get("desc") or m.get("description") or (srcs.get("flathub") or {}).get("summary") or (srcs.get("brew") or {}).get("desc") or (srcs.get("scoop") or {}).get("desc") or ""
        hist = HIST.setdefault(repo, {"first": TODAY, "baseline": HIST_FIRST_RUN, "stars": {}})
        hist["stars"][TODAY] = m.get("stars") or 0
        hist["stars"] = dict(sorted(hist["stars"].items())[-60:])
        version = rel.get("tag") or (srcs.get("brew") or {}).get("version") or (srcs.get("scoop") or {}).get("version")
        if version:
            version = str(version).split(",")[0]
        prev_v = hist.get("v")
        if version and prev_v and version != prev_v and not m.get("archived"):
            run_updated.append({"id": slug, "from": prev_v, "to": version,
                                "date": rel.get("date") or d.get("last_release_at")})
        if version and version != prev_v:
            hist["v"] = version
            hist["vlog"] = ([[version, TODAY]] + [x for x in hist.get("vlog", []) if x[0] != version])[:12]
        trend = trend_of(hist, m)
        shard = int(hashlib.sha1(slug.encode()).hexdigest(), 16) % 512
        catalog.append({
            "id": slug, "repo": m["full_name"], "name": name, "owner": m["owner"],
            "ownerType": m.get("owner_type"), "desc": desc.strip()[:300],
            "cat": categorize(repo), "topics": (m.get("topics") or [])[:8],
            "stars": m.get("stars"), "forks": m.get("forks"), "issues": m.get("open_issues"),
            "lang": m.get("language"), "license": license_of(repo), "licenseName": m.get("license_name") if m.get("license") == license_of(repo) else license_of(repo),
            "created": m.get("created_at"), "pushed": m.get("pushed_at"), "archived": m.get("archived"),
            "homepage": k.get("home") or m.get("homepage") or (srcs.get("brew") or {}).get("homepage"),
            "official": k.get("download"),
            "alt": alts_for(repo, m),
            "platforms": plats, "oneClick": sorted({f["os"] for f in files}, key=order.get),
            "version": version,
            "released": rel.get("date") or d.get("last_release_at"),
            "downloads": d.get("total_downloads") or 0, "committers": d.get("committers"),
            "trust": score, "level": level, "parts": parts,
            "scorecard": (d.get("scorecard") or {}).get("score"),
            "icon": im.get("icon"), "thumb": im.get("thumb"), "shots": len(im.get("shots") or []),
            "color": icon_color(im.get("icon")),
            "install": install, "shard": shard,
            "sources": sorted(srcs.keys()),
            "added": None if hist.get("baseline") else hist["first"],
            "trend": trend,
        })
        details.setdefault(shard, {})[slug] = {
            "pros": pros, "cons": cons,
            "release": {**{x: rel.get(x) for x in ("tag", "name", "date", "prerelease", "integrity", "all_assets")},
                        "notes": scrub(rel.get("notes"))} if rel else None,
            "files": files, "readme": scrub((d.get("readme") or "")[:40000]) or None, "branch": m.get("default_branch"),
            "versions": [{**v, "notes": scrub((v.get("notes") or "")[:1500])} for v in (d.get("versions") or [])[:6]],
            "seen": hist.get("vlog", [])[:8], "official": k.get("download"),
            "scorecard": d.get("scorecard"), "shots": im.get("shots") or [],
            "brew": srcs.get("brew"), "scoop": srcs.get("scoop"), "releaseCount": d.get("release_count"),
        }
    # Images are packed into a few JSON bundles of data: URIs, so the whole
    # site is ~70 static files and works on any static host.
    def uri(k):
        p = IMG_DIR / k if k else None
        if not p or not p.exists():
            return None
        return "data:image/webp;base64," + base64.b64encode(p.read_bytes()).decode()

    icons, thumbs = {}, {}
    for a in catalog:
        if a["icon"] and (u := uri(a["icon"])):
            icons[a["icon"]] = u
            thumbs.setdefault(a["shard"] % 16, {})[a["icon"]] = u
        else:
            a["icon"] = None
        if a["thumb"] and (u := uri(a["thumb"])):
            thumbs.setdefault(a["shard"] % 16, {})[a["thumb"]] = u
        else:
            a["thumb"] = None
        det = details[a["shard"]][a["id"]]
        det["shots"] = [u for u in (uri(s) for s in det["shots"][:2]) if u]
    for sub in ("apps", "thumbs"):
        (OUT / sub).mkdir(exist_ok=True)
        for f in (OUT / sub).glob("*.json"):
            f.unlink()
    for shard, data in details.items():
        (OUT / "apps" / f"{shard}.json").write_text(json.dumps(data, separators=(",", ":")))
    for n, data in thumbs.items():
        (OUT / "thumbs" / f"{n}.json").write_text(json.dumps(data, separators=(",", ":")))
    (OUT / "icons.json").write_text(json.dumps(icons, separators=(",", ":")))
    # small first-paint bundle for the home page mosaic (most-starred apps)
    top = [a["icon"] for a in sorted(catalog, key=lambda a: -(a["stars"] or 0)) if a["icon"]][:260]
    (OUT / "mosaic.json").write_text(json.dumps({k: icons[k] for k in top}, separators=(",", ":")))
    keep = icons
    cats = [{"id": c, "name": n, "count": sum(a["cat"] == c for a in catalog)} for c, n, _ in CATS]
    save("history.json", HIST)
    meta = {"generated": NOW.isoformat(), "count": len(catalog), "categories": cats,
            "newThisWeek": sum(1 for a in catalog if a["added"] and days_since(a["added"] + "T00:00:00+00:00") <= 7),
            "sources": {"brew": sum("brew" in a["sources"] for a in catalog),
                        "scoop": sum("scoop" in a["sources"] for a in catalog),
                        "search": sum("search" in a["sources"] for a in catalog),
                        "flathub": sum("flathub" in a["sources"] for a in catalog),
                        "list": sum("list" in a["sources"] for a in catalog),
                        "submitted": sum("submitted" in a["sources"] for a in catalog)}}
    in_cat = collections.Counter(x for a in catalog for x in a["alt"])
    by_repo = {a["repo"].lower(): a["id"] for a in catalog}
    meta["alternatives"] = {n: {"kind": v.get("kind"), "words": v.get("words", []), "count": in_cat[n],
                                "picks": [by_repo[r] for r in v.get("repos", []) if r in by_repo]}
                            for n, v in ALTS.items() if in_cat[n]}
    write_updates(catalog, run_updated, meta)
    (OUT / "catalog.json").write_text(json.dumps({"meta": meta, "apps": catalog}, separators=(",", ":")))
    log(f"build: {len(catalog)} apps, {len(details)} detail shards, {len(keep)} images")


def alts_for(repo, m):
    """Paid/closed apps this one replaces, from the curated list."""
    topics = set(m.get("topics") or [])
    return [n for n, v in ALTS.items() if repo in v.get("repos", []) or topics & set(v.get("topics", []))][:6]


GENERIC_TOPICS = {"desktop", "desktop-app", "app", "electron", "tauri", "macos", "windows", "linux", "gui",
                  "cross-platform", "open-source", "opensource", "free", "hacktoberfest", "javascript", "typescript",
                  "rust", "python", "go", "golang", "cpp", "c", "java", "kotlin", "swift", "csharp", "dotnet", "react",
                  "vue", "svelte", "nodejs", "electron-app", "tauri-app", "desktop-application", "macos-app",
                  "windows-app", "linux-app", "qt", "gtk", "flutter", "swiftui", "self-hosted", "awesome"}


def write_updates(catalog, run_updated, meta):
    """updates.json: what changed in each run (new apps, new versions, new kinds of apps)."""
    prev = load("updates.json", None)
    if prev is None:                       # cache lost: continue from the published copy
        try:
            r = get(DATA_URL + "updates.json", timeout=30)
            prev = r.json() if r else None
        except Exception:
            prev = None
    runs = (prev or {}).get("runs", [])
    added = [a for a in catalog if a["added"] == TODAY]
    by = {a["id"]: a for a in catalog}
    topics = collections.Counter(t for a in added for t in a["topics"] if t not in GENERIC_TOPICS)
    cats = collections.Counter(a["cat"] for a in added)
    run = {"date": TODAY, "at": NOW.isoformat(), "count": len(catalog),
           "added": [a["id"] for a in sorted(added, key=lambda a: -(a["stars"] or 0))],
           "updated": sorted(run_updated, key=lambda u: -((by.get(u["id"]) or {}).get("stars") or 0)),
           "kinds": [{"topic": t, "count": n} for t, n in topics.most_common(12) if n >= 2],
           "cats": dict(cats.most_common())}
    if runs and runs[0].get("date") == TODAY:          # second run on the same day: merge
        old = runs.pop(0)
        run["added"] = list(dict.fromkeys(old.get("added", []) + run["added"]))
        seen = {u["id"] for u in run["updated"]}
        run["updated"] += [u for u in old.get("updated", []) if u["id"] not in seen]
    runs = [run] + [r for r in runs if r.get("added") or r.get("updated")]
    # drop ids that left the catalog so the site never links to a missing app
    for r in runs:
        r["added"] = [i for i in r.get("added", []) if i in by]
        r["updated"] = [u for u in r.get("updated", []) if u["id"] in by]
    runs = runs[:40]
    out = {"generated": NOW.isoformat(), "runs": runs}
    save("updates.json", out)
    (OUT / "updates.json").write_text(json.dumps(out, separators=(",", ":")))
    meta["lastRun"] = {"added": len(run["added"]), "updated": len(run["updated"])}
    log(f"updates: {len(run['added'])} new apps, {len(run['updated'])} new versions this run")


def iconsrc():
    """Backfill icon_src for cached images by comparing icons with owner avatars."""
    from PIL import Image
    out = load("images.json", {})
    todo = [r for r, v in out.items() if v.get("icon") and "icon_src" not in v and META.get(r, {}).get("owner_type") == "User"]
    log(f"iconsrc: checking {len(todo)} user-owned icons")

    def sig(im):
        return list(im.convert("L").resize((12, 12)).getdata())

    def one(repo):
        m = META[repo]
        av = fetch_image(f"https://avatars.githubusercontent.com/u/{m['owner_id']}?s=96&v=4")
        p = IMG_DIR / out[repo]["icon"]
        if av is None or not p.exists():
            return repo, None
        a, b = sig(av), sig(Image.open(p))
        diff = sum(abs(x - y) for x, y in zip(a, b)) / len(a)
        return repo, "avatar" if diff < 18 else "readme"

    with cf.ThreadPoolExecutor(12) as ex:
        for repo, src in ex.map(one, todo):
            if src:
                out[repo]["icon_src"] = src
                key = hashlib.sha1(repo.encode()).hexdigest()[:12]
                mk = IMG_DIR / f"{key}.done"
                if mk.exists():
                    mk.write_text(json.dumps(out[repo]))
    save("images.json", out)
    log("iconsrc: " + str(sum(1 for r in todo if out[r].get("icon_src") == "avatar")) + " were profile photos")


if __name__ == "__main__":
    stage = sys.argv[1] if len(sys.argv) > 1 else "all"
    steps = {"discover": [discover], "meta": [fetch_meta], "enrich": [enrich],
             "images": [images], "icons": [icons], "build": [build], "iconsrc": [iconsrc],
             "all": [discover, fetch_meta, enrich, images, icons, build]}[stage]
    failed = []
    for s in steps:
        if stage == "all" and s is not build and out_of_time(20):
            log(f"{s.__name__}: skipped, out of time")
            continue
        try:
            s()
        except Exception:
            # one broken source or stage must not stop the catalog from being rebuilt
            import traceback
            traceback.print_exc()
            failed.append(s.__name__)
            if s is build:
                raise
    st = load("state.json", {})
    st.update({"last_run": NOW.isoformat(), "failed_stages": failed, "minutes": round((time.time() - T0) / 60)})
    save("state.json", st)
    if stage == "all" and OUT.exists():
        (OUT / "status.json").write_text(json.dumps({"generated": NOW.isoformat(), "failed_stages": failed,
                                                     "last_sweep": st.get("last_sweep"),
                                                     "minutes": st["minutes"]}))
