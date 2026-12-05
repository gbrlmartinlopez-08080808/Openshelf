# OpenShelf

**[Try OpenShelf](https://openshelf-apps.vercel.app/)** · **[Contribute in five minutes](https://github.com/gbrlmartinlopez-08080808/Openshelf/issues/1)**

Help improve the catalog: report a broken upstream link, suggest a missing desktop app, or point out a confusing trust-score signal. No install or download is required to help.

An app store for open-source Windows and Mac apps. A crawler finds apps on GitHub every day, gives each one a trust score, and builds a static website where people can search, compare and download straight from each project's official GitHub release.

## How it works

```
Homebrew casks ─┐
Scoop Extras   ─┼─> discover ─> repo details ─> releases, README, ─> screenshots ─> site/data/*.json
GitHub topics  ─┘   (candidates)  (GitHub search)   Scorecard, contributors   & icons     (static files)
```

| Stage | Source | Notes |
|---|---|---|
| discover | formulae.brew.sh, ScoopInstaller/Extras, GitHub search | about 4,800 candidate repos |
| meta | GitHub search API (10 repos per query) | stars, license, topics, archived, dates |
| enrich | ungh.cc (GitHub mirror), raw.githubusercontent.com, api.securityscorecards.dev, repos.ecosyste.ms | releases and files, README, OpenSSF Scorecard, contributor count |
| images | README images, GitHub avatars | resized to WebP, packed into JSON bundles |
| build | — | `site/data/catalog.json`, `apps/N.json`, `thumbs/N.json`, `icons.json` |

Only repos with an open-source license and at least 150 stars are kept. Forks and download-only mirrors of closed apps are dropped. Each stage caches its results in `crawler/.cache`, so a daily run only refreshes apps older than `STALE_DAYS` (3 by default).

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
| `/sitemap.xml`, `/feed.xml`, `/robots.txt` | Sitemap, RSS of new releases, crawler rules |
| `/og.png`, `/icon/<id>.webp` | Social preview image, app icons |

Design and code changes to `site/` ship with the next daily run (or run the workflow by hand from the Actions tab). Changes under `hosting/` deploy to Vercel automatically when pushed to `main`. Optional Vercel environment variables: `GOOGLE_SITE_VERIFICATION`, `BING_SITE_VERIFICATION` (meta tag values) and `GOOGLE_VERIFICATION_FILE`. To get indexed, follow `BROWSER_SETUP_PROMPT.md`.

## Run it locally

```bash
pip install requests pillow
python3 crawler/crawl.py all          # first run takes about 40 minutes
python3 crawler/build_shell.py        # bundle page + code into site/data/shell.json
python3 crawler/package.py dist
python3 -m http.server -d dist 8000
```

Settings, all optional environment variables: `MAX_APPS` (1500), `MIN_STARS` (150), `STALE_DAYS` (3), `CRAWLER_TOKEN` (a GitHub token, raises search limits).

## Daily updates (free)

`.github/workflows/update.yml` runs every day at 04:17 UTC, or on demand from the Actions tab. It crawls for new and updated apps, rebuilds the data, replaces the `gh-pages` branch with it (one commit, so the repository does not grow) and notifies search engines through IndexNow. The live site picks up the new data within about 30 minutes. No secrets are needed. Crawl state is kept in the Actions cache; `seed/` holds a snapshot used when that cache is empty.

## Removing OpenShelf from the Supabase project

```sql
drop function if exists public.openshelf_list_reviews(text), public.openshelf_upsert_review(text, text, int, text, text, text, text), public.openshelf_delete_review(text, text), public.openshelf_report_review(text, bigint);
drop schema if exists openshelf cascade;
```
Then empty and delete the `openshelf` bucket in Storage.

## Reviews

`site/app.js` has two review backends behind one interface. On claude.ai it uses the artifact database (collection `reviews`, one document per person). Everywhere else it calls the Supabase functions above. Each browser keeps a random key in local storage; only its SHA-256 is stored, so people can edit and delete only their own reviews. Limits: 1,500 characters per review and 30 new reviews per browser per day. On the public site anyone can report a review; a review reported by three different browsers is hidden automatically. To remove one yourself, delete its row in the Supabase Table Editor (schema `openshelf`, table `reviews`).
