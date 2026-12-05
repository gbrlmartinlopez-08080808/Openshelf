#!/usr/bin/env python3
"""Tell Bing, Yandex and other IndexNow engines about every page in the live sitemap."""
import re, sys
import requests

SITE = "https://openshelf-apps.vercel.app"
KEY = "d952b9ba8d3d293c2d3ecc25c0cf604d"     # public by design; served at /<KEY>.txt
urls = re.findall(r"<loc>(.*?)</loc>", requests.get(SITE + "/sitemap.xml", timeout=60).text)
body = {"host": SITE.split("//")[1], "key": KEY, "keyLocation": f"{SITE}/{KEY}.txt", "urlList": urls[:10000]}
r = requests.post("https://api.indexnow.org/indexnow", json=body, timeout=60)
print(f"IndexNow: {len(urls)} URLs, HTTP {r.status_code}")
sys.exit(0 if r.status_code in (200, 202) else 1)
