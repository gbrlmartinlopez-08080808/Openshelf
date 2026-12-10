# OpenShelf maintainer guide

[Back to OpenShelf](../README.md)

## How it works

```
Homebrew, Scoop, Flathub ─┐
GitHub topics & sweeps   ─┼─> discover ─> repo details ─> releases, versions, ─> icons & ─> site/data/*.json
curated lists, known apps ┘   (candidates)  (GitHub search)   README, Scorecard     screenshots  (static files)
```

| Stage | Source | Notes |
|---|---|---|
| discover | formulae.brew.sh, Scoop buckets, Flathub, awesome lists, GitHub topic search, suggestions from the site, `crawler/known_apps.json` | every 3 days (`SWEEP_DAYS`) a wide sweep adds ~200 more topics, phrases and recently created repos |
| meta | GitHub search API (10 repos per query) | stars, license, topics, archived, dates |
| enrich | ungh.cc (GitHub mirror), raw.githubusercontent.com, api.securityscorecards.dev, repos.ecosyste.ms | releases and files, the last 8 versions with release notes, README, OpenSSF Scorecard, contributor count. New apps first, then the longest-unchecked |
| images | README images, GitHub avatars | resized to WebP, packed into JSON bundles |
| build | — | `site/data/catalog.json`, `apps/N.json`, `thumbs/N.json`, `icons.json`, `updates.json` (new apps, new versions and new kinds of apps per run), `status.json` |

Curated data, edit freely (a push starts a crawl):

- `crawler/known_apps.json`: famous open-source apps whose releases are not on GitHub (GIMP, LibreOffice, VLC, Firefox…), with their GitHub mirror, package ids and official download page. They skip the star and license checks.
- `crawler/alternatives.json`: paid apps (Photoshop, Notion, Microsoft Office…) and the open-source apps people use instead. Powers "alternatives to X" in search and the `/alternatives/<name>` pages; hand-picked apps are listed first.

Only repos with an open-source license and at least 50 stars are kept. Forks and download-only mirrors of closed apps are dropped. Each stage caches its results in `crawler/.cache`, so a daily run only refreshes apps older than `STALE_DAYS` (3 by default).

## Trust score (0 to 100)

| Part | Points | Evidence |
|---|---|---|
| Community | 25 | stars, release downloads, contributors |
| Maintenance | 25 | last code change, last release |
| Security practices | 20 | OpenSSF Scorecard (unscanned projects get a low neutral value) |
| Release integrity | 15 | official GitHub release files, checksums, signatures, SBOM, macOS Gatekeeper status from Homebrew |
| Transparency | 15 | license, project age, listed in Homebrew or Scoop |

Levels: High 75+, Good 60+, Use caution 42+, Low below 42. Archived projects are capped at 45. "Use caution" and "Low" apps show their warnings in a dialog before the download starts. The scoring is in `trust()` in `crawler/crawl.py`.

## Live site and hosting

| Part | Where | Cost |
|---|---|---|
| Page renderer (`hosting/api/render.js`) and routing (`hosting/vercel.json`) | Vercel project `openshelf-apps` (root directory `hosting`), deployed from `main` on every push, https://openshelf-apps.vercel.app | Free (Hobby) |
| Page, code and catalog data (`site/data/*.json`, `og.png`) | `gh-pages` branch of this repo, served by GitHub Pages at `https://gbrlmartinlopez-08080808.github.io/Openshelf/data/` | Free |
| Reviews and review reports | Supabase, schema `openshelf` (not exposed); functions `openshelf_list_reviews`, `openshelf_upsert_review`, `openshelf_delete_review`, `openshelf_report_review` | Free tier |
| Private preview | claude.ai artifact (reviews use the artifact database there) | Included |

Every public address is rendered by `render.js` as complete HTML with its own title, description, canonical link, Open Graph tags and JSON-LD, then the interactive app (`data/shell.json`) loads on top.

