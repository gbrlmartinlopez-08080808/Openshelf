# Prompt for the Claude browser agent

Copy everything below the line into Claude in Chrome.

---

Help me point my new domain openshelf.live at my website and get it indexed by Google and Bing. Work in my Chrome browser, in order. Stop and ask me before buying anything, entering payment details, setting up 2FA, or deleting anything not listed here.

**1. DNS at name.com**
1. Open https://www.name.com/account/domain and open openshelf.live, then "Manage DNS Records".
2. Delete any existing A, AAAA or CNAME records for the root (`@` or blank) and for `www` (name.com's default parking records). Leave everything else alone.
3. Add exactly these records (TTL 300):
   - Type A, Host blank/@, Answer `216.198.79.1`
   - Type A, Host blank/@, Answer `64.29.17.1`
   - Type CNAME, Host `www`, Answer `6ce7e1b2ec0e9549.vercel-dns-017.com`
4. Keep this tab open; you'll add one more record in step 2.

**2. Google Search Console**
1. Open https://search.google.com/search-console, Add property, choose **Domain** (not URL prefix), enter `openshelf.live`.
2. Copy the TXT value Google shows (starts with `google-site-verification=`). In the name.com tab, add a record: Type TXT, Host blank/@, Answer = that value. Save.
3. Back in Search Console click Verify. If it fails, wait 5 minutes and retry (up to 3 times), then tell me.
4. In the new openshelf.live property: Sitemaps, submit `https://openshelf.live/sitemap.xml`.
5. URL Inspection: inspect each of these and click "Request indexing" (stop if Google says you hit the quota):
   https://openshelf.live/
   https://openshelf.live/alternatives/photoshop
   https://openshelf.live/collections
   https://openshelf.live/updates
   https://openshelf.live/app/gimp
   https://openshelf.live/app/obs-studio
6. The old unverified property `https://openshelf-apps.vercel.app/` is no longer needed (that address now redirects to openshelf.live). Leave it; don't verify it.

**3. Bing Webmaster Tools**
1. Open https://www.bing.com/webmasters, Add site, choose "Import from Google Search Console", allow access, select openshelf.live, Import.
2. If import isn't offered, add `https://openshelf.live/` manually and verify via DNS: add the CNAME Bing gives you in name.com, then submit the sitemap `https://openshelf.live/sitemap.xml`.

**4. Report back** with: the DNS records now on openshelf.live, whether Google and Bing verified, the sitemap status, and which URLs got "Indexing requested".
