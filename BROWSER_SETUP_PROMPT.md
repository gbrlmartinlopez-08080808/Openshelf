# Prompt for Claude in Chrome: get OpenShelf onto Google

Copy everything inside the box into Claude in Chrome. Be signed in to your Google and Vercel accounts in Chrome first.

```text
You are helping me make my website OpenShelf (https://openshelf-apps.vercel.app) show up in Google and Bing. Work through the steps below in order, in my Chrome browser.

Ground rules:
- Stop and ask me before: signing in or choosing an account, entering any password or 2-step code, accepting terms, anything that costs money, publishing or posting anything public, and any setting not described here.
- Never type a password or secret into a chat or a page other than the official sign-in page, and never paste secrets back to me.
- If a page looks different from these instructions, describe what you see and ask me how to continue rather than guessing.
- After each step, tell me in one line what you did and what you saw.

STEP 1 - Google Search Console: add the site
1. Open https://search.google.com/search-console
2. Add property > choose "URL prefix" (not "Domain") > enter exactly: https://openshelf-apps.vercel.app/
3. When it asks how to verify, choose "HTML tag". It shows a tag like <meta name="google-site-verification" content="ABC123..." />. Copy ONLY the value inside content="...". Do not click Verify yet.

STEP 2 - Vercel: add the verification code
1. Open https://vercel.com/dashboard and open the project "openshelf-apps" (team "Gabriel's projects").
2. Settings > Environment Variables > add:
   Key: GOOGLE_SITE_VERIFICATION
   Value: the content value from Step 1
   Environments: Production (Preview is fine too). Save.
3. Go to Deployments, open the most recent Production deployment, open its "..." menu and choose Redeploy. Confirm. Wait until it says Ready (usually under a minute).
4. Open view-source:https://openshelf-apps.vercel.app/ and confirm the page source contains google-site-verification with that value. If it doesn't, wait a minute, reload, and check again.

STEP 3 - Google Search Console: verify and submit
1. Return to the Search Console tab and click Verify. It should say ownership verified.
2. Left menu > Sitemaps > in "Add a new sitemap" type sitemap.xml > Submit. "Success" is ideal. "Couldn't fetch" right after adding is normal; tell me and move on.
3. Left menu > URL inspection. For each URL below, paste it into the top search bar, wait for the result, and click "Request indexing". Google allows roughly 10 per day; stop when it says the quota is reached and tell me which ones are left.
   https://openshelf-apps.vercel.app/
   https://openshelf-apps.vercel.app/collections
   https://openshelf-apps.vercel.app/alternatives/notion
   https://openshelf-apps.vercel.app/collection/local-ai
   https://openshelf-apps.vercel.app/collection/privacy
   https://openshelf-apps.vercel.app/category/security
   https://openshelf-apps.vercel.app/app/obs-studio
   https://openshelf-apps.vercel.app/app/localsend
   https://openshelf-apps.vercel.app/app/keepassxc
   https://openshelf-apps.vercel.app/app/rustdesk

STEP 4 - Bing Webmaster Tools (also feeds DuckDuckGo, Yahoo and ChatGPT search)
1. Open https://www.bing.com/webmasters. If it asks me to sign in, stop and ask which account to use.
2. Choose "Import your sites from Google Search Console", allow access, select https://openshelf-apps.vercel.app/ and import. This brings the sitemap along.
3. If import isn't offered, add the site manually with the URL above, choose the "HTML Meta Tag" method, and tell me the content value it shows; it goes into Vercel as BING_SITE_VERIFICATION, then redeploy exactly as in Step 2.

STEP 5 - Vercel Web Analytics (free visitor stats)
1. In the Vercel project "openshelf-apps", open the Analytics tab and click Enable for Web Analytics.
2. If it mentions any price or a paid plan, stop and ask me first. The free Hobby tier is what I want.
3. No code change is needed; the site already includes the analytics script.

STEP 6 - Launch posts (these bring the first visitors and the links Google uses to rank sites)
Show me each draft below before posting anything, post only the ones I approve, and only from my own logged-in accounts. Don't post in places whose rules forbid self-promotion; check each subreddit's rules first and tell me what they say.

a) Hacker News (https://news.ycombinator.com/submit)
   Title: Show HN: OpenShelf – an app store for open-source apps, with trust scores
   URL: https://openshelf-apps.vercel.app
   First comment: I built OpenShelf because open-source apps are scattered across GitHub and it's hard to know which downloads are safe. A crawler finds desktop apps through Homebrew, Scoop and GitHub topics (1,500 so far), and each gets a 0-100 trust score from public evidence: maintenance, community, OpenSSF Scorecard checks, checksums and signatures on releases, and listing in curated catalogs. Downloads always link to the project's own GitHub release. It's a score, not an audit, and the page says so. Feedback on the scoring is very welcome.

b) Reddit r/opensource and r/software (check each subreddit's self-promotion rules first)
   Title: I made a free "app store" for 1,500 open-source Windows/Mac/Linux apps that shows how trustworthy each download is
   Body: Short version of the Hacker News comment above, plus the link.

c) Product Hunt: only tell me it's an option; posting there needs scheduling and images, and I'll decide later.

STEP 7 - Optional: own domain (costs about $10-20/year)
Don't buy anything. Just tell me: a custom domain (for example openshelf.app) can be bought and connected in Vercel under Settings > Domains, and that afterwards the site's address needs updating in the code. I'll decide.

When you finish, give me a short checklist of what's done, what's waiting (for example Google still processing the sitemap), and anything you need from me.
```

## What happens after

- Google usually shows the first pages within a few days to two weeks. Search Console > Pages shows progress.
- Bing and IndexNow were already notified of all 1,583 pages. The daily update workflow notifies them again whenever the catalog changes.
- If you buy a domain later, change `SITE` in `hosting/api/render.js` and the sitemap line in `hosting/robots.txt`, then redeploy.