| Address | What |
|---|---|
| `/app/<id>`, `/category/<id>`, `/collection/<id>`, `/alternatives/<name>` | Indexable pages (about 1,580) |
| `/browse`, `/collections`, `/trust`, `/about`, `/compare/<a>--<b>` | Other views (compare pages are `noindex`) |
| `/updates` | What's new: new apps, new versions with release notes, new kinds of apps, per day |
| `/saved` | Apps saved in this browser (no account), with their new versions; `/saved?ids=a,b` shares a list |
| `/sitemap.xml`, `/feed.xml`, `/robots.txt` | Sitemap, RSS of new releases, crawler rules |
| `/og.png`, `/icon/<id>.webp` | Social preview image, app icons |

Design and code changes to `site/index.html` or `site/app.js` go live about a minute after they are pushed to `main` (`.github/workflows/site.yml` replaces `shell.json` on `gh-pages`). Changes under `hosting/` deploy to Vercel automatically when pushed to `main`. Optional Vercel environment variables: `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION` (meta tag values) and `GOOGLE_VERIFICATION_FILE`. For search engine setup, see [the browser setup guide](../BROWSER_SETUP_PROMPT.md). Indexing is not guaranteed.

## Run it locally

```bash
pip install requests pillow
python3 crawler/crawl.py all          # first run takes about 40 minutes
python3 crawler/build_shell.py        # bundle page + code into site/data/shell.json
python3 crawler/package.py dist
python3 -m http.server -d dist 8000
```

Settings, all optional environment variables: `MAX_APPS` (12000), `MIN_STARS` (50), `STALE_DAYS` (3), `SWEEP_DAYS` (3), `FORCE_SWEEP=1`, `RUN_BUDGET_MIN` (270), `CRAWLER_TOKEN` (a GitHub token, raises search limits).

## Daily updates (free)

`.github/workflows/update.yml` runs every day at 04:17 UTC, whenever the crawler changes on `main`, or on demand from the Actions tab (tick "Run the wide discovery sweep now" to force a sweep). It crawls for new and updated apps, rebuilds the data, replaces the `gh-pages` branch with it (one commit, so the repository does not grow) and notifies search engines through IndexNow. The live site picks up the new data within about 30 minutes. No secrets are needed.

It is built to run unattended:

- Each stage has a time budget (`RUN_BUDGET_MIN`), and a stage or source that fails is skipped, so the catalog is always rebuilt and published. Work that didn't fit continues on the next run.
- Crawl state (the Actions cache) is saved even when a step fails. `seed/` holds a snapshot used if the cache is ever evicted, and `updates.json` history then continues from the published copy.
- Text in READMEs and release notes that looks like a credential is blanked. If GitHub's secret scanning still rejects the push, `crawler/publish.py` removes the text from the flagged files and retries.
- GitHub turns off scheduled workflows after 60 days without commits. The last step commits `.github/heartbeat` once every 35 days to prevent that.
- GitHub emails the repository owner if a run fails. `data/status.json` on the live data shows the last run, its length and any skipped stages.

## Removing OpenShelf from the Supabase project

```sql
drop function if exists public.openshelf_list_reviews(text), public.openshelf_upsert_review(text, text, int, text, text, text, text), public.openshelf_delete_review(text, text), public.openshelf_report_review(text, bigint);
drop schema if exists openshelf cascade;
```
Then empty and delete the `openshelf` bucket in Storage.

## Reviews

`site/app.js` has two review backends behind one interface. On claude.ai it uses the artifact database (collection `reviews`, one document per person). Everywhere else it calls the Supabase functions above. Each browser keeps a random key in local storage; only its SHA-256 is stored, so people can edit and delete only their own reviews. Limits: 1,500 characters per review and 30 new reviews per browser per day. On the public site anyone can report a review; a review reported by three different browsers is hidden automatically. To remove one yourself, delete its row in the Supabase Table Editor (schema `openshelf`, table `reviews`).
