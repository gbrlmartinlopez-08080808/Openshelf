/* OpenShelf front end. Plain JS, no build step.
 * Data (DATA base URL): catalog.json, mosaic.json, icons.json, thumbs/N.json, apps/N.json.
 * Reviews: the claude.ai artifact database when the page runs there, otherwise Supabase RPCs
 * (window.OPENSHELF.supabase = {url, key}). */
(() => {
"use strict";

const CFG = window.OPENSHELF || {};
const DATA = CFG.data || "data/";
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const store = {
  get(k, d) { try { const v = localStorage.getItem("os:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem("os:" + k, JSON.stringify(v)); } catch {} },
};

const S = {
  apps: [], byId: new Map(), meta: null, icons: {}, thumbs: {}, thumbReq: {}, shards: {},
  os: store.get("os", detectOS()), q: "",
  browse: { cats: new Set(), levels: new Set(), install: "any", sort: "popular", page: 1, col: null, alt: null },
  alts: new Map(), reviews: new Map(), rv: null, compare: [],
};

function detectOS() {
  const p = (navigator.userAgentData?.platform || navigator.platform || navigator.userAgent || "").toLowerCase();
  if (p.includes("mac")) return "mac";
  if (p.includes("win")) return "windows";
  if (p.includes("linux") && !/android/i.test(navigator.userAgent)) return "linux";
  return "all";
}

const LEVELS = {
  high: { label: "High trust", short: "High", advice: "Strong evidence across the board. Download it from the official release as you normally would." },
  good: { label: "Good", short: "Good", advice: "A solid project with a few gaps. Download from the official release and keep it updated." },
  caution: { label: "Use caution", short: "Caution", advice: "Some warning signs. Read the notes, check the reviews, and verify the file before you run it." },
  low: { label: "Low trust", short: "Low", advice: "Little evidence that this is safe or maintained. Only install it if you know the project, ideally in a sandbox or virtual machine." },
};
const PARTS = [
  ["community", "Community", 25, "Stars, downloads and how many people contribute."],
  ["maintenance", "Maintenance", 25, "How recently the code and releases were updated."],
  ["security", "Security practices", 20, "OpenSSF Scorecard: code review, pinned dependencies, known vulnerabilities and more."],
  ["integrity", "Release integrity", 15, "Official GitHub release files, checksums, signatures, macOS notarization."],
  ["transparency", "Transparency", 15, "License, project age, and listing in curated catalogs like Homebrew and Scoop."],
];
const CAT = {
  ai: ["M12 3v3m0 12v3M3 12h3m12 0h3M6 6l2 2m8 8 2 2M6 18l2-2m8-8 2-2M9 9h6v6H9z", "#8b5cf6"],
  dev: ["m8 8-4 4 4 4m8-8 4 4-4 4M14 5l-4 14", "#0ea5e9"],
  security: ["M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6zM9 12l2 2 4-4", "#10b981"],
  media: ["M5 5h14v14H5zM10 9v6l5-3z", "#ef4444"],
  graphics: ["M4 20l4-1 11-11-3-3L5 16zM14 6l3 3", "#f97316"],
  productivity: ["M6 4h9l3 3v13H6zM9 10h6M9 14h6M9 18h4", "#eab308"],
  internet: ["M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18", "#3b82f6"],
  chat: ["M4 5h16v11H9l-5 4z", "#ec4899"],
  games: ["M6 9h12a3 3 0 0 1 3 3v2a3 3 0 0 1-5 2l-1-1H9l-1 1a3 3 0 0 1-5-2v-2a3 3 0 0 1 3-3zM8 11v4M6 13h4", "#14b8a6"],
  system: ["M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8zM12 2v3m0 14v3M2 12h3m14 0h3M5 5l2 2m10 10 2 2M5 19l2-2m10-10 2-2", "#64748b"],
};
const svg = (d, s = 18, color = "currentColor", sw = 1.8) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="${color}" stroke-width="${sw}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const catGlyph = (id, size = 38) => { const [d, c] = CAT[id] || CAT.system; return `<span class="glyph" style="width:${size}px;height:${size}px;background:${c}1f;color:${c}">${svg(d, size * 0.5, c)}</span>`; };
const DL = svg("M12 4v11m0 0-4-4m4 4 4-4M5 19h14", 17);
const SEARCH = "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-3.5-3.5";
const MARK = (s = 28) => `<svg width="${s}" height="${s}" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="9" fill="#161615"/><path d="M8 22.5h16M9 9.5h4.2v13H9zM14.6 12h3.8v10.5h-3.8zM19.8 10.4l3.4-.9 2.6 12.1-3.4.9z" fill="none" stroke="#fff" stroke-width="1.7" stroke-linejoin="round"/></svg>`;

const COLLECTIONS = [
  { id: "alternatives", title: "Free alternatives to paid apps", desc: "Open-source replacements for Notion, Photoshop, 1Password and more.", test: (a) => a._alt.length > 0 },
  { id: "local-ai", title: "AI that runs on your computer", desc: "Chat, transcribe and generate without sending data to the cloud.", test: (a) => a.cat === "ai" && /local|offline|on-device|private|ollama|llama|whisper|gguf/.test(a._s) },
  { id: "privacy", title: "Privacy first", desc: "Password managers, VPNs, encryption and blockers rated High or Good.", test: (a) => a.cat === "security" && (a.level === "high" || a.level === "good") },
  { id: "menubar", title: "Little helpers for the Mac menu bar", desc: "Small, focused utilities that live at the top of your screen.", test: (a) => a.platforms.includes("mac") && /menu ?bar|status ?bar|menubar/.test(a._s) },
  { id: "windows-power", title: "Windows power tools", desc: "Tweak, automate and speed up Windows.", test: (a) => a.platforms.includes("windows") && a.cat === "system" && /windows|win11|win10|taskbar|explorer|powertoys/.test(a._s) },
  { id: "creators", title: "For creators", desc: "Video, audio, photo and design tools trusted by large communities.", test: (a) => (a.cat === "media" || a.cat === "graphics") && a.trust >= 60 },
  { id: "notes", title: "Notes and second brains", desc: "Markdown editors, wikis and knowledge bases you own.", test: (a) => /\bnote|markdown|knowledge|wiki|journal|zettel|outliner/.test(a._s) },
  { id: "developers", title: "Developer essentials", desc: "Editors, terminals, API clients and database tools.", test: (a) => a.cat === "dev" && a.trust >= 60 },
  { id: "downloads", title: "Download and share files", desc: "Download managers, torrent clients and local file transfer.", test: (a) => /download manager|torrent|file transfer|airdrop|share files|downloader|file sharing/.test(a._s) },
  { id: "rust", title: "Built with Rust", desc: "Fast, memory-safe desktop apps written in Rust.", test: (a) => a.lang === "Rust" },
  { id: "games", title: "Play and emulate", desc: "Games, launchers and emulators for retro consoles.", test: (a) => a.cat === "games" },
  { id: "new", title: "New this year", desc: "Projects created in the last twelve months.", test: (a) => a.created && days(a.created) < 365, sort: "created" },
  { id: "trending", title: "Trending this week", desc: "Apps gaining GitHub stars fastest right now.", test: (a) => (a.trend || 0) > 0, sort: "trend" },
  { id: "added", title: "New on OpenShelf", desc: "Apps the daily crawler found most recently.", test: (a) => !!a.added, sort: "added" },
];

/* ---------- formatting ---------- */
const nf = new Intl.NumberFormat("en");
const CMDLABEL = { brew: "Mac · Homebrew", scoop: "Windows · Scoop", flathub: "Linux · Flathub" };
const days = (iso) => (Date.now() - new Date(iso).getTime()) / 864e5;
function compact(n) {
  if (n == null) return "–";
  if (n >= 1e9) return (n / 1e9).toFixed(1).replace(/\.0$/, "") + "B";
  if (n >= 1e6) return (n / 1e6).toFixed(n >= 1e7 ? 0 : 1).replace(/\.0$/, "") + "M";
  if (n >= 1e3) return (n / 1e3).toFixed(n >= 1e4 ? 0 : 1).replace(/\.0$/, "") + "k";
  return String(n);
}
function bytes(n) {
  if (!n) return "";
  const u = ["B", "KB", "MB", "GB"]; let i = 0;
  while (n >= 1024 && i < 3) { n /= 1024; i++; }
  return n.toFixed(n >= 100 || i === 0 ? 0 : 1) + " " + u[i];
}
function ago(iso) {
  if (!iso) return "unknown";
  const d = days(iso);
  if (d < 1) return "today";
  if (d < 2) return "yesterday";
  if (d < 31) return Math.round(d) + " days ago";
  if (d < 365) return Math.round(d / 30.4) + " months ago";
  const y = d / 365; return (y < 1.5 ? "1 year" : Math.round(y) + " years") + " ago";
}
const year = (iso) => (iso ? iso.slice(0, 4) : "–");
function hue(s) { let h = 0; for (const c of s) h = (h * 31 + c.charCodeAt(0)) % 360; return h; }
const OSNAME = { windows: "Windows", mac: "macOS", linux: "Linux" };
const OSSHORT = { windows: "Win", mac: "Mac", linux: "Linux" };
const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/* ---------- data ---------- */
async function getJSON(path) {
  const r = await fetch(DATA + path);
  if (!r.ok) throw new Error(path + " " + r.status);
  return r.json();
}
async function boot() {
  try {
    const cat = await getJSON("catalog.json");
    S.meta = cat.meta; S.apps = cat.apps;
    for (const a of S.apps) {
      a._s = (a.name + " " + a.repo + " " + a.desc + " " + (a.topics || []).join(" ")).toLowerCase();
      a._alt = altNames(a);
      for (const n of a._alt) { const k = slug(n); if (!k) continue; if (!S.alts.has(k)) S.alts.set(k, { name: n, apps: [] }); S.alts.get(k).apps.push(a); }
      S.byId.set(a.id, a);
    }
    $("#foot-updated").textContent = `${nf.format(S.apps.length)} open-source apps found on GitHub. Catalog updated ${ago(S.meta.generated)}.`;
  } catch (e) {
    $("#view").innerHTML = `<div class="wrap loading">The catalog could not be loaded (${esc(e.message)}). Reload the page to try again.</div>`;
    return;
  }
  setOS(S.os, false);
  S.compare = store.get("cmp", []).filter((id) => S.byId.has(id)).slice(0, 3);
  const q0 = new URLSearchParams(location.search).get("q");    // /browse?q=... from search engines
  if (q0) S.q = q0.slice(0, 80);
  loadUpdates().then(() => { fillWhatsNew(); sinceLastVisit(); if (currentKey() === "updates") viewUpdates(); });
  savedUI();
  route(); renderTray();
  getJSON("mosaic.json").then((m) => { Object.assign(S.icons, m); paintIcons(); }).catch(() => {});

  initReviews();
}

/* "alternative to Notion" in descriptions, topics like "notion-alternative" */
const ALT_FIX = { "1password": "1Password", macos: "macOS", ios: "iOS", chatgpt: "ChatGPT", vscode: "VS Code", "vs code": "VS Code", onedrive: "OneDrive", airdrop: "AirDrop", youtube: "YouTube", obs: "OBS", imovie: "iMovie", itunes: "iTunes", teamviewer: "TeamViewer", anydesk: "AnyDesk", lastpass: "LastPass", "google drive": "Google Drive", "google keep": "Google Keep", "ms paint": "MS Paint", winrar: "WinRAR", powertoys: "PowerToys" };
function altNames(a) {
  const out = new Map();
  for (const n of a.alt || []) out.set(n.toLowerCase(), n);     // curated by the crawler
  const add = (n) => {
    n = n.trim().replace(/^(the|an?)\s+/i, "").replace(/[\s.,]+$/, "");
    if (!n || n.length < 2 || n.length > 22 || /^(open|free|self|modern|simple|cross|local|privacy|lightweight|desktop|native|better|fast|minimal|beautiful|another|great|your|any|most|all|other)/i.test(n)) return;
    const k = n.toLowerCase();
    if (/(alternative|apps?|software|tools?|clients?|services?|platforms?|solutions?|products?|ones?)$/.test(k) && !ALT_FIX[k]) return;
    out.set(k, ALT_FIX[k] || (n === n.toLowerCase() ? n.replace(/(^|[\s-])\w/g, (c) => c.toUpperCase()) : n));
  };
  for (const t of a.topics || []) { const m = t.match(/^(.+?)-alternatives?$/); if (m) add(m[1].replace(/-/g, " ")); }
  const re = /alternative (?:to|for) ([A-Z0-9][\w.+&'-]*(?: [A-Z0-9][\w.+&'-]*){0,2})/g;
  let m; while ((m = re.exec(a.desc || ""))) add(m[1]);
  const re2 = /\b([A-Z][\w.+]{1,18}) alternative\b/g;
  while ((m = re2.exec(a.desc || ""))) add(m[1]);
  return [...out.values()].slice(0, 6);
}

function ensureThumbs(b) {
  if (S.thumbReq[b]) return S.thumbReq[b];
  S.thumbReq[b] = getJSON(`thumbs/${b}.json`).then((t) => { Object.assign(S.thumbs, t); Object.assign(S.icons, t); paintThumbs(); paintIcons(); }).catch(() => {});
  return S.thumbReq[b];
}
function shard(n) {
  if (!S.shards[n]) S.shards[n] = getJSON(`apps/${n}.json`).catch((e) => { delete S.shards[n]; throw e; });
  return S.shards[n];
}
async function detail(a) { try { return (await shard(a.shard))[a.id] || null; } catch { return null; } }

/* updates.json: one entry per crawler run with new apps, new versions and new kinds of apps.
 * Before the first run that writes it, the same picture is built from the catalog itself. */
function loadUpdates() {
  if (!S.updReq) S.updReq = getJSON("updates.json").then((u) => (S.updates = u)).catch(() => (S.updates = { runs: [] }));
  return S.updReq;
}
function recentChanges(sinceISO, maxDays = 14) {
  const since = sinceISO || new Date(Date.now() - maxDays * 864e5).toISOString().slice(0, 10);
  const runs = (S.updates?.runs || []).filter((r) => r.date >= since.slice(0, 10));
  const added = new Map(), updated = new Map(), kinds = new Map();
  for (const r of runs) {
    for (const id of r.added || []) { const a = S.byId.get(id); if (a && !added.has(id)) added.set(id, { a, date: r.date }); }
    for (const u of r.updated || []) { const a = S.byId.get(u.id); if (a && !updated.has(u.id)) updated.set(u.id, { a, ...u, seen: r.date }); }
    for (const k of r.kinds || []) kinds.set(k.topic, (kinds.get(k.topic) || 0) + k.count);
  }
  // releases the crawler saw by date (covers apps whose previous version predates the first run)
  for (const a of S.apps) {
    if (!S.updates?.runs?.length && a.added && a.added >= since.slice(0, 10) && !added.has(a.id)) added.set(a.id, { a, date: a.added });
    if (a.released && a.version && a.released.slice(0, 10) >= since.slice(0, 10) && !updated.has(a.id) && !added.has(a.id))
      updated.set(a.id, { a, id: a.id, to: a.version, date: a.released, seen: a.released.slice(0, 10) });
  }
  const up = [...updated.values()].filter((u) => u.a.level !== "low")
    .sort((x, y) => (y.seen || "").localeCompare(x.seen || "") || y.a.stars - x.a.stars);
  return { added: [...added.values()].sort((x, y) => y.date.localeCompare(x.date) || y.a.stars - x.a.stars), updated: up,
    kinds: [...kinds.entries()].sort((x, y) => y[1] - x[1]), runs };
}

/* Saved apps live in this browser (localStorage), no account needed. For each one we remember
 * the version you last saw, so new versions show up with what changed. */
const Saved = {
  all() { return store.get("saved", {}); },
  has(id) { return !!this.all()[id]; },
  ids() { return Object.keys(this.all()).filter((id) => S.byId.has(id)); },
  toggle(id) {
    const s = this.all(), a = S.byId.get(id);
    if (s[id]) delete s[id]; else s[id] = { at: new Date().toISOString(), seen: a?.version || null };
    store.set("saved", s); savedUI(); return !!s[id];
  },
  add(id) { const s = this.all(), a = S.byId.get(id); if (a && !s[id]) { s[id] = { at: new Date().toISOString(), seen: a.version || null }; store.set("saved", s); } },
  seen(id) {
    const s = this.all(), a = S.byId.get(id);
    if (s[id] && a && s[id].seen !== (a.version || null)) { s[id].prev = s[id].seen; s[id].seen = a.version || null; s[id].seenAt = new Date().toISOString(); store.set("saved", s); savedUI(); }
  },
  isFresh(id) { const x = this.all()[id], a = S.byId.get(id); return !!(x && a && a.version && a.version !== x.seen); },
  fresh() { return this.ids().filter((id) => this.isFresh(id)); },
};
const HEART = (on, s = 16) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="${on ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" aria-hidden="true"><path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/></svg>`;
function saveBtn(a, big = false) {
  const on = Saved.has(a.id);
  return big ? `<button class="btn btn-line save-big" data-save="${a.id}" aria-pressed="${on}">${HEART(on)}<span>${on ? "Saved" : "Save"}</span></button>`
    : `<button class="save" data-save="${a.id}" aria-pressed="${on}" aria-label="${on ? "Remove " + esc(a.name) + " from saved" : "Save " + esc(a.name)}" title="${on ? "Saved: you'll see its new versions" : "Save to follow new versions"}">${HEART(on, 15)}</button>`;
}
function savedUI() {
  const n = Saved.ids().length, f = Saved.fresh().length;
  const b = $("#saved-n");
  if (b) { b.textContent = f || n || ""; b.hidden = !n; b.classList.toggle("hot", f > 0); b.title = f ? `${f} saved app${f > 1 ? "s have" : " has"} a new version` : `${n} saved`; }
  $$("[data-save]").forEach((el) => {
    const on = Saved.has(el.dataset.save);
    el.setAttribute("aria-pressed", String(on));
    if (el.classList.contains("save-big")) el.innerHTML = `${HEART(on)}<span>${on ? "Saved" : "Save"}</span>`; else el.innerHTML = HEART(on, 15);
  });
}

/* ---------- images ---------- */
const appColor = (a) => a.color || `hsl(${hue(a.repo)} 50% 48%)`;
function iconHTML(a, cls = "ico") {
  const src = a.icon && S.icons[a.icon];
  if (src) return `<span class="${cls}"><img alt="" src="${src}"></span>`;
  if (a.icon) ensureThumbs(a.shard % 16);
  const h = hue(a.repo);
  const bg = a.color ? `linear-gradient(140deg, ${a.color}, hsl(${(h + 40) % 360} 60% 42%))` : `linear-gradient(140deg, hsl(${h} 62% 58%), hsl(${(h + 40) % 360} 58% 40%))`;
  return `<span class="${cls} letter" ${a.icon ? `data-icon="${esc(a.icon)}"` : ""} style="background:${bg}">${esc(a.name.replace(/^[^A-Za-z0-9]+/, "").slice(0, 1).toUpperCase() || "?")}</span>`;
}
function paintIcons() {
  $$("[data-icon]").forEach((el) => {
    const src = S.icons[el.dataset.icon];
    if (src) { el.innerHTML = `<img alt="" src="${src}">`; el.style.background = ""; el.removeAttribute("data-icon"); }
  });
}
function paintThumbs() {
  $$("[data-thumb]").forEach((el) => { const src = S.thumbs[el.dataset.thumb]; if (src) el.outerHTML = `<img class="shot" alt="" loading="lazy" src="${src}">`; });
}
/* soft gradient blobs, tinted by the app's icon colour */
function blobs(a, big = false) {
  const h = a ? hue(a.repo) : 320;
  const base = a ? appColor(a) : "#e88ac0";
  const k = big ? 1.5 : 1;
  return `<span class="blob" style="width:${260 * k}px;height:${200 * k}px;left:-6%;top:-40%;background:${base}"></span>
    <span class="blob" style="width:${240 * k}px;height:${200 * k}px;left:32%;top:-10%;background:hsl(${(h + 50) % 360} 85% 70%)"></span>
    <span class="blob" style="width:${260 * k}px;height:${220 * k}px;right:-8%;top:-30%;background:hsl(${(h + 300) % 360} 80% 72%)"></span>
    <span class="blob" style="width:${180 * k}px;height:${140 * k}px;left:58%;bottom:-50%;background:hsl(${(h + 30) % 360} 95% 75%)"></span>
    <span class="grain"></span>`;
}

/* ---------- platform ---------- */
function setOS(os, rerender = true) {
  S.os = os; store.set("os", os);
  $$(".os button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.os === os)));
  if (rerender) route(true);
}
const fitsOS = (a, os = S.os) => os === "all" || a.platforms.includes(os);

/* ---------- cards ---------- */
function trustPill(a, long = false) {
  return `<span class="tp ${a.level}" title="Trust score ${a.trust} of 100: ${LEVELS[a.level].label}"><b>${a.trust}</b>${long ? LEVELS[a.level].label : LEVELS[a.level].short}</span>`;
}
function starsHTML(g) { return g ? `<span class="stars-i">★</span> <span class="num">${g.avg.toFixed(1)}</span> <span class="muted">(${g.n})</span>` : ""; }
const isNew = (a) => !!a.added && days(a.added + "T00:00:00Z") <= 7;
function cardHTML(a) {
  if (a.thumb && !S.thumbs[a.thumb]) ensureThumbs(a.shard % 16);
  const shot = a.thumb && S.thumbs[a.thumb] ? `<img class="shot" alt="" loading="lazy" src="${S.thumbs[a.thumb]}">`
    : a.thumb ? `<span data-thumb="${esc(a.thumb)}" class="ph">${iconHTML(a)}</span>`
    : `<span class="ph" style="background:radial-gradient(circle at 30% 20%, ${appColor(a)}33, transparent 60%), radial-gradient(circle at 80% 90%, hsl(${(hue(a.repo) + 60) % 360} 80% 70% / .25), transparent 60%)">${iconHTML(a)}</span>`;
  const plats = (isNew(a) ? `<span class="plat-tag new-tag">New</span>` : "") + a.platforms.map((p) => `<span class="plat-tag">${OSSHORT[p]}</span>`).join("");
  return `<div class="card" data-card="${a.id}">
    <div class="thumb">${shot}<div class="plat">${plats}</div></div>
    <div class="card-body">
      <div class="card-title">${iconHTML(a)}<div><h3><a href="#app-${a.id}" style="text-decoration:none">${esc(a.name)}</a></h3><div class="by">${esc(a.owner)}</div></div></div>
      <p class="desc">${esc(a.desc)}</p>
      <div class="card-foot">${trustPill(a)}<span data-rating="${a.id}">${starsHTML(S.reviews.get(a.id))}</span><span class="sp"><span title="GitHub stars">☆ ${compact(a.stars)}</span>${saveBtn(a)}<button class="get" data-get="${a.id}" aria-label="Get ${esc(a.name)}">Get</button></span></div>
    </div></div>`;
}
const gridHTML = (list) => `<div class="grid">${list.map(cardHTML).join("")}</div>`;
const rowHTML = (a, i) => `<a class="row" href="#app-${a.id}">${i != null ? `<span class="rank">${i + 1}</span>` : ""}${iconHTML(a)}<div><strong>${esc(a.name)}</strong><span class="d">${esc(a.desc)}</span></div>${trustPill(a)}</a>`;

/* ---------- search ----------
 * Understands "alternatives to Photoshop", "apps like Notion", "free pdf editor for mac",
 * expands synonyms, tolerates typos, and never comes back empty. */
const STOP = new Set(("a an the and or of in on with my me i want need looking find show get best good great top nice simple easy free freeware "
  + "open source opensource open-source foss oss app apps application applications software program programs tool tools utility "
  + "desktop download downloads install for to that is like similar alternative alternatives replacement replacements instead "
  + "windows win win10 win11 mac macos osx os linux ubuntu pc computer laptop version").split(" "));
const OS_WORDS = { windows: "windows", win: "windows", win10: "windows", win11: "windows", pc: "windows", mac: "mac", macos: "mac", osx: "mac", linux: "linux", ubuntu: "linux" };
const SYN = {
  photo: ["image", "picture", "raw", "photography"], image: ["photo", "picture", "graphics", "raster"], picture: ["image", "photo"], pic: ["image", "photo"],
  edit: ["editor", "editing"], editor: ["edit", "editing"], editing: ["editor", "edit"], viewer: ["view", "reader", "preview"], reader: ["viewer", "read"],
  video: ["movie", "film", "mp4"], movie: ["video", "film"], film: ["video", "movie"], music: ["audio", "song", "mp3", "player"], song: ["music"],
  audio: ["sound", "music", "voice"], sound: ["audio"], player: ["play", "media"], podcast: ["podcasts"], stream: ["streaming", "live"],
  note: ["notes", "notebook", "markdown", "notetaking"], notes: ["note", "notebook", "markdown"], notebook: ["notes", "note"], wiki: ["knowledge", "notes"],
  password: ["passwords", "vault", "keepass", "credential"], vault: ["password"], pdf: ["document", "acrobat"], document: ["pdf", "office", "docs"], doc: ["document"],
  ebook: ["epub", "book", "reader", "kindle"], book: ["ebook", "epub"], epub: ["ebook"], chat: ["messenger", "messaging", "im"], messenger: ["chat", "messaging"],
  torrent: ["bittorrent", "p2p"], vpn: ["wireguard", "openvpn"], screenshot: ["capture", "screen", "snip"], capture: ["screenshot", "record"],
  record: ["recorder", "recording"], recorder: ["record", "recording", "capture"], browser: ["web"], email: ["mail", "inbox"], mail: ["email"],
  zip: ["archive", "compression", "7z", "rar", "unzip"], rar: ["archive", "zip"], archive: ["zip", "compression"], compress: ["compression", "archive"],
  draw: ["drawing", "paint", "sketch", "illustration"], drawing: ["draw", "paint"], paint: ["painting", "draw", "drawing"], sketch: ["draw", "drawing"],
  todo: ["task", "tasks", "checklist"], task: ["todo", "tasks"], tasks: ["todo", "task"], calendar: ["schedule", "agenda"],
  cad: ["3d", "drafting", "modeling"], "3d": ["modeling", "cad", "blender"], model: ["modeling", "3d"], animation: ["animate", "2d"],
  game: ["games", "gaming"], games: ["game", "gaming"], emulator: ["emulation", "retro"], ai: ["llm", "chatgpt", "gpt", "ollama"], llm: ["ai", "gpt", "ollama"],
  chatgpt: ["ai", "llm", "gpt"], code: ["coding", "ide", "programming", "developer"], ide: ["code", "editor"], terminal: ["console", "shell"],
  clipboard: ["paste", "copy"], launcher: ["spotlight", "runner"], window: ["windows", "tiling"], tiling: ["window"], backup: ["sync", "restore"],
  sync: ["synchronization", "backup", "cloud"], cloud: ["sync", "storage"], download: ["downloader"], downloader: ["download"], youtube: ["video", "downloader"],
  remote: ["remote-desktop", "vnc", "rdp"], database: ["sql", "db"], sql: ["database"], api: ["http", "rest"], diagram: ["diagrams", "flowchart", "uml"],
  mindmap: ["mind-map", "mind"], budget: ["finance", "money"], finance: ["money", "budget", "accounting"], money: ["finance"], translate: ["translation", "translator"],
  ocr: ["text-recognition"], keyboard: ["hotkey", "shortcut"], monitor: ["monitoring", "system"], cleaner: ["clean", "cleanup"], encrypt: ["encryption", "crypto"],
  office: ["word", "spreadsheet", "documents"], spreadsheet: ["excel", "calc"], presentation: ["slides", "powerpoint"], slides: ["presentation"],
};
const ALT_ALIAS = { office: "Microsoft Office", "ms office": "Microsoft Office", word: "Microsoft Word", "ms word": "Microsoft Word", outlook: "Microsoft Outlook",
  "vs code": "Visual Studio Code", vscode: "Visual Studio Code", chrome: "Google Chrome", acrobat: "Adobe Acrobat", "acrobat reader": "Adobe Acrobat", "adobe reader": "Adobe Acrobat",
  premiere: "Premiere Pro", "final cut": "Final Cut Pro", fcp: "Final Cut Pro", ae: "After Effects", lr: "Lightroom", idm: "Internet Download Manager",
  ps: "Photoshop", "ms paint": "Paint", mspaint: "Paint", "paint.net": "Photoshop", keep: "Google Keep", drive: "Google Drive", onedrive: "Google Drive",
  ableton: "Ableton Live", fl: "FL Studio", "fl studio": "FL Studio", logic: "Logic Pro", c4d: "Cinema 4D", "1pass": "1Password", vmware: "VMware Workstation",
  parallels: "Parallels Desktop", teams: "Slack", "microsoft teams": "Slack", skype: "Zoom", "google meet": "Zoom", itunes: "iTunes", "apple music": "iTunes",
  winzip: "WinRAR", "7zip": "WinRAR", powerpoint: "PowerPoint", excel: "Excel", docker: "Docker Desktop", copilot: "GitHub Copilot", claude: "ChatGPT", gemini: "ChatGPT" };
const squash = (t) => t.toLowerCase().replace(/^(adobe|microsoft|ms|apple|google|autodesk)\s+/, "").replace(/[^a-z0-9]/g, "");
const stem = (t) => (t.length > 4 && t.endsWith("ies") ? t.slice(0, -3) + "y" : t.length > 3 && /[^s]s$/.test(t) ? t.slice(0, -1) : t);
function lev1(a, b) {         // edit distance <= 1 (one typo)
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0, j = 0, e = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) { i++; j++; continue; }
    if (++e > 1) return false;
    if (a.length > b.length) i++; else if (b.length > a.length) j++; else { i++; j++; }
  }
  return e + (a.length - i) + (b.length - j) <= 1;
}
function findAlt(name) {
  if (!name) return null;
  const raw = name.toLowerCase().trim().replace(/\s+(app|software|alternatives?|apps?)$/, "");
  const target = squash(ALT_ALIAS[raw] || raw);
  if (target.length < 2) return null;
  let best = null;
  for (const [k, v] of S.alts) {
    const n = squash(v.name);
    const sc = n === target ? 3 : target.length >= 4 && (n.startsWith(target) || target.startsWith(n)) && n.length >= 4 ? 2 : target.length >= 5 && lev1(n, target) ? 1 : 0;
    if (sc && (!best || sc > best[0] || (sc === best[0] && v.apps.length > best[2].apps.length))) best = [sc, k, v];
  }
  return best ? { key: best[1], ...best[2] } : null;
}
function parseQuery(q) {
  let s = q.toLowerCase().replace(/[“”"'’?!]/g, "").replace(/\s+/g, " ").trim();
  let os = null;
  s = s.replace(/\b(?:for|on)\s+(windows|win10|win11|pc|mac|macos|osx|linux|ubuntu)\b/g, (_, o) => { os = OS_WORDS[o]; return " "; }).trim();
  const lead = "(?:(?:free|open[- ]?source|foss|best|good|top|an?|some)\\s+)*";
  const m = s.match(new RegExp(`^${lead}(?:alternatives?|alternative apps?|replacements?|substitutes?|apps?|software|programs?|tools?|something|anything|options?)?\\s*(?:to|for|of|like|instead of|similar to|other than|vs\\.?|versus|replacing)\\s+(.+)$`))
    || s.match(/^(?:like|instead of|similar to|replace|replacing|replacement for|alternative to|alternatives to)\s+(.+)$/)
    || s.match(new RegExp(`^${lead}(.+?)\\s+(?:alternatives?|replacements?|substitutes?|clones?|equivalents?|killer|like apps?|competitors?)$`));
  let target = m ? m[1].replace(/\b(app|apps|software|program)\b/g, "").trim() : null;
  const words = s.split(/[\s,/+]+/).filter(Boolean);
  const terms = [...new Set(words.filter((w) => !STOP.has(w) && w.length > 1 || /^\d/.test(w)))];
  return { raw: q, s, os, target, terms };
}
/* score one app against the meaningful terms; returns [matchedTerms, score] */
function termScore(a, terms) {
  let matched = 0, score = 0;
  const nm = a.name.toLowerCase();
  for (const t0 of terms) {
    const t = stem(t0);
    const vars = [t, ...(SYN[t0] || SYN[t] || [])];
    let best = 0;
    for (const [vi, v] of vars.entries()) {
      const w = vi === 0 ? 1 : 0.55;       // synonyms count a bit less than the word itself
      let sc = 0;
      if (nm === v) sc = 60;
      else if (nm.startsWith(v)) sc = 30;
      else if (nm.includes(v)) sc = 18;
      else if (a._alt.some((x) => x.toLowerCase().includes(v))) sc = 16;
      else if ((a.topics || []).some((x) => x.includes(v))) sc = 11;
      else if (a._s.includes(v)) sc = 6;
      else if (vi === 0 && v.length >= 5 && nm.split(/[\s-]+/).some((x) => lev1(x, v))) sc = 20;   // typo in the app name
      best = Math.max(best, sc * w);
    }
    if (best) { matched++; score += best; }
  }
  return [matched, score];
}
const popularity = (a) => Math.log10((a.stars || 1) + 1) * 3 + a.trust / 25;
function rankAlt(apps) { return [...apps].sort((x, y) => (y.trust * 0.6 + Math.log10(y.stars + 1) * 8) - (x.trust * 0.6 + Math.log10(x.stars + 1) * 8)); }
function smartSearch(q, list) {
  const P = parseQuery(q);
  if (P.os && S.os === "all") list = list.filter((a) => a.platforms.includes(P.os));
  const inList = new Set(list);
  // 1. "alternatives to X" / "like X" / or just a paid app's name
  const app = (n) => n && S.apps.find((a) => squash(a.name) === squash(n));
  let alt = P.target ? findAlt(P.target) : null;
  if (!alt && !P.target && P.terms.length && P.terms.length <= 3 && !app(P.terms.join(" "))) {
    const a2 = findAlt(P.terms.join(" "));
    if (a2 && squash(a2.name) === squash(ALT_ALIAS[P.terms.join(" ")] || P.terms.join(" "))) alt = a2;
  }
  if (alt) {
    const picks = (S.meta.alternatives?.[alt.name]?.picks || []).map((id) => S.byId.get(id)).filter((a) => a && inList.has(a));
    const core = [...picks, ...rankAlt(alt.apps.filter((a) => inList.has(a) && !picks.includes(a)))];
    const words = (S.meta.alternatives?.[alt.name]?.words || []).join(" ").split(/\s+/);
    const extra = words.length ? termResults(words, list.filter((a) => !core.includes(a)), true).slice(0, 24) : [];
    const kind = S.meta.alternatives?.[alt.name]?.kind;
    return { apps: [...core, ...extra], note: { type: "alt", name: alt.name, key: alt.key, kind, core: core.length } };
  }
  const like = app(P.target);
  if (like) return { apps: [like, ...similarApps(like, 40).filter((a) => inList.has(a))], note: { type: "like", name: like.name } };
  // 2. plain words: every word must match first; then the closest partial matches
  const terms = (P.target ? P.target.split(/\s+/).filter((w) => !STOP.has(w)) : P.terms).map(fixTypo);
  const exact = S.apps.find((a) => inList.has(a) && squash(a.name) === squash(P.s));
  if (exact) { const r = termResults(terms, list).filter((a) => a !== exact); return { apps: [exact, ...r], note: null }; }
  if (!terms.length) return { apps: [...list].sort((x, y) => popularity(y) - popularity(x)), note: null };
  const res = termResults(terms, list);
  if (res.length) return { apps: res, note: res.partial ? { type: "partial", q: terms.join(" ") } : null };
  // 3. never empty: popular apps in the closest category
  const cat = S.meta.categories.find((c) => terms.some((t) => c.name.toLowerCase().includes(stem(t)) || c.id === t));
  const fallback = list.filter((a) => !cat || a.cat === cat.id).sort((x, y) => popularity(y) - popularity(x)).slice(0, 48);
  return { apps: fallback, note: { type: "none", q: terms.join(" "), cat: cat?.name } };
}
/* "pasword" -> "password": words one typo away from a word used in app names and topics */
let VOCAB = null;
function fixTypo(t) {
  if (t.length < 5 || SYN[t]) return t;
  if (!VOCAB) {
    VOCAB = new Map();
    for (const a of S.apps) for (const w of (a.name + " " + (a.topics || []).join(" ") + " " + (a.desc || "")).toLowerCase().split(/[^a-z0-9]+/)) if (w.length >= 4) VOCAB.set(w, (VOCAB.get(w) || 0) + 1);
  }
  if ((VOCAB.get(t) || 0) >= 2) return t;
  let best = null;
  for (const [w, n] of VOCAB) if (n >= 3 && lev1(w, t) && (!best || n > best[1])) best = [w, n];
  return best ? best[0] : t;
}
function termResults(terms, list, anyOk = false) {
  const scored = [];
  for (const a of list) { const [m, sc] = termScore(a, terms); if (m) scored.push([m, sc + popularity(a), a]); }
  const full = scored.filter((x) => x[0] === terms.length).sort((x, y) => y[1] - x[1]).map((x) => x[2]);
  if (full.length >= 6 && !anyOk) return full;
  const need = anyOk ? 1 : Math.max(1, terms.length - 1);
  const part = scored.filter((x) => x[0] < terms.length && x[0] >= need).sort((x, y) => y[0] - x[0] || y[1] - x[1]).map((x) => x[2]);
  const out = [...full, ...part.slice(0, anyOk ? 60 : 36)];
  out.partial = !full.length && out.length > 0;
  return out;
}
function searchApps(q, list) { return smartSearch(q, list).apps; }

/* ---------- router ----------
 * Views have keys like "app-obs-studio". On claude.ai they live in the hash;
 * on the hosted site (CFG.paths) they are real paths like /app/obs-studio. */
const PATHS = !!CFG.paths;
const PFX = [["app-", "/app/"], ["cat-", "/category/"], ["col-", "/collection/"], ["alt-", "/alternatives/"], ["compare-", "/compare/"]];
function keyToPath(k) {
  if (!k) return "/";
  for (const [a, b] of PFX) if (k.startsWith(a)) return b + k.slice(a.length);
  return "/" + k;
}
function currentKey() {
  const h = location.hash.slice(1);
  if (!PATHS) return h;
  if (h && h !== "meet") return h;                       // old #links still work
  const p = decodeURIComponent(location.pathname).replace(/\/+$/, "");
  for (const [a, b] of PFX) if (p.startsWith(b)) return a + p.slice(b.length);
  return p.slice(1);
}
function go(k) {
  if (!PATHS) { if (location.hash.slice(1) === k) route(); else location.hash = k; return; }
  const url = keyToPath(k);
  if (location.pathname + location.hash !== url) history.pushState(null, "", url);
  route();
}
function linkify(root) {   // hosted site: turn "#app-x" links into crawlable "/app/x" paths
  if (!PATHS) return;
  root.querySelectorAll('a[href^="#"]').forEach((a) => { const k = a.getAttribute("href").slice(1); if (k && k !== "meet") a.setAttribute("href", keyToPath(k)); });
}
let lastHash = null;
function route(keepScroll) {
  const h = currentKey();
  if (PATHS && location.hash.length > 1 && location.hash !== "#meet") { history.replaceState(null, "", keyToPath(h)); }
  const same = h === lastHash; lastHash = h;
  closeOverlays();
  $$(".nav-links").forEach((a) => a.removeAttribute("aria-current"));
  const nav = (n) => $(`[data-nav="${n}"]`)?.setAttribute("aria-current", "page");
  const b = S.browse;
  if (h.startsWith("app-")) viewApp(h.slice(4));
  else if (h.startsWith("cat-")) { Object.assign(b, { cats: new Set([h.slice(4)]), col: null, alt: null }); if (!same) S.q = ""; nav("browse"); viewBrowse(); }
  else if (h.startsWith("col-")) { Object.assign(b, { cats: new Set(), col: h.slice(4), alt: null }); if (!same) S.q = ""; nav("collections"); viewBrowse(); }
  else if (h.startsWith("alt-")) { Object.assign(b, { cats: new Set(), col: null, alt: h.slice(4) }); if (!same) S.q = ""; nav("collections"); viewBrowse(); }
  else if (h === "browse") { nav("browse"); viewBrowse(); }
  else if (h === "collections") { nav("collections"); viewCollections(); }
  else if (h.startsWith("compare-")) viewCompare(h.slice(8).split("--").filter((id) => S.byId.has(id)));
  else if (h === "trust") { nav("trust"); viewTrust(); }
  else if (h === "about") { nav("about"); viewAbout(); }
  else if (h === "submit") viewSubmit();
  else if (h === "updates") { nav("updates"); viewUpdates(); }
  else if (h === "saved") { nav("saved"); viewSaved(); }
  else if (h === "meet") { viewHome(); $("#meet")?.scrollIntoView(); return; }
  else viewHome();
  if (!keepScroll && !same) window.scrollTo(0, 0);
  savedUI();
}
window.addEventListener("hashchange", () => { if (!PATHS || location.hash !== "#meet") route(); });
window.addEventListener("popstate", () => route());
if (PATHS) new MutationObserver((ms) => ms.forEach((m) => m.addedNodes.forEach((n) => n.nodeType === 1 && linkify(n)))).observe(document.body, { childList: true, subtree: true });

function setTitle(t) { document.title = t ? `${t} | OpenShelf` : "OpenShelf: open-source apps, checked before you download"; }

/* ---------- home ---------- */
function viewHome() {
  setTitle("");
  const list = S.apps.filter((a) => fitsOS(a));
  const seen = new Set();
  const take = (arr, n, perCat = 2) => {
    const out = [], cats = {};
    for (const a of arr) {
      if (out.length >= n) break;
      if (seen.has(a.id) || (cats[a.cat] || 0) >= perCat) continue;
      cats[a.cat] = (cats[a.cat] || 0) + 1; seen.add(a.id); out.push(a);
    }
    return out;
  };
  const top = take(list.filter((a) => a.level === "high").sort((a, b) => b.stars - a.stars), 8, 1);
  const charts = take(list.filter((a) => a.level !== "low").sort((a, b) => b.downloads - a.downloads), 10, 3);
  const fresh = take(list.filter((a) => a.released && days(a.released) < 21 && a.level !== "low").sort((a, b) => new Date(b.released) - new Date(a.released)), 8);
  const trending = take(list.filter((a) => (a.trend || 0) > 0 && a.level !== "low").sort((a, b) => b.trend - a.trend), 8);
  const added = take(list.filter((a) => a.added && days(a.added + "T00:00:00Z") <= 14 && a.level !== "low").sort((a, b) => b.added.localeCompare(a.added) || b.stars - a.stars), 8);
  const rising = take(list.filter((a) => a.created && days(a.created) < 900 && a.level !== "low").sort((a, b) => b.stars / Math.max(60, days(b.created)) - a.stars / Math.max(60, days(a.created))), 8);
  const counts = { high: 0, good: 0, caution: 0, low: 0 }; list.forEach((a) => counts[a.level]++);
  const mosaic = [...S.apps].filter((a) => a.icon).sort((a, b) => b.stars - a.stars).slice(0, 260);
  const floatApps = [...list].filter((a) => a.released && a.icon && a.level === "high").sort((a, b) => new Date(b.released) - new Date(a.released)).slice(0, 5);
  const fpos = [[2, 4, -4], [44, 0, 3], [8, 29, 2], [48, 33, -3], [14, 57, -2]];
  const cols = COLLECTIONS.map((c) => ({ ...c, apps: list.filter(c.test) })).filter((c) => c.apps.length >= 3).slice(0, 6);

  $("#view").innerHTML = `
  <section class="hero">
    <div class="mosaic" aria-hidden="true">${mosaic.map((a) => `<a href="#app-${a.id}" tabindex="-1" title="${esc(a.name)}">${S.icons[a.icon] ? `<img alt="" src="${S.icons[a.icon]}">` : `<span data-icon="${esc(a.icon)}" class="ico" style="width:100%;height:100%;background:none;color:var(--faint)">${esc(a.name[0])}</span>`}</a>`).join("")}</div>
    <div class="hero-card">
      <div class="mark">${MARK(46)}</div>
      <h1>OpenShelf: open-source<br><em>desktop apps.</em></h1>
      <p class="lede">Find open-source desktop apps for Windows, macOS, and Linux. See release and maintenance signals, then follow links to the original projects for downloads.</p>
      <button class="hsearch" data-open-pal>${svg(SEARCH, 18)}<span class="ph">Search ${nf.format(list.length)} apps, or try “alternative to Notion”</span><kbd>/</kbd></button>
      <div class="quick">${["password manager", "screen recorder", "video player", "notes", "clipboard", "pdf", "window manager"].map((t) => `<button class="chip" data-quick="${t}">${t}</button>`).join("")}</div>
      <div class="hero-actions"><a class="btn btn-dark" href="#browse">Browse all apps</a><a class="btn btn-line" href="#trust">How trust works</a></div>
      <div class="hero-foot">Free to browse. ${nf.format(counts.high + counts.good)} apps rated High or Good. Updated ${ago(S.meta.generated)}.</div>
    </div>
    <a class="btn btn-line btn-sm learn-more" href="#meet">Learn more ${svg("m6 9 6 6 6-6", 14)}</a>
  </section>
  <div id="whatsnew"></div>

  <section class="wrap story" id="meet">
    <div>
      <div class="eyebrow">meet openshelf</div>
      <h2>Find it. Check it.<br><i>Get it.</i></h2>
      <p>Open-source apps are scattered across thousands of GitHub repos, and anyone can upload anything. OpenShelf gathers the real desktop apps in one place and tells you, in plain words, how much to trust each one before you install it.</p>
      <div class="hero-actions" style="justify-content:flex-start;margin-top:22px"><a class="btn btn-dark" href="#collections">Explore collections</a></div>
    </div>
    <div class="floaters" aria-label="Recent releases">
      ${floatApps.map((a, i) => `<a class="floater" href="#app-${a.id}" style="left:${fpos[i][0]}%;top:${fpos[i][1]}%;transform:rotate(${fpos[i][2]}deg)">${iconHTML(a)}<span><strong>${esc(a.name)}</strong><span class="s">${esc((a.version || "").slice(0, 16))} · ${ago(a.released)}</span></span></a>`).join("")}
      ${floatApps[0] ? `<span class="floater green" style="left:26%;top:80%;transform:rotate(-5deg)">✓ ${esc(floatApps[0].name)} · trust ${floatApps[0].trust}/100</span>` : ""}
    </div>
  </section>

  <section class="wrap steps3">
    <div class="step"><div class="eyebrow caps">01 · Find</div><h3>${nf.format(S.apps.length)} apps, one search</h3><p>Collected from Homebrew, Scoop and GitHub. Only real desktop apps with an open-source license make it in.</p></div>
    <div class="step"><div class="eyebrow caps">02 · Check</div><h3>A trust score for each</h3><p>Built from maintenance, community, security checks and how releases are published. Warnings come before downloads, not after.</p></div>
    <div class="step"><div class="eyebrow caps">03 · Get</div><h3>Straight from the source</h3><p>Every download links to the file the project itself published on GitHub. OpenShelf never hosts or changes files.</p></div>
  </section>

  ${shelf("Most trusted", "The best-known High trust app in each category.", top.length && gridHTML(top), "trust")}
  <section class="section"><div class="wrap">
    <div class="section-head"><div><h2>Browse by category</h2></div></div>
    <div class="cats">${S.meta.categories.filter((c) => c.count).map((c) => `<a class="cat" href="#cat-${c.id}">${catGlyph(c.id)}<span><strong>${esc(c.name)}</strong><span>${S.apps.filter((a) => a.cat === c.id && fitsOS(a)).length} apps</span></span></a>`).join("")}</div>
  </div></section>
  ${shelf("Top downloads", "The most downloaded apps on GitHub.", charts.length && `<div class="rows">${charts.map((a, i) => rowHTML(a, i)).join("")}</div>`, "downloads")}
  ${cols.length ? `<section class="section"><div class="wrap"><div class="section-head"><div><h2>Collections</h2><p>Starting points that fill themselves from the catalog.</p></div><a class="see-all" href="#collections">All collections</a></div>${collGrid(cols)}</div></section>` : ""}
  ${shelf("Trending this week", "Apps gaining GitHub stars fastest right now.", trending.length && gridHTML(trending), "trend")}
  ${shelf("New on OpenShelf", "Found by the daily crawler in the last two weeks.", added.length && gridHTML(added), "added")}
  ${shelf("Fresh releases", "Shipped a new version in the last three weeks.", fresh.length && gridHTML(fresh), "updated")}
  ${shelf("Rising projects", "Newer apps gaining stars quickly.", rising.length && gridHTML(rising), "popular")}
  <section class="section"><div class="wrap"><div class="suggest-band">
    <div><div class="eyebrow">missing something?</div><h2 class="serif">Suggest an open-source app</h2><p class="muted">Paste a GitHub link. The daily crawler checks it and adds it if it has an open-source license and real downloads.</p></div>
    <div style="display:flex;gap:10px;flex-wrap:wrap"><a class="btn btn-dark" href="#submit">Suggest an app</a><a class="btn btn-line" href="${PATHS ? "/feed.xml" : "#browse"}" ${PATHS ? 'target="_blank" rel="noopener"' : 'data-more="added"'}>${PATHS ? "Follow new releases (RSS)" : "See what's new"}</a></div>
  </div></div></section>
  <div style="height:40px"></div>`;
  if (S.updates) { fillWhatsNew(); sinceLastVisit(); }
  $$("[data-quick]").forEach((b) => b.addEventListener("click", () => openPalette(b.dataset.quick)));
  $$("[data-more]").forEach((a) => a.addEventListener("click", () => Object.assign(S.browse, { sort: a.dataset.more, cats: new Set(), levels: new Set(), page: 1, col: null, alt: null })));
}
function shelf(title, sub, body, sort) {
  if (!body) return "";
  return `<section class="section"><div class="wrap">
    <div class="section-head"><div><h2>${esc(title)}</h2><p>${esc(sub)}</p></div><a class="see-all" href="#browse" data-more="${sort}">See all</a></div>
    ${body}</div></section>`;
}
function collGrid(cols) {
  return `<div class="colls">${cols.map((c) => {
    const ic = c.apps.slice().sort((a, b) => b.stars - a.stars).slice(0, 6);
    const lead = ic[0];
    return `<a class="coll" href="#col-${c.id}"><span class="band" style="background:linear-gradient(90deg, ${lead ? appColor(lead) : "#ccc"}, hsl(${lead ? (hue(lead.repo) + 60) % 360 : 0} 80% 70%))"></span>
      <span class="eyebrow caps" style="position:relative">${c.apps.length} apps</span><h3 style="position:relative">${esc(c.title)}</h3><p>${esc(c.desc)}</p>
      <span class="icon-row">${ic.map((a) => iconHTML(a)).join("")}</span></a>`;
  }).join("")}</div>`;
}

/* What's new: shown on the home page whenever the crawler found enough in the last two weeks */
const verLabel = (v) => esc(String(v || "").replace(/^v(?=\d)/i, "").slice(0, 18));
function updRow(u) {
  return `<a class="row upd" href="#app-${u.a.id}">${iconHTML(u.a)}<div><strong>${esc(u.a.name)}</strong><span class="d">${u.from ? `<span class="v-old">${verLabel(u.from)}</span> → ` : ""}<span class="v-new">${verLabel(u.to || u.a.version)}</span>${u.date ? ` · ${ago(u.date)}` : ""}</span></div>${Saved.has(u.a.id) ? `<span class="chip saved-chip">${HEART(true, 12)} saved</span>` : trustPill(u.a)}</a>`;
}
function kindChips(kinds, n = 10) {
  return kinds.slice(0, n).map(([t, c]) => `<a class="chip kind" href="#browse" data-q="${esc(t.replace(/-/g, " "))}">${esc(t.replace(/-/g, " "))} <span class="num muted">+${c}</span></a>`).join("");
}
function fillWhatsNew() {
  const box = $("#whatsnew"); if (!box) return;
  const ch = recentChanges(null, 14);
  const added = ch.added.filter((x) => fitsOS(x.a) && x.a.level !== "low");
  const updated = ch.updated.filter((u) => fitsOS(u.a));
  const enough = added.length >= 3 || updated.length >= 6;
  if (!enough) { box.innerHTML = ""; return; }
  const last = S.updates?.generated || S.meta.generated;
  box.innerHTML = `<section class="section whatsnew"><div class="wrap">
    <div class="section-head"><div><div class="eyebrow">what's new · catalog updated ${ago(last)}</div><h2>Fresh on the shelf</h2>
      <p>Every day OpenShelf searches GitHub, Homebrew, Scoop and Flathub for new open-source apps and checks every app for new versions. Here's the last two weeks.</p></div>
      <a class="see-all" href="#updates">Everything new</a></div>
    <div class="wn-stats">
      ${added.length ? `<a href="#updates" class="wn-stat"><b class="num">${nf.format(added.length)}</b><span>new app${added.length === 1 ? "" : "s"} found</span></a>` : ""}
      ${updated.length ? `<a href="#updates" class="wn-stat"><b class="num">${nf.format(updated.length)}</b><span>new version${updated.length === 1 ? "" : "s"} released</span></a>` : ""}
      ${ch.kinds.length ? `<a href="#updates" class="wn-stat"><b class="num">${ch.kinds.length}</b><span>kinds of apps added</span></a>` : ""}
      ${Saved.fresh().length ? `<a href="#saved" class="wn-stat"><b class="num">${Saved.fresh().length}</b><span>of your saved apps updated</span></a>` : ""}
    </div>
    ${ch.kinds.length ? `<div class="wn-kinds"><span class="eyebrow caps">New kinds of apps</span>${kindChips(ch.kinds)}</div>` : ""}
    ${added.length ? `<h3 class="wn-h">Newly added</h3>${gridHTML(added.slice(0, 8).map((x) => x.a))}` : ""}
    ${updated.length ? `<h3 class="wn-h">Just updated</h3><div class="rows two">${updated.slice(0, 8).map(updRow).join("")}</div>` : ""}
  </div></section>`;
  bindKindChips(box);
}
function bindKindChips(root) {
  $$("[data-q]", root).forEach((c) => c.addEventListener("click", (e) => { e.preventDefault(); S.q = c.dataset.q; Object.assign(S.browse, { page: 1, col: null, alt: null, cats: new Set(), levels: new Set() }); go("browse"); }));
}

/* "Since your last visit: 12 new apps, 40 updates, 2 of your saved apps" */
function sinceLastVisit() {
  const last = store.get("lastVisit", null);
  const now = new Date().toISOString();
  setTimeout(() => store.set("lastVisit", now), 4000);
  if (!last || $("#since") || !$(".hero")) return;
  if (Date.now() - new Date(last).getTime() < 6 * 3600e3 && !Saved.fresh().length) return;   // same session
  const ch = recentChanges(last.slice(0, 10), 60);
  const added = ch.added.filter((x) => fitsOS(x.a)), upd = ch.updated.filter((u) => fitsOS(u.a)), mine = Saved.fresh();
  if (!added.length && !upd.length && !mine.length) return;
  const el = document.createElement("div");
  el.id = "since"; el.className = "since";
  const icons = [...mine.map((id) => S.byId.get(id)), ...added.map((x) => x.a)].slice(0, 4);
  const parts = [added.length && `<strong>${added.length} new app${added.length > 1 ? "s" : ""}</strong>`, upd.length && `<strong>${upd.length} update${upd.length > 1 ? "s" : ""}</strong>`, mine.length && `<strong>${mine.length} of your saved apps</strong> updated`].filter(Boolean);
  el.innerHTML = `<span class="tray-icons">${icons.map((a) => iconHTML(a)).join("")}</span><span>Since your last visit: ${parts.join(" · ")}</span><a class="btn btn-dark btn-sm" href="#${mine.length ? "saved" : "updates"}">See what's new</a><button class="tray-x" aria-label="Dismiss">×</button>`;
  $(".hero").after(el);
  el.querySelector(".tray-x").addEventListener("click", () => el.remove());
}

/* ---------- what's new page ---------- */
function viewUpdates() {
  setTitle("What's new: new open-source apps and versions");
  const ready = !!S.updates;
  const onlySaved = S.updOnlySaved && Saved.ids().length;
  const fmtDay = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" });
  let blocks = [];
  if (ready) {
    const days = new Map();
    const day = (d) => { if (!days.has(d)) days.set(d, { date: d, added: [], upd: [], kinds: [], ids: new Set() }); return days.get(d); };
    for (const r of S.updates.runs || []) {
      const b = day(r.date);
      b.kinds = (r.kinds || []).map((k) => [k.topic, k.count]);
      for (const id of r.added || []) { const a = S.byId.get(id); if (a && !b.ids.has(id)) { b.added.push(a); b.ids.add(id); } }
      for (const u of r.updated || []) { const a = S.byId.get(u.id); if (a && !b.ids.has(u.id)) { b.upd.push({ ...u, a }); b.ids.add(u.id); } }
    }
    const listed = new Set([...days.values()].flatMap((b) => [...b.ids]));
    const cutoff = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
    for (const a of S.apps) {
      if (listed.has(a.id) || !a.version || !a.released || a.released.slice(0, 10) < cutoff || a.level === "low") continue;
      day(a.released.slice(0, 10)).upd.push({ a, id: a.id, to: a.version, date: a.released });
    }
    blocks = [...days.values()].map((b) => {
      let added = b.added.filter((a) => fitsOS(a)), upd = b.upd.filter((u) => fitsOS(u.a));
      if (onlySaved) { added = added.filter((a) => Saved.has(a.id)); upd = upd.filter((u) => Saved.has(u.a.id)); }
      upd.sort((x, y) => (Saved.has(y.a.id) - Saved.has(x.a.id)) || y.a.stars - x.a.stars);
      return { ...b, added, upd };
    }).filter((b) => b.added.length || b.upd.length).sort((x, y) => y.date.localeCompare(x.date));
  }
  $("#view").innerHTML = `<div class="wrap page-top">
    <div class="eyebrow">what's new</div>
    <h1 class="serif" style="font-size:clamp(30px,4.4vw,48px);line-height:1.08;margin:10px 0 10px">New apps and new versions.</h1>
    <p class="muted" style="max-width:62ch;margin:0 0 18px">OpenShelf runs by itself every day: it searches GitHub, Homebrew, Scoop and Flathub for new open-source desktop apps (with a much wider sweep every three days), and checks every app on the shelf for new releases. Last update ${ago(S.updates?.generated || S.meta.generated)}.</p>
    <div class="upd-filter"><button class="chip" data-only="0" aria-pressed="${!onlySaved}">Everything</button><button class="chip" data-only="1" aria-pressed="${!!onlySaved}">${HEART(true, 12)} My saved apps${Saved.ids().length ? ` (${Saved.ids().length})` : ""}</button>${PATHS ? `<a class="chip" href="/new.xml" target="_blank" rel="noopener">RSS: new apps</a><a class="chip" href="/feed.xml" target="_blank" rel="noopener">RSS: new releases</a>` : ""}</div>
    ${!ready ? `<div class="skel" style="height:300px;margin-top:20px"></div>` : !blocks.length ? `<div class="empty"><h3>${onlySaved ? "No updates for your saved apps yet" : "Nothing new yet"}</h3><p>${onlySaved ? "When an app you saved ships a new version, it shows up here and on your Saved page." : "The crawler runs every day. Check back tomorrow."}</p></div>`
    : blocks.slice(0, 20).map((b, i) => `<section class="upd-day">
      <div class="upd-day-head"><h2>${fmtDay(b.date)}</h2><span class="muted">${[b.added.length && `${b.added.length} new app${b.added.length > 1 ? "s" : ""}`, b.upd.length && `${b.upd.length} new version${b.upd.length > 1 ? "s" : ""}`].filter(Boolean).join(" · ")}</span></div>
      ${b.kinds.length && !onlySaved ? `<div class="wn-kinds"><span class="eyebrow caps">New kinds</span>${kindChips(b.kinds, 8)}</div>` : ""}
      ${b.added.length ? `<h3 class="wn-h">New on the shelf</h3>${gridHTML(b.added.slice(0, i ? 4 : 8))}${b.added.length > (i ? 4 : 8) ? `<details class="more-apps"><summary>Show all ${b.added.length} new apps</summary>${gridHTML(b.added.slice(i ? 4 : 8, 96))}</details>` : ""}` : ""}
      ${b.upd.length ? `<h3 class="wn-h">New versions</h3><div class="upd-list">${b.upd.slice(0, 60).map((u, j) => `<details class="upd-item" data-notes="${u.a.id}" data-tag="${esc(u.to || u.a.version || "")}" ${j >= 12 ? 'data-extra hidden' : ""}><summary>${updRow(u).replace(/^<a /, '<span ').replace(/<\/a>$/, "</span>")}<span class="what">What changed</span></summary><div class="notes"><div class="skel"></div></div></details>`).join("")}</div>${b.upd.length > 12 ? `<button class="btn btn-line btn-sm" data-more-upd style="margin-top:10px">Show ${Math.min(b.upd.length, 60) - 12} more</button>` : ""}` : ""}
    </section>`).join("")}
    <div style="height:40px"></div></div>`;
  $$("[data-only]").forEach((b) => b.addEventListener("click", () => { S.updOnlySaved = b.dataset.only === "1"; viewUpdates(); }));
  $$("[data-more-upd]").forEach((b) => b.addEventListener("click", () => { $$("[data-extra]", b.parentElement).forEach((x) => (x.hidden = false)); b.remove(); }));
  bindNotes($("#view"));
  bindKindChips($("#view"));
}
/* release notes, loaded when a "What changed" row is opened */
function bindNotes(root) {
  $$("details[data-notes]", root).forEach((det) => det.addEventListener("toggle", async () => {
    if (!det.open || det.dataset.loaded) return;
    det.dataset.loaded = "1";
    const a = S.byId.get(det.dataset.notes), d = await detail(a);
    $(".notes", det).innerHTML = notesFor(a, d, det.dataset.tag, det.dataset.since);
  }));
}
function mdHTML(t) {
  try { return DOMPurify.sanitize(marked.parse(t, { gfm: true }), { FORBID_ATTR: ["style"], FORBID_TAGS: ["img", "style", "iframe", "form", "input"] }); }
  catch { return `<pre>${esc(t)}</pre>`; }
}
function notesFor(a, d, tag, since) {
  const vs = versionsOf(a, d);
  let pick = vs.filter((v) => v.tag === tag);
  if (since) { const i = vs.findIndex((v) => v.tag === since); pick = (i >= 0 ? vs.slice(0, i) : vs.slice(0, 3)).filter((v) => !v.pre || v.tag === a.version); }
  if (!pick.length && vs.length && !since) pick = [vs[0]];
  if (!pick.length) return `<p class="muted">The project didn't publish release notes on GitHub. ${a.official || a.homepage ? `See <a href="${esc(a.official || a.homepage)}" target="_blank" rel="noopener">the official site</a>.` : `<a href="https://github.com/${esc(a.repo)}/releases" target="_blank" rel="noopener">Releases on GitHub</a>.`}</p>`;
  return pick.map((v) => `<div class="ver-notes"><div class="eyebrow">${verLabel(v.tag)}${v.date ? " · " + ago(v.date) : ""}${v.pre ? " · pre-release" : ""}</div><article class="md">${v.notes ? mdHTML(v.notes) : `<p class="muted">No notes for this version.</p>`}</article></div>`).join("")
    + `<p style="margin:10px 0 0;font-size:13px"><a href="#app-${a.id}">Open ${esc(a.name)}</a> · <a href="https://github.com/${esc(a.repo)}/releases" target="_blank" rel="noopener">All releases</a></p>`;
}
function versionsOf(a, d) {
  const vs = (d?.versions || []).map((v) => ({ ...v }));
  const r = d?.release;
  if (r) {   // the current download release has the longest notes
    const i = vs.findIndex((v) => v.tag === r.tag);
    if (i >= 0) { if ((r.notes || "").length > (vs[i].notes || "").length) vs[i].notes = r.notes; }
    else vs.unshift({ tag: r.tag, name: r.name, date: r.date, pre: r.prerelease, notes: r.notes });
  }
  return vs;
}

/* ---------- saved apps ---------- */
async function viewSaved() {
  setTitle("Saved apps");
  const params = new URLSearchParams(location.search);
  const shared = (params.get("ids") || "").split(",").filter((id) => S.byId.has(id) && !Saved.has(id));
  const ids = Saved.ids();
  const all = Saved.all();
  const apps = ids.map((id) => S.byId.get(id)).sort((x, y) => Saved.isFresh(y.id) - Saved.isFresh(x.id) || new Date(y.released || 0) - new Date(x.released || 0));
  const fresh = apps.filter((a) => Saved.isFresh(a.id));
  $("#view").innerHTML = `<div class="wrap page-top">
    <div class="eyebrow">saved apps</div>
    <h1 class="serif" style="font-size:clamp(30px,4.4vw,48px);line-height:1.08;margin:10px 0 10px">${apps.length ? (fresh.length ? `${fresh.length} of your apps ${fresh.length > 1 ? "have" : "has"} a new version.` : "Your apps are up to date.") : "Save apps to follow them."}</h1>
    <p class="muted" style="max-width:60ch;margin:0 0 18px">${apps.length ? "OpenShelf checks every app for new releases every day. New versions of the apps you saved show up here, with what changed." : `Tap ${HEART(false, 13)} on any app to save it. No account needed: your list stays in this browser. When a saved app ships a new version, you'll see it here with its release notes.`}</p>
    ${shared.length ? `<div class="search-note">${HEART(false, 16)}<span>Someone shared a list of ${shared.length} app${shared.length > 1 ? "s" : ""} with you: ${shared.slice(0, 5).map((id) => esc(S.byId.get(id).name)).join(", ")}${shared.length > 5 ? "…" : ""}</span><button class="btn btn-dark btn-sm" id="imp">Add to my saved apps</button></div>` : ""}
    ${apps.length ? `<div class="upd-filter">${fresh.length ? `<button class="btn btn-dark btn-sm" id="seen-all">Mark all as seen</button>` : ""}<button class="btn btn-line btn-sm" id="share">Copy a link to this list</button><a class="btn btn-line btn-sm" href="#updates">All updates</a></div>
    <div class="saved-list">${apps.map((a) => {
      const x = all[a.id], isF = Saved.isFresh(a.id);
      return `<div class="saved-item${isF ? " fresh" : ""}">
        <div class="saved-top">${iconHTML(a)}<div style="min-width:0"><a href="#app-${a.id}" class="saved-name">${esc(a.name)}</a><div class="muted saved-meta">${a.version ? verLabel(a.version) : "No version yet"}${a.released ? " · released " + ago(a.released) : ""} · saved ${ago(x.at)}</div></div>
          <div class="saved-acts">${trustPill(a)}<button class="get" data-get="${a.id}">Get</button>${saveBtn(a)}</div></div>
        ${isF ? `<details class="upd-item" open data-notes="${a.id}" data-tag="${esc(a.version)}" data-since="${esc(x.seen || "")}"><summary><span class="badge-new">New version</span> <span class="v-old">${verLabel(x.seen) || "—"}</span> → <span class="v-new">${verLabel(a.version)}</span><span class="what">What changed</span></summary><div class="notes"><div class="skel"></div></div></details>
          <button class="btn btn-line btn-sm" data-seen="${a.id}" style="margin-top:8px">Mark as seen</button>`
        : x.prev && x.prev !== x.seen ? `<details class="upd-item" data-notes="${a.id}" data-tag="${esc(a.version)}"><summary><span class="muted">Last update you saw: ${verLabel(x.prev)} → ${verLabel(x.seen)}</span><span class="what">Release notes</span></summary><div class="notes"><div class="skel"></div></div></details>`
        : `<details class="upd-item" data-notes="${a.id}" data-tag="${esc(a.version || "")}"><summary><span class="muted">Latest release notes</span><span class="what">Show</span></summary><div class="notes"><div class="skel"></div></div></details>`}
      </div>`;
    }).join("")}</div>`
    : `<div class="empty"><h3>Nothing saved yet</h3><p>Browse the shelf and tap ${HEART(false, 13)} on apps you use.</p><a class="btn btn-dark" href="#browse">Browse apps</a></div>`}
    <div style="height:40px"></div></div>`;
  bindNotes($("#view"));
  $$("details[open][data-notes]").forEach((d) => d.dispatchEvent(new Event("toggle")));
  $("#imp")?.addEventListener("click", () => { shared.forEach((id) => Saved.add(id)); savedUI(); toast(`Added ${shared.length} app${shared.length > 1 ? "s" : ""}`); if (PATHS) history.replaceState(null, "", "/saved"); viewSaved(); });
  $("#seen-all")?.addEventListener("click", () => { fresh.forEach((a) => Saved.seen(a.id)); viewSaved(); });
  $$("[data-seen]").forEach((b) => b.addEventListener("click", () => { Saved.seen(b.dataset.seen); viewSaved(); }));
  $("#share")?.addEventListener("click", () => {
    const url = PATHS ? `${location.origin}/saved?ids=${ids.join(",")}` : `${location.href.split(/[?#]/)[0]}?ids=${ids.join(",")}#saved`;
    try { navigator.clipboard.writeText(url).then(() => toast("Link copied. Open it on another device to copy your list."), () => prompt("Copy this link", url)); } catch { prompt("Copy this link", url); }
  });
}

/* ---------- suggest an app ---------- */
async function viewSubmit() {
  setTitle("Suggest an open-source app");
  const sb = CFG.supabase;
  $("#view").innerHTML = `<div class="wrap prose">
    <div class="eyebrow">suggest an app</div>
    <h1>Know an app that <i>belongs here?</i></h1>
    <p>Paste its GitHub link. The crawler runs every day: if the project has an open-source license, and Windows, Mac or Linux downloads (or a Homebrew, Scoop or Flathub listing), it gets a page and a trust score like every other app.</p>
    ${sb ? `<form class="panel rv-form" id="sub-form" style="margin-top:24px">
      <label for="sub-repo" style="font-weight:600">GitHub repository</label>
      <input type="text" id="sub-repo" placeholder="https://github.com/owner/project" autocomplete="off" style="width:100%;border-radius:14px;padding:12px 14px;font-size:15px" required>
      <div id="sub-preview"></div>
      <label for="sub-note" style="font-weight:600">Why is it useful? <span class="muted" style="font-weight:400">(optional)</span></label>
      <textarea id="sub-note" maxlength="300" placeholder="One line about what it does"></textarea>
      <div style="display:flex;gap:12px;align-items:center;flex-wrap:wrap"><button class="btn btn-dark" type="submit">Suggest this app</button><span class="muted" id="sub-msg" style="font-size:13.5px"></span></div>
    </form>
    <h2>Recently suggested</h2><div id="sub-list" class="panel"><div class="skel"></div></div>`
    : `<div class="notice" style="margin-top:20px">Suggestions are collected on the public site: <a href="https://openshelf-apps.vercel.app/submit" target="_blank" rel="noopener">openshelf-apps.vercel.app/submit</a>.</div>`}
  </div>`;
  if (!sb) return;
  const rpc = async (fn, body) => {
    const r = await fetch(`${sb.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const j = await r.json().catch(() => null);
    if (!r.ok) throw new Error(j?.message || "HTTP " + r.status);
    return j;
  };
  const parse = (v) => { const m = String(v).trim().match(/^(?:https?:\/\/)?(?:www\.)?(?:github\.com\/)?([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+?)(?:\.git)?(?:[\/#?].*)?$/); return m ? `${m[1]}/${m[2]}` : null; };
  const byRepo = new Map(S.apps.map((a) => [a.repo.toLowerCase(), a]));
  const loadList = async () => {
    try {
      const rows = await rpc("openshelf_list_submissions", {});
      $("#sub-list").innerHTML = rows.length ? `<table class="kv"><tbody>${rows.slice(0, 40).map((r) => {
        const app = byRepo.get(r.repo);
        const age = days(r.created_at);
        const st = app ? `<a href="#app-${app.id}">Listed ✓</a>` : age < 2 ? `<span class="muted">Waiting for the next daily update</span>` : `<span class="muted">Didn't qualify yet</span>`;
        return `<tr><td><span class="mono">${esc(r.repo)}</span>${r.votes > 1 ? ` <span class="muted">· ${r.votes} votes</span>` : ""}</td><td>${st}</td></tr>`;
      }).join("")}</tbody></table>` : `<p class="muted" style="margin:0">No suggestions yet. Be the first.</p>`;
    } catch { $("#sub-list").innerHTML = `<p class="muted" style="margin:0">Suggestions can't be loaded right now.</p>`; }
  };
  loadList();
  let t;
  $("#sub-repo").addEventListener("input", (e) => {
    clearTimeout(t);
    const repo = parse(e.target.value), box = $("#sub-preview");
    if (!repo) { box.innerHTML = ""; return; }
    const listed = byRepo.get(repo.toLowerCase());
    if (listed) { box.innerHTML = `<div class="notice">Already on OpenShelf: <a href="#app-${listed.id}">${esc(listed.name)}</a>.</div>`; return; }
    t = setTimeout(async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${repo}`);
        if (!r.ok) { box.innerHTML = `<div class="notice">GitHub doesn't know <span class="mono">${esc(repo)}</span>. Check the link.</div>`; return; }
        const g = await r.json();
        const lic = g.license?.spdx_id;
        box.innerHTML = `<div class="notice" style="display:flex;gap:12px;align-items:center"><img src="${esc(g.owner?.avatar_url || "")}" alt="" width="36" height="36" style="border-radius:9px"><span><strong style="color:var(--ink)">${esc(g.full_name)}</strong> · ☆ ${compact(g.stargazers_count)} · ${lic && lic !== "NOASSERTION" ? esc(lic) : "<span style=\"color:var(--t-caution)\">no clear open-source license</span>"}${g.archived ? " · <span style=\"color:var(--t-low)\">archived</span>" : ""}<br>${esc(g.description || "")}</span></div>`;
      } catch { box.innerHTML = ""; }
    }, 400);
  });
  $("#sub-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#sub-msg"), repo = parse($("#sub-repo").value);
    if (!repo) { msg.textContent = "Paste a GitHub link like github.com/owner/project."; return; }
    let secret = store.get("rk", null); if (!secret) { secret = rid(); store.set("rk", secret); }
    msg.textContent = "Sending…";
    try {
      const res = await rpc("openshelf_submit_app", { p_secret: secret, p_repo: repo, p_note: $("#sub-note").value.trim() });
      msg.textContent = res === "already" ? "Someone already suggested it. Your vote was added." : "Thanks! It will be checked in the next daily update.";
      $("#sub-repo").value = ""; $("#sub-note").value = ""; $("#sub-preview").innerHTML = "";
      loadList();
    } catch (err) { msg.textContent = /limit/i.test(err.message) ? "You've suggested a lot today. Try again tomorrow." : /GitHub/i.test(err.message) ? "That doesn't look like a GitHub repository." : "Couldn't send it. Try again."; }
  });
}

/* ---------- browse ---------- */
function filtered() {
  const b = S.browse;
  const col = b.col && COLLECTIONS.find((c) => c.id === b.col);
  const alt = b.alt && S.alts.get(b.alt);
  let list = (alt ? alt.apps : S.apps).filter((a) => fitsOS(a)
    && (!col || col.test(a))
    && (!b.cats.size || b.cats.has(a.cat))
    && (!b.levels.size || b.levels.has(a.level))
    && (b.install === "any" || (b.install === "oneclick" ? (S.os === "all" ? a.oneClick.length : a.oneClick.includes(S.os)) : Object.keys(a.install).length)));
  S.searchNote = null;
  if (S.q) { const r = smartSearch(S.q, list); list = r.apps; S.searchNote = r.note; if (b.sort === "relevance") return list; }
  const by = {
    popular: (x, y) => y.stars - x.stars,
    trust: (x, y) => y.trust - x.trust || y.stars - x.stars,
    updated: (x, y) => new Date(y.released || 0) - new Date(x.released || 0),
    downloads: (x, y) => y.downloads - x.downloads,
    rating: (x, y) => (S.reviews.get(y.id)?.avg || 0) - (S.reviews.get(x.id)?.avg || 0) || y.stars - x.stars,
    name: (x, y) => x.name.localeCompare(y.name),
    trend: (x, y) => (y.trend || 0) - (x.trend || 0) || y.stars - x.stars,
    added: (x, y) => (y.added || "").localeCompare(x.added || "") || y.stars - x.stars,
    created: (x, y) => new Date(y.created || 0) - new Date(x.created || 0),
  }[b.sort === "popular" && col?.sort ? col.sort : b.sort] || ((x, y) => y.stars - x.stars);
  list.sort(by);
  if (alt && b.sort === "popular" && !S.q) {      // hand-picked alternatives first
    const picks = (S.meta.alternatives?.[alt.name]?.picks || []).map((id) => S.byId.get(id)).filter((a) => a && list.includes(a));
    list = [...picks, ...list.filter((a) => !picks.includes(a))];
  }
  return list;
}
function viewBrowse() {
  const b = S.browse;
  if (S.q && b.sort === "popular") b.sort = "relevance";
  if (!S.q && b.sort === "relevance") b.sort = "popular";
  const list = filtered();
  const per = 48, shown = list.slice(0, b.page * per);
  const base = S.apps.filter((a) => fitsOS(a));
  const col = b.col && COLLECTIONS.find((c) => c.id === b.col);
  const alt = b.alt && S.alts.get(b.alt);
  const title = S.q ? `“${esc(S.q)}”` : alt ? `Alternatives to ${esc(alt.name)}` : col ? esc(col.title) : b.cats.size === 1 ? esc(S.meta.categories.find((c) => b.cats.has(c.id))?.name || "Apps") : "All apps";
  const eyebrow = S.q ? "search results" : alt || col ? "collection" : b.cats.size === 1 ? "category" : "browse";
  const sub = alt ? `Free, open-source apps people use instead of ${esc(alt.name)}${S.meta.alternatives?.[alt.name]?.kind ? ` (${esc(S.meta.alternatives[alt.name].kind)})` : ""}.` : col ? esc(col.desc) : "";
  const N = S.searchNote;
  const noteHTML = !N ? "" : N.type === "alt"
    ? `<div class="search-note">${svg("M7 7h10v10M7 17 17 7", 16, "var(--t-high)")}<span>Showing <strong>free, open-source alternatives to ${esc(N.name)}</strong>${N.kind ? ` (${esc(N.kind)}s)` : ""}. ${N.core ? `The first ${N.core} are the closest matches; the rest are related apps.` : ""}</span><a class="chip" href="#alt-${esc(N.key)}">All ${esc(N.name)} alternatives</a></div>`
    : N.type === "like" ? `<div class="search-note">${svg("M7 7h10v10M7 17 17 7", 16, "var(--t-high)")}<span>Showing <strong>${esc(N.name)}</strong> and apps similar to it.</span></div>`
    : N.type === "partial" ? `<div class="search-note">${svg(SEARCH, 16, "var(--muted)")}<span>No app matched every word of “${esc(N.q)}”, so these are the closest matches.</span></div>`
    : `<div class="search-note">${svg(SEARCH, 16, "var(--muted)")}<span>Nothing matched “${esc(N.q)}”. Here are popular ${N.cat ? esc(N.cat.toLowerCase()) + " " : ""}apps instead. Try a different word, or <a href="#submit">suggest an app</a>.</span></div>`;
  setTitle(S.q ? `Search: ${S.q}` : alt ? `Free open-source alternatives to ${alt.name}` : col ? col.title : b.cats.size === 1 ? `${S.meta.categories.find((c) => b.cats.has(c.id))?.name || "Apps"}: free open-source apps` : "All open-source apps");
  $("#view").innerHTML = `<div class="wrap page-top">
    <div class="results-head"><div style="margin-right:auto;min-width:0"><div class="eyebrow">${eyebrow}</div><h1 style="margin-top:8px">${title}</h1>${sub ? `<p class="muted" style="margin:10px 0 0">${sub}</p>` : ""}</div>
      <button class="btn btn-line btn-sm filter-toggle" id="ftog">Filters</button>
      <span class="muted num" style="font-size:13px">${nf.format(list.length)} apps</span>
      <select id="sort" aria-label="Sort by">${(S.q ? [["relevance", "Best match"]] : []).concat([["popular", "Most popular"], ["trend", "Trending"], ["added", "Newest on OpenShelf"], ["trust", "Highest trust"], ["updated", "Recently updated"], ["downloads", "Most downloaded"], ["rating", "Top rated"], ["name", "Name A–Z"]]).map(([v, l]) => `<option value="${v}" ${b.sort === v ? "selected" : ""}>${l}</option>`).join("")}</select>
    </div>
    <div class="browse">
    <aside class="filters" id="filters">
      <div><h4 class="eyebrow caps">Search</h4><input type="text" id="bq" value="${esc(S.q)}" placeholder="Filter by name or topic" style="width:100%" aria-label="Filter apps"></div>
      <div><h4 class="eyebrow caps">Trust level</h4>
        ${["high", "good", "caution", "low"].map((l) => `<label class="fopt"><input type="checkbox" data-level="${l}" ${b.levels.has(l) ? "checked" : ""}><span class="tp ${l}" style="height:20px"><b style="min-width:8px;height:8px;padding:0"></b>${LEVELS[l].label}</span><span class="n">${base.filter((a) => a.level === l).length}</span></label>`).join("")}</div>
      <div><h4 class="eyebrow caps">Category</h4>
        ${S.meta.categories.filter((c) => c.count).map((c) => `<label class="fopt"><input type="checkbox" data-cat="${c.id}" ${b.cats.has(c.id) ? "checked" : ""}>${esc(c.name)}<span class="n">${base.filter((a) => a.cat === c.id).length}</span></label>`).join("")}</div>
      <div><h4 class="eyebrow caps">How to install</h4>
        ${[["any", "Any"], ["oneclick", "One-click download"], ["command", "Homebrew or Scoop command"]].map(([v, l]) => `<label class="fopt"><input type="radio" name="inst" data-inst="${v}" ${b.install === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <button class="btn btn-line btn-sm" id="clear-f">Clear filters</button>
    </aside>
    <section style="min-width:0">
      ${noteHTML}
      ${list.length ? gridHTML(shown) : `<div class="empty"><h3>Nothing on this shelf</h3><p>${S.os !== "all" ? `No ${OSNAME[S.os]} apps match these filters. <button class="btn btn-line btn-sm" data-os-all>Show apps for every platform</button> ` : ""}Try a shorter search or clear the filters. Know an app that should be here? <a href="#submit">Suggest it</a>.</p></div>`}
      ${list.length > shown.length ? `<div style="text-align:center;margin-top:24px"><button class="btn btn-line" id="more">Show more · ${nf.format(list.length - shown.length)} left</button></div>` : ""}
    </section></div></div>`;
  $$("[data-level]").forEach((i) => i.addEventListener("change", () => { i.checked ? b.levels.add(i.dataset.level) : b.levels.delete(i.dataset.level); b.page = 1; viewBrowse(); }));
  $$("[data-cat]").forEach((i) => i.addEventListener("change", () => { i.checked ? b.cats.add(i.dataset.cat) : b.cats.delete(i.dataset.cat); b.page = 1; viewBrowse(); }));
  $$("[data-inst]").forEach((i) => i.addEventListener("change", () => { b.install = i.dataset.inst; b.page = 1; viewBrowse(); }));
  $("#sort").addEventListener("change", (e) => { b.sort = e.target.value; b.page = 1; viewBrowse(); });
  $("#clear-f").addEventListener("click", () => { Object.assign(b, { cats: new Set(), levels: new Set(), install: "any", page: 1, col: null, alt: null }); S.q = ""; if (currentKey() !== "browse") go("browse"); else viewBrowse(); });
  $("#ftog").addEventListener("click", () => $("#filters").classList.toggle("open"));
  $("#more")?.addEventListener("click", () => { b.page++; viewBrowse(); });
  $("[data-os-all]")?.addEventListener("click", () => setOS("all"));
  let t; $("#bq").addEventListener("input", (e) => { clearTimeout(t); t = setTimeout(() => { S.q = e.target.value.trim(); b.page = 1; viewBrowse(); const i = $("#bq"); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 200); });
}

/* ---------- collections ---------- */
function viewCollections() {
  setTitle("Collections of open-source apps");
  const list = S.apps.filter((a) => fitsOS(a));
  const cols = COLLECTIONS.map((c) => ({ ...c, apps: list.filter(c.test) })).filter((c) => c.apps.length >= 2);
  const alts = [...S.alts.entries()].map(([k, v]) => [k, v.name, v.apps.filter((a) => fitsOS(a)).length]).filter((x) => x[2] > 0).sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]));
  $("#view").innerHTML = `<div class="wrap page-top">
    <div class="eyebrow">collections</div>
    <h1 class="serif" style="font-size:clamp(30px,4.4vw,48px);line-height:1.08;margin:10px 0 10px">Start somewhere good.</h1>
    <p class="muted" style="max-width:56ch;margin:0 0 28px">Collections fill themselves from the catalog, so new apps appear here as soon as they're found.</p>
    ${collGrid(cols)}
    <section class="section"><div class="section-head"><div><h2>Free alternatives to…</h2><p>Paid or closed apps, and the open-source projects people use instead.</p></div></div>
      <div style="display:flex;flex-wrap:wrap;gap:8px">${alts.map(([k, n, c]) => `<a class="chip" href="#alt-${esc(k)}" style="font-size:13.5px;padding:6px 13px;color:var(--ink)">${esc(n)} <span class="muted num">${c}</span></a>`).join("")}</div>
    </section><div style="height:40px"></div></div>`;
}

/* ---------- compare ---------- */
function toggleCompare(id) {
  const i = S.compare.indexOf(id);
  if (i >= 0) S.compare.splice(i, 1);
  else { if (S.compare.length >= 3) S.compare.shift(); S.compare.push(id); }
  store.set("cmp", S.compare);
  $$(`[data-compare="${id}"]`).forEach((b) => { const on = S.compare.includes(id); b.setAttribute("aria-pressed", String(on)); b.textContent = on ? "✓ Comparing" : "Compare"; });
  renderTray();
  if (currentKey().startsWith("compare-")) go(S.compare.length ? "compare-" + S.compare.join("--") : "browse");
}
function renderTray() {
  let t = $("#cmp-tray");
  if (!S.compare.length || currentKey().startsWith("compare-")) { t?.remove(); return; }
  if (!t) { t = document.createElement("div"); t.id = "cmp-tray"; t.className = "tray"; document.body.appendChild(t); }
  const apps = S.compare.map((id) => S.byId.get(id));
  t.innerHTML = `<span class="tray-icons">${apps.map((a) => iconHTML(a)).join("")}</span><span class="tray-txt">${apps.length === 1 ? "Add one more app to compare" : `${apps.length} apps selected`}</span>
    ${apps.length > 1 ? `<button class="btn btn-dark btn-sm" id="cmp-go">Compare</button>` : ""}<button class="tray-x" id="cmp-clear" aria-label="Clear comparison">×</button>`;
  $("#cmp-go", t)?.addEventListener("click", () => go("compare-" + S.compare.join("--")));
  $("#cmp-clear", t).addEventListener("click", () => { const ids = [...S.compare]; S.compare = []; store.set("cmp", []); ids.forEach((id) => $$(`[data-compare="${id}"]`).forEach((b) => { b.textContent = "Compare"; b.setAttribute("aria-pressed", "false"); })); renderTray(); });
}
async function viewCompare(ids) {
  const apps = ids.map((id) => S.byId.get(id));
  setTitle(apps.length ? apps.map((a) => a.name).join(" vs ") : "Compare apps");
  $("#cmp-tray")?.remove();
  if (apps.length < 2) { $("#view").innerHTML = `<div class="wrap prose"><div class="eyebrow">compare</div><h1>Pick two or three apps</h1><p>Open any app and choose “Compare”, then come back here. <a href="#browse">Browse apps</a>.</p></div>`; return; }
  const ds = await Promise.all(apps.map(detail));
  const yes = (v) => (v ? `<span style="color:var(--t-high)">Yes</span>` : `<span class="muted">No</span>`);
  const best = (vals, hi = true) => { const n = vals.map((v) => (v == null ? null : +v)); const m = hi ? Math.max(...n.filter((x) => x != null)) : Math.min(...n.filter((x) => x != null)); return n.map((v) => v != null && v === m && n.filter((x) => x === m).length < n.length); };
  const rows = [
    ["Trust score", apps.map((a) => trustPill(a, true)), best(apps.map((a) => a.trust))],
    ["Rating", apps.map((a) => starsHTML(S.reviews.get(a.id)) || `<span class="muted">No reviews</span>`)],
    ["Platforms", apps.map((a) => a.platforms.map((p) => OSNAME[p]).join(", "))],
    ["One-click download", apps.map((a) => a.oneClick.map((p) => OSNAME[p]).join(", ") || `<span class="muted">Command only</span>`)],
    ["Latest version", apps.map((a) => `${esc((a.version || "–").slice(0, 22))}<div class="muted" style="font-size:12px">${ago(a.released)}</div>`)],
    ["GitHub stars", apps.map((a) => nf.format(a.stars)), best(apps.map((a) => a.stars))],
    ["Downloads", apps.map((a) => compact(a.downloads)), best(apps.map((a) => a.downloads))],
    ["Contributors", apps.map((a) => (a.committers ? nf.format(a.committers) : "–")), best(apps.map((a) => a.committers))],
    ["Last code change", apps.map((a) => ago(a.pushed))],
    ["OpenSSF Scorecard", apps.map((a) => (a.scorecard != null ? a.scorecard + " / 10" : `<span class="muted">Not scanned</span>`)), best(apps.map((a) => a.scorecard))],
    ["Checksum evidence", ds.map((d) => d?.release?.integrity?.checksums ? "Found" : "Not found")],
    ["Signed files", ds.map((d) => yes(d?.release?.integrity?.signatures))],
    ["License", apps.map((a) => esc(a.license === "NOASSERTION" ? "Custom" : a.license))],
    ["Created", apps.map((a) => year(a.created))],
    ["Reasons to trust", ds.map((d) => (d?.pros || []).slice(0, 3).map((p) => `<div class="cmp-li"><span class="ok">✓</span> ${esc(p)}</div>`).join("") || "–")],
    ["Things to watch", ds.map((d) => (d?.cons || []).slice(0, 3).map((p) => `<div class="cmp-li"><span class="warn">!</span> ${esc(p)}</div>`).join("") || "–")],
  ];
  $("#view").innerHTML = `<div class="wrap page-top">
    <div class="eyebrow">compare</div><h1 class="serif" style="font-size:clamp(28px,3.8vw,44px);line-height:1.1;margin:10px 0 24px">${apps.map((a) => esc(a.name)).join(` <i class="muted">vs</i> `)}</h1>
    <div class="cmp-wrap"><table class="cmp"><thead><tr><th></th>${apps.map((a) => `<th><div class="cmp-head">${iconHTML(a)}<a href="#app-${a.id}" style="text-decoration:none"><strong>${esc(a.name)}</strong></a><span class="muted" style="font-size:12.5px">${esc(a.owner)}</span><div style="display:flex;gap:6px;flex-wrap:wrap;justify-content:center"><button class="btn btn-dark btn-sm" data-get="${a.id}">Get</button><button class="btn btn-line btn-sm" data-compare="${a.id}">Remove</button></div></div></th>`).join("")}</tr></thead>
    <tbody>${rows.map(([k, vals, win]) => `<tr><td>${k}</td>${vals.map((v, i) => `<td class="${win && win[i] ? "win" : ""}">${v}</td>`).join("")}</tr>`).join("")}</tbody></table></div>
    <p class="muted" style="font-size:13px;margin-top:14px">Highlighted cells are the best value in that row. Scores come from public evidence. <a href="#trust">How trust works</a>.</p></div>`;
  $$("[data-compare]").forEach((b) => (b.textContent = "Remove"));
}

/* ---------- download picking ---------- */
function rankFile(x, os) {
  let s = 0;
  if (os === "windows") {
    s += x.type === "installer" ? 30 : 10;
    if (/\.exe$/i.test(x.name) && /setup|install/i.test(x.name)) s += 6;
    if (/\.msi$/i.test(x.name)) s += 4;
    if (/\.msix|\.appx/i.test(x.name)) s -= 4;
    s += x.arch === "x64" ? 8 : x.arch == null ? 6 : x.arch === "arm64" ? 1 : 0;
  } else if (os === "linux") {
    s += /\.appimage$/i.test(x.name) ? 30 : /\.deb$/i.test(x.name) ? 26 : /\.rpm$/i.test(x.name) ? 22 : /flatpak/i.test(x.name) ? 20 : 10;
    s += x.arch === "x64" ? 8 : x.arch == null ? 6 : 1;
  } else {
    s += /\.dmg$/i.test(x.name) ? 30 : /\.pkg$/i.test(x.name) ? 24 : 12;
    s += x.arch === "universal" ? 10 : x.arch === "arm64" ? 8 : x.arch == null ? 7 : 3;
  }
  if (/unsigned|[-_.]cli[-_.]|debug|symbols|nightly/i.test(x.name)) s -= 25;
  return s + Math.log10((x.downloads || 0) + 1);
}
function fileLabel(x) {
  const ext = (x.name.match(/\.(exe|msi|msixbundle|msix|appxbundle|appx|dmg|pkg|appimage|deb|rpm|flatpakref|flatpak|snap|pkg\.tar\.zst|zip|7z|tar\.gz|tar\.xz|tar\.bz2|tgz)$/i) || [, "file"])[1].toLowerCase();
  const kind = x.type === "portable" ? "Portable" : x.type === "archive" ? "Archive" : "Installer";
  const arch = { x64: "64-bit Intel/AMD", arm64: x.os === "mac" ? "Apple Silicon" : "ARM64", arm32: "ARM 32-bit", x86: "32-bit", universal: "Universal" }[x.arch] || "";
  return { ext: "." + ext, kind, arch };
}
const preferredOS = (a) => (S.os !== "all" && a.platforms.includes(S.os) ? S.os : detectOS() !== "all" && a.platforms.includes(detectOS()) ? detectOS() : a.platforms[0]);

/* ---------- install sheet ---------- */
async function openInstall(a) {
  if (!a) return;
  const ov = overlay(`<div class="sheet" role="dialog" aria-modal="true" aria-label="Install ${esc(a.name)}"><div class="sheet-band">${blobs(a)}</div><div class="sheet-body"><div class="skel" style="height:300px"></div></div></div>`);
  const d = (await detail(a)) || { files: [], pros: [], cons: [] };
  if (!ov.isConnected) return;
  const os = preferredOS(a);
  const files = (d.files || []).filter((f) => !/dsym|dbgsym/i.test(f.name));
  const mine = files.filter((f) => f.os === os).sort((x, y) => rankFile(y, os) - rankFile(x, os));
  const rest = files.filter((f) => f.os !== os).sort((x, y) => rankFile(y, x.os) - rankFile(x, y.os));
  const all = [...mine, ...rest];
  const headN = mine.length ? Math.min(mine.length, 3) : Math.min(all.length, 3);
  const risky = a.level === "caution" || a.level === "low";
  const g = S.reviews.get(a.id);
  const cmds = Object.entries(a.install || {});
  const fileRow = (f, i) => { const L = fileLabel(f); return `<label class="file"><input type="radio" name="dlf" value="${i}" ${i === 0 ? "checked" : ""}><span><span class="fn">${OSNAME[f.os]} · ${L.kind}${L.arch ? " · " + esc(L.arch) : ""}</span><span class="fm">${esc(f.name)}</span></span><span class="muted num" style="font-size:12px">${bytes(f.size)}</span></label>`; };
  $(".sheet", ov).innerHTML = `
    <button class="sheet-close" data-close aria-label="Close">×</button>
    <div class="sheet-band">${blobs(a)}<span class="glass">${MARK(42)}</span><span class="dots"><i></i><i></i><i></i></span><span class="glass">${iconHTML(a)}</span></div>
    <div class="sheet-body">
      <h2>Install ${esc(a.name)}</h2>
      <div class="dev">Developed by ${esc(a.owner)}</div>
      <div class="sheet-card">
        <div class="top"><div><strong>GitHub</strong><div class="muted" style="font-size:13.5px;overflow-wrap:anywhere">github.com/${esc(a.repo)}</div></div><span class="chip">${esc(S.meta.categories.find((c) => c.id === a.cat)?.name || "")}</span></div>
        <h4>About</h4><p>${esc(a.desc)}</p>
        <h4>Trust</h4>
        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">${trustPill(a, true)}${g ? `<span style="font-size:13px">${starsHTML(g)}</span>` : ""}${g?.flags.suspicious ? `<span class="flag-pill flag-suspicious">${g.flags.suspicious} flagged suspicious</span>` : ""}</div>
        <p style="margin-top:8px">${esc(LEVELS[a.level].advice)}</p>
        ${risky && d.cons?.length ? `<ul class="signals">${d.cons.slice(0, 4).map((c) => `<li><span class="warn">!</span><span>${esc(c)}</span></li>`).join("")}</ul>` : ""}
      </div>
      ${all.length ? `<div class="sheet-card"><div class="top"><strong>Choose a file</strong><span class="muted" style="font-size:12.5px">${esc(d.release?.tag || a.version || "")}</span></div>
        <div class="files">${all.slice(0, headN).map((f, i) => fileRow(f, i)).join("")}</div>
        ${all.length > headN ? `<details style="margin-top:8px"><summary style="cursor:pointer;font-size:13px;color:var(--muted)">More files (${all.length - headN})</summary><div class="files">${all.slice(headN).map((f, j) => fileRow(f, headN + j)).join("")}</div></details>` : ""}
      </div>` : ""}
      ${cmds.length ? `<div class="sheet-card"><strong>${all.length ? "Or install with a command" : "Install with a command"}</strong>${cmds.map(([k, c]) => `<div class="eyebrow caps" style="margin-top:12px">${CMDLABEL[k] || k}</div><div class="cmd"><code>${esc(c)}</code><button class="copy" data-copy="${esc(c)}">Copy</button></div>`).join("")}</div>` : ""}
      ${risky && all.length ? `<label class="fopt" style="margin:14px 0 0;font-size:13px"><input type="checkbox" id="ack"> I've read the warnings and want to download anyway</label>` : ""}
      ${all.length ? `<a class="btn btn-dark big" id="dl-go" target="_blank" rel="noopener" href="#">${DL}<span id="dl-label">Download</span></a>${a.official ? `<a class="btn btn-line big" style="margin-top:8px" href="${esc(a.official)}" target="_blank" rel="noopener">Official download page</a>` : ""}`
        : a.official ? `<a class="btn btn-dark big" href="${esc(a.official)}" target="_blank" rel="noopener">${DL}<span>Download from ${esc(new URL(a.official).hostname.replace(/^www\./, ""))}</span></a>`
        : `<a class="btn btn-line big" href="https://github.com/${esc(a.repo)}" target="_blank" rel="noopener">Open the project on GitHub</a>`}
      ${all.length ? '<div class="foot" id="dl-digest" aria-live="polite"></div>' : ""}
      <div class="foot">${!all.length && a.official ? `Downloads come from the project's official website. OpenShelf never hosts or changes files.` : `Downloads come straight from github.com/${esc(a.repo)}. Check the upstream release notes for verification details.`}</div>
    </div>`;
  const go = $("#dl-go", ov);
  const sync = () => {
    if (!go) return;
    const f = all[+($('input[name="dlf"]:checked', ov)?.value || 0)]; const L = fileLabel(f);
    go.href = f.url; $("#dl-label", ov).textContent = `Download ${L.ext}${f.size ? " · " + bytes(f.size) : ""}`;
    const digest = $("#dl-digest", ov);
    if (digest) {
      digest.style.overflowWrap = "anywhere";
      digest.textContent = f.sha256_source === "release_notes" && /^[a-f0-9]{64}$/.test(f.sha256)
        ? "SHA-256 (project release notes): " + f.sha256
        : "OpenShelf did not find an exact SHA-256 for this file.";
    }
    const blocked = risky && !$("#ack", ov)?.checked;
    go.style.opacity = blocked ? ".4" : ""; go.style.pointerEvents = blocked ? "none" : ""; go.setAttribute("aria-disabled", String(blocked));
  };
  $$('input[name="dlf"]', ov).forEach((r) => r.addEventListener("change", sync));
  $("#ack", ov)?.addEventListener("change", sync);
  go?.addEventListener("click", () => setTimeout(() => toast("Download started from GitHub"), 50));
  $$("[data-copy]", ov).forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, b)));
  sync();
}

/* ---------- app page ---------- */
let currentApp = null;
async function viewApp(id) {
  const a = S.byId.get(id);
  if (!a) { $("#view").innerHTML = `<div class="wrap prose"><div class="eyebrow">not found</div><h1>This app isn't on the shelf</h1><p>It may have been removed from the catalog. <a href="#browse">Browse all apps</a>.</p></div>`; return; }
  currentApp = id;
  setTitle(`${a.name}: free download for ${a.platforms.map((p) => OSNAME[p]).join(", ")}, trust score ${a.trust}`);
  const cat = S.meta.categories.find((c) => c.id === a.cat);
  const g = S.reviews.get(a.id);
  $("#view").innerHTML = `<div class="wrap">
    <section class="app-hero">
      <div class="app-band">${blobs(a, true)}</div>
      <div class="app-hero-body">
        ${iconHTML(a)}
        <div style="min-width:0"><div class="eyebrow"><a href="#cat-${a.cat}" style="text-decoration:none">${esc(cat?.name?.toLowerCase())}</a></div><h1 style="margin-top:6px">${esc(a.name)}</h1><div class="by">by <a href="https://github.com/${esc(a.owner)}" target="_blank" rel="noopener">${esc(a.owner)}</a>${a.ownerType === "Organization" ? " · organization" : ""}</div></div>
        <div class="acts"><button class="btn btn-dark" data-get="${a.id}">${DL} Get</button>${saveBtn(a, true)}<button class="btn btn-line" data-compare="${a.id}" aria-pressed="${S.compare.includes(a.id)}">${S.compare.includes(a.id) ? "✓ Comparing" : "Compare"}</button><a class="btn btn-line" href="https://github.com/${esc(a.repo)}" target="_blank" rel="noopener">Source</a></div>
      </div>
      <div class="app-sub">${trustPill(a, true)}<span data-rating="${a.id}">${starsHTML(g)}</span><span class="sep"></span>
        <span><strong>${compact(a.stars)}</strong> stars</span><span><strong>${compact(a.downloads)}</strong> downloads</span>${a.committers ? `<span><strong>${compact(a.committers)}</strong> contributors</span>` : ""}<span class="sep"></span>
        <span>${a.platforms.map((p) => OSNAME[p]).join(" · ")}</span>${a.version ? `<span>${esc(a.version.slice(0, 20))}${a.released ? " · " + ago(a.released) : ""}</span>` : ""}<span>${esc(a.license === "NOASSERTION" ? "Custom license" : a.license || "")}</span>
        ${a.archived ? `<span class="flag-pill flag-suspicious">Archived</span>` : ""}
      </div>
    </section>
    ${Saved.isFresh(a.id) ? `<div class="search-note fresh-note"><span class="badge-new">New version</span><span>${esc(a.name)} went from <strong>${verLabel(Saved.all()[a.id].seen) || "—"}</strong> to <strong>${verLabel(a.version)}</strong> since you last looked.</span><button class="btn btn-line btn-sm" data-goto="release">What changed</button></div>` : ""}
    <p class="app-desc">${esc(a.desc)}</p>
    ${a._alt.length ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:12px">${a._alt.map((n) => `<a class="chip" href="#alt-${slug(n)}">Alternative to ${esc(n)}</a>`).join("")}</div>` : ""}
    <div id="gallery"></div>
    <div class="app-grid">
      <div style="min-width:0">
        <div class="tabs" role="tablist">${[["overview", "Overview"], ["trust", "Trust report"], ["reviews", `Reviews<span class="count" id="rv-count">${g?.n || ""}</span>`], ["release", "Versions"], ["details", "Details"]].map(([k, l], i) => `<button role="tab" data-tab="${k}" aria-selected="${i === 0}">${l}</button>`).join("")}</div>
        <div id="tab-body"><div class="skel" style="height:400px"></div></div>
      </div>
      <aside class="rail" id="rail">${railHTML(a, null)}</aside>
    </div></div>`;
  const d = (await detail(a)) || { pros: [], cons: [], files: [], shots: [] };
  if (currentApp !== id || currentKey() !== "app-" + id) return;
  $("#rail").innerHTML = railHTML(a, d); bindRail();
  if (d.shots?.length) {
    $("#gallery").innerHTML = `<div class="gallery">${d.shots.map((s, i) => `<button data-shot="${i}" aria-label="Open screenshot ${i + 1}"><img alt="Screenshot ${i + 1} of ${esc(a.name)}" src="${s}"></button>`).join("")}</div>`;
    $$("[data-shot]").forEach((b) => b.addEventListener("click", () => overlay(`<div class="lightbox" data-close><img alt="" src="${d.shots[+b.dataset.shot]}"></div>`)));
  }
  const tabs = { overview: () => overviewHTML(a, d), trust: () => trustHTML(a, d), reviews: () => `<div id="reviews-box" data-app="${a.id}"></div>`, release: () => versionsHTML(a, d), details: () => detailsHTML(a, d) };
  const show = (k) => {
    $$("[data-tab]").forEach((t) => t.setAttribute("aria-selected", String(t.dataset.tab === k)));
    $("#tab-body").innerHTML = tabs[k]();
    if (k === "reviews") renderReviews($("#reviews-box"), a.id);
    if (k === "overview") fixReadme(a, d);
  };
  $$("[data-tab]").forEach((t) => t.addEventListener("click", () => show(t.dataset.tab)));
  $$(".fresh-note [data-goto]").forEach((b) => b.addEventListener("click", () => { show("release"); $(".tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
  show(Saved.isFresh(a.id) && S.openVersions ? "release" : "overview");
  S.openVersions = false;
  setTimeout(() => { if (currentApp === id) Saved.seen(id); }, 1500);    // you've now seen this version
}
function similarApps(a, n = 6) {
  const tp = new Set(a.topics || []);
  return S.apps.filter((x) => x !== a && fitsOS(x)).map((x) => {
    let s = x.cat === a.cat ? 3 : 0;
    for (const t of x.topics || []) if (tp.has(t) && !/^(windows|macos|linux|desktop|app|electron|cross-platform|open-source|opensource|gui|tauri|rust|typescript|react)$/.test(t)) s += 2;
    for (const n2 of x._alt) if (a._alt.includes(n2)) s += 4;
    return [s + Math.log10(x.stars + 1) * 0.6 + x.trust / 50, x];
  }).filter((x) => x[0] > 6).sort((p, q) => q[0] - p[0]).slice(0, n).map((x) => x[1]);
}
function railHTML(a, d) {
  const lv = LEVELS[a.level];
  const sim = similarApps(a);
  const cmds = Object.entries(a.install || {});
  const integ = d?.release?.integrity || {};
  const yes = (v) => (v ? `<span style="color:var(--t-high)">Yes</span>` : `<span class="muted">No</span>`);
  return `<div class="panel">
      <div class="trust-mini">${dial(a.trust, a.level, 66)}<div><h3>${lv.label}</h3><p>Trust score ${a.trust} of 100</p></div></div>
      <div class="advice ${a.level}">${esc(lv.advice)}</div>
      ${d ? `<ul class="signals">${d.pros.slice(0, 3).map((p) => `<li><span class="ok">✓</span><span>${esc(p)}</span></li>`).join("")}${d.cons.slice(0, 2).map((p) => `<li><span class="warn">!</span><span>${esc(p)}</span></li>`).join("")}</ul>` : `<div class="skel" style="margin-top:14px"></div>`}
      <button class="btn btn-line btn-sm" style="width:100%;margin-top:16px" data-goto="trust">Read the full trust report</button>
    </div>
    ${cmds.length ? `<div class="panel"><h3>Install from the terminal</h3>${cmds.map(([k, c]) => `<div class="eyebrow caps" style="margin-top:12px">${CMDLABEL[k] || k}</div><div class="cmd"><code>${esc(c)}</code><button class="copy" data-copy="${esc(c)}">Copy</button></div>`).join("")}</div>` : ""}
    <div class="panel"><h3 style="margin-bottom:8px">At a glance</h3><table class="kv"><tbody>
      <tr><td>Platforms</td><td>${a.platforms.map((p) => OSNAME[p]).join(", ")}</td></tr>
      <tr><td>License</td><td>${esc(a.licenseName || a.license)}</td></tr>
      <tr><td>Created</td><td>${year(a.created)}</td></tr>
      <tr><td>Last code change</td><td>${ago(a.pushed)}</td></tr>
      ${d ? `<tr><td>Releases</td><td>${d.releaseCount ?? "–"}${d.releaseCount >= 25 ? "+" : ""}</td></tr>
      <tr><td>Checksum evidence</td><td>${integ.checksums ? "Found" : "Not found"}</td></tr><tr><td>Signed files</td><td>${yes(integ.signatures)}</td></tr>` : ""}
      <tr><td>OpenSSF Scorecard</td><td>${a.scorecard != null ? a.scorecard + " / 10" : "Not scanned"}</td></tr>
    </tbody></table></div>
    ${sim.length ? `<div class="panel"><h3>Similar apps</h3><div class="similar">${sim.map((x) => `<a class="row" href="#app-${x.id}">${iconHTML(x)}<div><strong>${esc(x.name)}</strong><span class="d">${esc(x.desc)}</span></div>${trustPill(x)}</a>`).join("")}</div></div>` : ""}`;
}
function bindRail() {
  $$("#rail [data-copy]").forEach((b) => b.addEventListener("click", () => copy(b.dataset.copy, b)));
  $$("#rail [data-goto]").forEach((b) => b.addEventListener("click", () => { $(`[data-tab="${b.dataset.goto}"]`)?.click(); $(".tabs")?.scrollIntoView({ behavior: "smooth", block: "start" }); }));
}
function dial(score, level, size = 64) {
  const r = size / 2 - 5, c = 2 * Math.PI * r, off = c * (1 - score / 100);
  return `<svg class="dial" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Trust score ${score} of 100" style="flex:none">
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--surface-2)" stroke-width="5"/>
    <circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="var(--t-${level})" stroke-width="5" stroke-linecap="round" stroke-dasharray="${c}" stroke-dashoffset="${off}" transform="rotate(-90 ${size / 2} ${size / 2})"/>
    <text x="50%" y="54%" text-anchor="middle" dominant-baseline="middle" fill="var(--ink)" font-size="${size * 0.4}">${score}</text></svg>`;
}

/* ---------- tabs ---------- */
const looksRST = (t) => /^\.\. (image|code|note|figure)::|^[=\-~^]{4,}\s*$/m.test(t) && !/^#{1,3} /m.test(t);
function rstToMd(t) {
  const out = []; const lines = t.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], n = lines[i + 1] || "";
    if (/^\.\. /.test(l)) { while (/^\s+\S/.test(lines[i + 1] || "")) i++; continue; }
    if (/^[=\-~^*#]{3,}\s*$/.test(l) && /^[=\-~^*#]{3,}\s*$/.test(lines[i + 2] || "")) continue;
    if (l.trim() && /^([=\-~^*#])\1{2,}\s*$/.test(n) && n.trim().length >= l.trim().length - 2) { out.push((n[0] === "=" ? "## " : "### ") + l.trim().replace(/<https?:[^>]+>/g, "")); i++; continue; }
    out.push(l.replace(/`([^`<]+?)\s*<(https?:[^>]+)>`_+/g, "[$1]($2)").replace(/``([^`]+)``/g, "`$1`"));
  }
  return out.join("\n").replace(/::\s*$/gm, ":");
}
function overviewHTML(a, d) {
  if (!d.readme) return `<div class="empty"><h3>No README</h3><p>This project doesn't have one. <a href="https://github.com/${esc(a.repo)}" target="_blank" rel="noopener">Open it on GitHub</a>.</p></div>`;
  let html = "";
  try { html = DOMPurify.sanitize(marked.parse(looksRST(d.readme) ? rstToMd(d.readme) : d.readme, { gfm: true }), { FORBID_TAGS: ["style", "form", "input", "iframe"], FORBID_ATTR: ["style"] }); }
  catch { html = `<pre>${esc(d.readme)}</pre>`; }
  return `<div class="note"><span>README written by the project, from <span class="mono">${esc(a.repo)}</span>.</span><a href="https://github.com/${esc(a.repo)}#readme" target="_blank" rel="noopener">Open on GitHub</a></div>
    <div class="md-wrap" id="md-wrap"><article class="md" id="readme">${html}</article></div>
    <button class="btn btn-line" id="md-more" hidden style="margin-top:14px">Show the full README</button>`;
}
function fixReadme(a, d) {
  const root = $("#readme"); if (!root) return;
  const br = d.branch || "HEAD";
  root.querySelectorAll("a[href]").forEach((el) => {
    const h = el.getAttribute("href");
    if (h.startsWith("#")) { el.removeAttribute("href"); return; }
    if (!/^[a-z]+:/i.test(h)) el.href = `https://github.com/${a.repo}/blob/${br}/${h.replace(/^\.?\//, "")}`;
    el.target = "_blank"; el.rel = "noopener";
  });
  root.querySelectorAll("img").forEach((img) => {
    const s = img.getAttribute("src") || "";
    if (!/^(https?:|data:)/i.test(s)) img.src = `https://raw.githubusercontent.com/${a.repo}/${br}/${s.replace(/^\.?\//, "")}`;
    else img.src = s.replace(/github\.com\/([^/]+)\/([^/]+)\/(blob|raw)\//, "raw.githubusercontent.com/$1/$2/");
    img.loading = "lazy";
    img.addEventListener("error", () => img.remove(), { once: true });
  });
  requestAnimationFrame(() => {
    const wrap = $("#md-wrap"), more = $("#md-more");
    if (wrap && more && root.scrollHeight > 1400) { wrap.classList.add("clamped"); more.hidden = false; more.addEventListener("click", () => { wrap.classList.remove("clamped"); more.hidden = true; }); }
  });
}
function trustHTML(a, d) {
  const lv = LEVELS[a.level];
  const checks = d.scorecard?.checks || [];
  const sp = (s) => { const v = s == null || s < 0 ? null : s; const c = v == null ? "var(--surface-2)" : v >= 8 ? "var(--t-high-soft)" : v >= 5 ? "var(--t-good-soft)" : v >= 3 ? "var(--t-caution-soft)" : "var(--t-low-soft)"; return `<span class="score-pill" style="background:${c}">${v == null ? "n/a" : v + "/10"}</span>`; };
  const tips = [];
  if (a.platforms.includes("windows")) tips.push(`<li><span><strong>Windows:</strong> if SmartScreen says “Windows protected your PC”, the file isn't code-signed. That's common for open-source apps. Choose “Run anyway” only if the score and reviews look right.</span></li>`);
  if (a.platforms.includes("mac")) tips.push(`<li><span><strong>Mac:</strong> if macOS says the app “can't be opened” or “is damaged”, Apple hasn't notarized it. Open System Settings › Privacy &amp; Security and choose “Open Anyway” only if you trust the project.</span></li>`);
  return `<div class="stack">
    <div class="panel"><div class="trust-mini">${dial(a.trust, a.level, 96)}<div><div class="eyebrow">trust score</div><h3 style="font-size:27px;margin-top:4px">${lv.label}</h3><p style="font-size:14px;max-width:52ch">${esc(lv.advice)}</p></div></div></div>
    <div class="panel"><h3 class="serif">How the score adds up</h3><div class="bars">
      ${PARTS.map(([k, l, max, help]) => { const v = a.parts?.[k] ?? 0; const r = v / max; return `<div class="bar-row"><strong style="font-weight:500">${l}</strong><div class="track"><div class="fill" style="width:${r * 100}%;background:var(--t-${r >= .75 ? "high" : r >= .55 ? "good" : r >= .35 ? "caution" : "low"})"></div></div><span class="num muted">${Math.round(v)} / ${max}</span><small>${help}</small></div>`; }).join("")}
    </div></div>
    <div class="panel pc">
      <div><h3 class="serif">Reasons to trust it</h3><ul class="signals">${d.pros.length ? d.pros.map((p) => `<li><span class="ok">✓</span><span>${esc(p)}</span></li>`).join("") : `<li><span></span><span class="muted">No strong positive signals found.</span></li>`}</ul></div>
      <div><h3 class="serif">Things to watch</h3><ul class="signals">${d.cons.length ? d.cons.map((p) => `<li><span class="warn">!</span><span>${esc(p)}</span></li>`).join("") : `<li><span></span><span class="muted">No warning signs found.</span></li>`}</ul></div>
    </div>
    ${checks.length ? `<div class="panel"><h3 class="serif">OpenSSF Scorecard</h3><p class="muted" style="margin:4px 0 10px;font-size:13px">Automated security review by the Open Source Security Foundation, ${esc(d.scorecard.date || "")}. Overall ${d.scorecard.score}/10.</p>
      <div style="overflow-x:auto"><table class="checks"><tbody>${checks.map((c) => `<tr><td>${esc(c.name.replace(/-/g, " "))}</td><td>${sp(c.score)}</td><td class="muted">${esc(c.reason || "")}</td></tr>`).join("")}</tbody></table></div>
      <p style="font-size:13px;margin:12px 0 0"><a href="https://scorecard.dev/viewer/?uri=github.com/${esc(a.repo)}" target="_blank" rel="noopener">See the full Scorecard report</a></p></div>`
      : `<div class="panel"><h3 class="serif">OpenSSF Scorecard</h3><p class="muted" style="font-size:14px;margin:6px 0 0">This project hasn't been scanned by the OpenSSF Scorecard yet, so its security practices are unverified. The security part of the score stays low until a report exists.</p></div>`}
    <div class="panel"><h3 class="serif">Before you install</h3><ol class="numbered">
      <li><span>Download only from the Get button on this page or the project's GitHub releases. Avoid mirrors and “cracked” sites.</span></li>
      ${d.release?.integrity?.checksums ? `<li><span>Checksum evidence was found. If the project lists a SHA-256 for your exact file, compare it with:<div class="cmd"><code>${a.platforms.includes("windows") ? "certutil -hashfile FILE SHA256" : "shasum -a 256 FILE"}</code></div></span></li>` : `<li><span>OpenShelf did not find checksum evidence in the release data it checked. The project may publish it elsewhere.</span></li>`}
      ${tips.join("")}
      <li><span>Check the reviews. If other people report something suspicious, don't install it.</span></li>
    </ol></div>
    <p class="muted" style="font-size:13px;margin:0">The score is built from public evidence. Nobody at OpenShelf has audited this code. <a href="#trust">How trust works</a>.</p>
  </div>`;
}
function versionsHTML(a, d) {
  const vs = versionsOf(a, d);
  const seenLog = d.seen || [];
  const mark = Saved.all()[a.id]?.seen;
  const offsite = a.official ? `<p style="margin:14px 0 0;font-size:13.5px">${esc(a.name)} publishes its releases on <a href="${esc(a.official)}" target="_blank" rel="noopener">its official website</a>.</p>` : "";
  if (!vs.length) {
    return `<div class="panel"><h3 class="serif">Versions</h3>
      ${a.version ? `<p>Current version: <strong class="mono">${verLabel(a.version)}</strong>${a.install?.brew || a.install?.scoop ? " (from Homebrew / Scoop)" : ""}.</p>` : `<p class="muted">This project hasn't published a versioned release on GitHub.</p>`}
      ${seenLog.length ? `<h4 class="eyebrow caps" style="margin-top:14px">Versions seen by OpenShelf</h4><ul class="ver-seen">${seenLog.map(([v, dte]) => `<li><span class="mono">${verLabel(v)}</span><span class="muted">first seen ${ago(dte + "T12:00:00Z")}</span></li>`).join("")}</ul>` : ""}
      ${offsite || `<p style="margin:14px 0 0"><a href="https://github.com/${esc(a.repo)}/releases" target="_blank" rel="noopener">Releases on GitHub</a></p>`}</div>`;
  }
  const sinceIdx = mark && Saved.isFresh(a.id) ? vs.findIndex((v) => v.tag === mark) : -1;
  return `<div class="stack">
    <div class="panel ver-head"><div><h3 class="serif">Version history</h3><p class="muted" style="margin:4px 0 0;font-size:13.5px">The latest ${vs.length} releases and what changed in each, from the project's GitHub releases. OpenShelf checks for new versions every day.</p></div>${saveBtn(a, true)}</div>
    <div class="timeline">${vs.map((v, i) => `<details class="ver" ${i === 0 || (sinceIdx > 0 && i < sinceIdx) ? "open" : ""}>
      <summary><span class="dot ${v.pre ? "pre" : i === 0 ? "now" : ""}"></span><span class="ver-tag mono">${verLabel(v.tag)}</span>${v.name && v.name !== v.tag && v.name.length < 60 ? `<span class="ver-name">${esc(v.name)}</span>` : ""}
        ${v.tag === a.version ? `<span class="chip" style="color:var(--t-high)">Current</span>` : ""}${v.pre ? `<span class="chip">Pre-release</span>` : ""}${sinceIdx > 0 && i < sinceIdx ? `<span class="badge-new">New for you</span>` : ""}<span class="muted ver-date">${v.date ? ago(v.date) : ""}</span></summary>
      <article class="md">${v.notes ? mdHTML(v.notes) : `<p class="muted">No notes for this release.</p>`}</article></details>`).join("")}</div>
    <p style="margin:0;font-size:13.5px"><a href="https://github.com/${esc(a.repo)}/releases" target="_blank" rel="noopener">All releases on GitHub</a>${a.official ? ` · <a href="${esc(a.official)}" target="_blank" rel="noopener">Official download page</a>` : ""}</p>
  </div>`;
}
function detailsHTML(a, d) {
  const rows = [
    ["Repository", `<a href="https://github.com/${esc(a.repo)}" target="_blank" rel="noopener">github.com/${esc(a.repo)}</a>`],
    ["Maintainer", `${esc(a.owner)} ${a.ownerType ? `<span class="muted">(${a.ownerType === "Organization" ? "organization" : "individual"})</span>` : ""}`],
    ["Homepage", a.homepage && /^https?:\/\//.test(a.homepage) ? `<a href="${esc(a.homepage)}" target="_blank" rel="noopener">${esc(a.homepage.replace(/^https?:\/\//, ""))}</a>` : "–"],
    ["License", esc(a.licenseName || a.license)],
    ["Language", esc(a.lang || "–")],
    ["Topics", (a.topics || []).map((t) => `<span class="chip">${esc(t)}</span>`).join(" ") || "–"],
    ["Stars / forks", `${nf.format(a.stars)} / ${nf.format(a.forks || 0)}`],
    ["Open issues", nf.format(a.issues || 0)],
    ["Contributors", a.committers ? nf.format(a.committers) : "–"],
    ["Downloads", nf.format(a.downloads || 0) + " <span class='muted'>(recent GitHub releases)</span>"],
    ["Created", year(a.created)],
    ["Last code change", ago(a.pushed)],
    ["Homebrew", d.brew ? `<span class="mono">${esc(d.brew.token)}</span>${d.brew.auto_updates ? " · updates itself" : ""}` : "Not listed"],
    ["Scoop", d.scoop ? `<span class="mono">extras/${esc(d.scoop.name)}</span>` : "Not listed"],
    ["Found via", a.sources.map((s) => ({ brew: "Homebrew", scoop: "Scoop", search: "GitHub search" }[s])).join(", ")],
  ];
  return `<div class="panel"><table class="checks"><tbody>${rows.map(([k, v]) => `<tr><td style="color:var(--muted);font-weight:400">${k}</td><td style="overflow-wrap:anywhere">${v}</td></tr>`).join("")}</tbody></table></div>`;
}

/* ---------- reviews: one interface, two backends ---------- */
function rid() { const b = new Uint8Array(18); crypto.getRandomValues(b); return [...b].map((x) => x.toString(16).padStart(2, "0")).join(""); }
const Backends = {
  async artifact() {
    if (!window.claude?.use) return null;
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    if (!db) return null;
    let me = null; try { me = user ? await user.id() : null; } catch {}
    let myItems = {};
    return {
      kind: "artifact", canWrite: !!me, needsName: false,
      subscribe(onRows, onErr) {
        const timer = setTimeout(() => onErr("Reviews can't be reached right now."), 10000);
        db.collection("reviews").onSnapshot((snap) => {
          const rows = [];
          for (const doc of snap.docs) {
            const items = doc.data()?.items || {};
            if (doc.id === me) myItems = items;
            for (const [app, r] of Object.entries(items)) if (r && r.r >= 1 && r.r <= 5) rows.push({ app, r: r.r, t: r.t || "", f: r.f, os: r.os, ts: r.ts, uid: doc.id, mine: doc.id === me });
          }
          if (!snap.metadata.fromCache) clearTimeout(timer);
          onRows(rows);
        }, (e) => { clearTimeout(timer); onErr("Reviews are unavailable (" + (e.code || "error") + ")."); });
      },
      async names(uids) { if (!user) return {}; try { const p = await user.profiles(uids); return Object.fromEntries(Object.entries(p).map(([k, v]) => [k, v?.name || ""])); } catch { return {}; } },
      async save(app, e) { const items = { ...myItems, [app]: { r: e.r, t: e.t, f: e.f, os: e.os, ts: Date.now() } }; await db.doc("reviews/" + me).set({ items }); myItems = items; },
      async remove(app) { const items = { ...myItems }; delete items[app]; await db.doc("reviews/" + me).set({ items }); myItems = items; },
    };
  },
  async supabase() {
    const sb = CFG.supabase; if (!sb?.url) return null;
    let secret = store.get("rk", null); if (!secret) { secret = rid(); store.set("rk", secret); }
    const rpc = async (fn, body) => {
      const r = await fetch(`${sb.url}/rest/v1/rpc/${fn}`, { method: "POST", headers: { apikey: sb.key, "Content-Type": "application/json" }, body: JSON.stringify(body) });
      if (!r.ok) { let m = ""; try { m = (await r.json()).message; } catch {} throw new Error(m || "HTTP " + r.status); }
      return r.status === 204 ? null : r.json();
    };
    let cb = null;
    const load = async () => { const rows = await rpc("openshelf_list_reviews", { p_secret: secret }); cb?.((rows || []).map((x) => ({ app: x.app_id, r: x.rating, t: x.body || "", f: x.experience, os: x.os, ts: Date.parse(x.updated_at), name: x.author, uid: String(x.id), mine: x.mine }))); };
    return {
      kind: "supabase", canWrite: true, needsName: true,
      subscribe(onRows, onErr) { cb = onRows; load().catch(() => onErr("Reviews can't be reached right now.")); setInterval(() => { if (!document.hidden) load().catch(() => {}); }, 60000); },
      async names() { return {}; },
      async save(app, e) { await rpc("openshelf_upsert_review", { p_secret: secret, p_app: app, p_rating: e.r, p_body: e.t, p_experience: e.f, p_os: e.os, p_author: e.name || "" }); await load(); },
      async remove(app) { await rpc("openshelf_delete_review", { p_secret: secret, p_app: app }); await load(); },
      canReport: true,
      async report(id) { await rpc("openshelf_report_review", { p_secret: secret, p_id: +id }); },
    };
  },
};
async function initReviews() {
  try { S.rv = (await Backends.artifact()) || (await Backends.supabase()); } catch { S.rv = null; }
  if (!S.rv) { rerenderReviews(); return; }
  S.rv.subscribe((rows) => {
    const agg = new Map();
    for (const r of rows) {
      const g = agg.get(r.app) || { sum: 0, n: 0, dist: [0, 0, 0, 0, 0], flags: { works: 0, problems: 0, suspicious: 0 }, list: [] };
      g.sum += r.r; g.n++; g.dist[r.r - 1]++; if (g.flags[r.f] != null) g.flags[r.f]++; g.list.push(r); agg.set(r.app, g);
    }
    for (const g of agg.values()) { g.avg = g.sum / g.n; g.list.sort((x, y) => (y.ts || 0) - (x.ts || 0)); }
    S.reviews = agg; S.rvErr = null; rerenderReviews();
  }, (msg) => { S.rvErr = msg; rerenderReviews(); });
}
function rerenderReviews() {
  $$("[data-rating]").forEach((el) => { el.innerHTML = starsHTML(S.reviews.get(el.dataset.rating)); });
  const box = $("#reviews-box"); if (box) renderReviews(box, box.dataset.app);
  const c = $("#rv-count"); if (c && currentApp) c.textContent = S.reviews.get(currentApp)?.n || "";
}
async function renderReviews(box, appId) {
  const a = S.byId.get(appId), g = S.reviews.get(appId), rv = S.rv;
  const mine = g?.list.find((r) => r.mine);
  if (box.contains(document.activeElement) && document.activeElement.matches("textarea, input[type=text]")) return; // keep a draft in progress
  let form;
  if (!rv) form = `<div class="notice">Reviews aren't available in this view.</div>`;
  else if (!rv.canWrite) form = `<div class="notice">Sign in to write a review.</div>`;
  else form = `<form class="rv-form" id="rv-form">
      <h3 class="serif">${mine ? "Edit your review" : "How did it go?"}</h3>
      <div class="rate" role="radiogroup" aria-label="Your rating">${[1, 2, 3, 4, 5].map((i) => `<button type="button" role="radio" aria-checked="${mine?.r === i}" data-r="${i}" aria-label="${i} star${i > 1 ? "s" : ""}" class="${(mine?.r || 0) >= i ? "on" : ""}">★</button>`).join("")}</div>
      <div class="seg2" role="radiogroup" aria-label="Your experience">${[["works", "Works well"], ["problems", "Had problems"], ["suspicious", "Seems suspicious"]].map(([v, l]) => `<label><input type="radio" name="rvf" id="rvf-${v}" value="${v}" ${(mine?.f || "works") === v ? "checked" : ""}>${l}</label>`).join("")}</div>
      <textarea id="rv-text" maxlength="1500" placeholder="What did you use it for? Did it install cleanly? Anything others should know?"></textarea>
      <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap">
        ${rv.needsName ? `<input type="text" id="rv-name" maxlength="40" placeholder="Your name (optional)" value="${esc(store.get("rname", ""))}" aria-label="Your name">` : ""}
        <select id="rv-os" aria-label="Your system"><option value="windows">On Windows</option><option value="mac">On Mac</option></select>
        <button class="btn btn-dark btn-sm" type="submit">${mine ? "Update review" : "Post review"}</button>
        ${mine ? `<button class="btn btn-line btn-sm" type="button" id="rv-del">Delete</button>` : ""}
        <span class="muted" id="rv-msg" style="font-size:13px"></span>
      </div></form>`;
  let names = {};
  if (g && rv) { const need = g.list.filter((r) => !r.name).map((r) => r.uid); if (need.length) names = await rv.names([...new Set(need)]); }
  box.innerHTML = `<div class="stack">
    ${g ? `<div class="panel rv-sum"><div><div class="rv-big num">${g.avg.toFixed(1)}</div><div class="stars-i" style="font-size:16px">${"★".repeat(Math.round(g.avg))}<span style="color:var(--line-strong)">${"★".repeat(5 - Math.round(g.avg))}</span></div><div class="muted" style="font-size:12.5px">${g.n} review${g.n > 1 ? "s" : ""}</div></div><div class="rv-dist">${[5, 4, 3, 2, 1].map((s) => `<div><span>${s}</span><div class="track"><div class="fill" style="width:${(g.dist[s - 1] / g.n) * 100}%"></div></div><span class="muted num">${g.dist[s - 1]}</span></div>`).join("")}</div></div>` : ""}
    <div class="panel">${form}</div>
    <div class="panel"><h3 class="serif">${g ? "What people say" : "No reviews yet"}</h3>
      ${S.rvErr ? `<p class="notice" style="margin-top:10px">${esc(S.rvErr)}</p>` : ""}
      ${g ? g.list.map((r) => `<div class="review"><header><strong></strong><span class="stars-i"></span><span class="flag-pill"></span><span class="muted meta"></span>${rv?.canReport && !r.mine ? `<button class="rv-report" data-report="${esc(r.uid)}">Report</button>` : ""}</header><p></p></div>`).join("") : `<p class="muted" style="font-size:14px;margin:6px 0 0">Be the first to say how ${esc(a.name)} worked for you. Reviews help others judge whether an app is safe, and “Seems suspicious” reports show up in download warnings.</p>`}
    </div></div>`;
  if (g) $$(".review", box).forEach((el, i) => {   // user content goes in via textContent
    const r = g.list[i];
    $("strong", el).textContent = r.name || names[r.uid] || (r.mine ? "You" : "OpenShelf user");
    $(".stars-i", el).textContent = "★".repeat(r.r) + "☆".repeat(5 - r.r);
    const fp = $(".flag-pill", el); fp.className = "flag-pill flag-" + ({ works: "works", problems: "problems", suspicious: "suspicious" }[r.f] || "works"); fp.textContent = { works: "Works well", problems: "Had problems", suspicious: "Seems suspicious" }[r.f] || "";
    $(".meta", el).textContent = `${r.os === "mac" ? "Mac" : "Windows"} · ${r.ts ? ago(new Date(r.ts).toISOString()) : ""}`;
    const p = $("p", el); if (r.t) p.textContent = r.t; else p.remove();
  });
  $$("[data-report]", box).forEach((b) => b.addEventListener("click", async () => {
    b.disabled = true;
    try { await rv.report(b.dataset.report); b.textContent = "Reported"; toast("Thanks. Reviews reported by several people are hidden."); }
    catch { b.disabled = false; toast("Couldn't send the report"); }
  }));
  const f = $("#rv-form", box); if (!f) return;
  $("#rv-text", f).value = mine?.t || "";
  $("#rv-os", f).value = mine?.os || (S.os === "mac" ? "mac" : S.os === "windows" ? "windows" : detectOS() === "mac" ? "mac" : "windows");
  let rating = mine?.r || 0;
  $$("[data-r]", f).forEach((b) => b.addEventListener("click", () => { rating = +b.dataset.r; $$("[data-r]", f).forEach((x) => { x.classList.toggle("on", +x.dataset.r <= rating); x.setAttribute("aria-checked", String(+x.dataset.r === rating)); }); }));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("#rv-msg", f);
    if (!rating) { msg.textContent = "Choose a star rating first."; return; }
    const name = $("#rv-name", f)?.value.trim() || ""; if (rv.needsName) store.set("rname", name);
    msg.textContent = "Saving…"; document.activeElement?.blur();
    try { await rv.save(appId, { r: rating, t: $("#rv-text", f).value.trim().slice(0, 1500), f: $('input[name="rvf"]:checked', f)?.value || "works", os: $("#rv-os", f).value, name }); toast("Review posted"); }
    catch (err) { msg.textContent = /limit/i.test(err.message || "") ? "You've posted a lot of reviews today. Try again tomorrow." : "Couldn't save your review. Try again."; }
  });
  $("#rv-del", f)?.addEventListener("click", async () => { try { await rv.remove(appId); toast("Review deleted"); } catch { toast("Couldn't delete the review"); } });
}

/* ---------- command palette ---------- */
function openPalette(initial = "") {
  const ov = overlay(`<div class="palette" role="dialog" aria-modal="true" aria-label="Search">
    <label class="pal-input">${svg(SEARCH, 20, "var(--faint)")}<input id="pal-q" type="text" placeholder="Ask OpenShelf for an app…" autocomplete="off" value="${esc(initial)}" aria-label="Search apps"><span class="esc">esc</span></label>
    <div class="pal-list" id="pal-list" role="listbox"></div></div>`);
  const input = $("#pal-q", ov), listEl = $("#pal-list", ov);
  let items = [], sel = 0;
  const render = () => {
    const q = input.value.trim(), ql = q.toLowerCase();
    const sec = [];
    if (!q) {
      sec.push(["Popular searches", ["password manager", "screen recorder", "markdown notes", "video player", "clipboard manager", "alternative to Notion"].map((t) => ({ kind: "q", q: t, html: `<span class="gl">${svg(SEARCH, 17, "var(--faint)")}</span><strong>${esc(t)}</strong>` }))]);
      sec.push(["Categories", S.meta.categories.filter((c) => c.count).slice(0, 6).map((c) => ({ kind: "go", href: "#cat-" + c.id, html: `<span class="gl">${svg(CAT[c.id][0], 18, CAT[c.id][1])}</span><strong>${esc(c.name)}</strong><span class="d">${S.apps.filter((a) => a.cat === c.id).length} apps</span>` }))]);
      sec.push(["Do more", [{ kind: "go", href: "#col-trending", html: `<span class="gl">${svg("M3 17l6-6 4 4 8-8M15 7h6v6", 17, "var(--t-high)")}</span><strong>Trending this week</strong><span class="d">Apps gaining stars fastest</span>` }, { kind: "go", href: "#submit", html: `<span class="gl">${svg("M12 5v14M5 12h14", 17, "var(--muted)")}</span><strong>Suggest an app</strong><span class="d">Add a GitHub project to OpenShelf</span>` }]]);
      sec.push(["Collections", COLLECTIONS.slice(0, 4).map((c) => ({ kind: "go", href: "#col-" + c.id, html: `<span class="gl">${svg("M4 6h16M4 12h16M4 18h10", 17, "var(--muted)")}</span><strong>${esc(c.title)}</strong><span class="d">${esc(c.desc)}</span>` }))]);
    } else {
      const P = parseQuery(q);
      const altQ = P.target || P.terms.join(" ");
      const r = smartSearch(q, S.apps.filter((a) => fitsOS(a)));
      const exact = r.note?.type === "alt" ? [[r.note.key, S.alts.get(r.note.key)]] : [];
      const alts = [...exact, ...[...S.alts.entries()].filter(([k, v]) => altQ.length > 1 && k !== r.note?.key && squash(v.name).startsWith(squash(altQ)))].slice(0, 3);
      const apps = r.apps.slice(0, 8);
      if (alts.length) sec.push(["Alternatives", alts.map(([k, v]) => ({ kind: "go", href: "#alt-" + k, html: `<span class="gl">${svg("M7 7h10v10M7 17 17 7", 17, "var(--t-high)")}</span><strong>Alternatives to ${esc(v.name)}</strong><span class="d">${v.apps.length} open-source app${v.apps.length > 1 ? "s" : ""}</span>` }))]);
      if (apps.length) sec.push(["Apps", apps.map((a) => ({ kind: "go", href: "#app-" + a.id, html: `${iconHTML(a)}<strong>${esc(a.name)}</strong><span class="d">${esc(a.desc)}</span>${trustPill(a)}` }))]);
      const cats = S.meta.categories.filter((c) => c.name.toLowerCase().includes(ql)).slice(0, 3);
      if (cats.length) sec.push(["Categories", cats.map((c) => ({ kind: "go", href: "#cat-" + c.id, html: `<span class="gl">${svg(CAT[c.id][0], 18, CAT[c.id][1])}</span><strong>${esc(c.name)}</strong>` }))]);
      sec.push(["", [{ kind: "all", q, html: `<span class="gl">${svg("M5 12h14m-6-6 6 6-6 6", 17, "var(--muted)")}</span><strong>See all results for “${esc(q)}”</strong>` }]]);
    }
    items = sec.flatMap((s) => s[1]); sel = 0;
    let i = 0;
    listEl.innerHTML = sec.map(([t, arr]) => `${t ? `<div class="pal-sec">${t}</div>` : `<div style="height:6px"></div>`}${arr.map((it) => `<div class="pal-item" role="option" data-i="${i++}" aria-selected="false">${it.html}</div>`).join("")}`).join("");
    paintSel();
  };
  const paintSel = () => $$(".pal-item", listEl).forEach((el) => { const on = +el.dataset.i === sel; el.setAttribute("aria-selected", String(on)); if (on) el.scrollIntoView({ block: "nearest" }); });
  const pick = (it) => {
    if (!it) return;
    if (it.kind === "q") { input.value = it.q; render(); input.focus(); return; }
    closeOverlays();
    if (it.kind === "all") { S.q = it.q; Object.assign(S.browse, { page: 1, col: null, alt: null, cats: new Set() }); go("browse"); return; }
    go(it.href.slice(1));
  };
  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(items.length - 1, sel + 1); paintSel(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); paintSel(); }
    else if (e.key === "Enter") { e.preventDefault(); pick(items[sel]); }
  });
  listEl.addEventListener("click", (e) => { const el = e.target.closest(".pal-item"); if (el) pick(items[+el.dataset.i]); });
  listEl.addEventListener("mousemove", (e) => { const el = e.target.closest(".pal-item"); if (el && +el.dataset.i !== sel) { sel = +el.dataset.i; paintSel(); } });
  render(); input.focus(); input.setSelectionRange(input.value.length, input.value.length);
}

/* ---------- prose pages ---------- */
function viewTrust() {
  setTitle("How trust scores work");
  $("#view").innerHTML = `<div class="wrap prose">
    <div class="eyebrow">how trust works</div>
    <h1>A trust score is evidence, <i>not a guarantee.</i></h1>
    <p>Anyone can publish code on GitHub, including malware. OpenShelf can't audit every app by hand, so it collects public evidence about each project and turns it into a score from 0 to 100. Scores update automatically as projects change.</p>
    <h2>What goes into the score</h2>
    <div class="tbl"><table><thead><tr><th>Part</th><th>Points</th><th>What we look at</th></tr></thead><tbody>${PARTS.map(([, l, m, h]) => `<tr><td><strong>${l}</strong></td><td class="num">${m}</td><td>${h}</td></tr>`).join("")}</tbody></table></div>
    <p>Archived projects are capped at 45 points, because they no longer get security fixes. Apps that Homebrew deprecated or that macOS Gatekeeper rejects lose points too.</p>
    <h2>The four levels</h2>
    <div class="tbl"><table><tbody>${["high", "good", "caution", "low"].map((l) => `<tr><td><span class="tp ${l}"><b>${{ high: "75+", good: "60+", caution: "42+", low: "<42" }[l]}</b>${LEVELS[l].label}</span></td><td>${LEVELS[l].advice}</td></tr>`).join("")}</tbody></table></div>
    <p>For “Use caution” and “Low trust” apps, the install sheet lists the warning signs and asks you to confirm before the download starts.</p>
    <h2>Where the evidence comes from</h2>
    <ul>
      <li><strong>GitHub</strong>: stars, contributors, release dates, download counts, license, and whether the project is archived.</li>
      <li><strong>OpenSSF Scorecard</strong>: an automated security review by the Open Source Security Foundation, covering code review, dependency pinning, known vulnerabilities, dangerous build workflows and more.</li>
      <li><strong>Release files</strong>: whether the project publishes checksums, signatures and SBOMs next to its downloads.</li>
      <li><strong>Homebrew and Scoop</strong>: curated catalogs with their own review process. Homebrew also records when macOS refuses to open an app.</li>
      <li><strong>OpenShelf reviews</strong>: what people report after installing, including “seems suspicious” flags.</li>
    </ul>
    <h2>Before you install anything</h2>
    <ol>
      <li>Download only from the official release. OpenShelf's Get button always links there.</li>
      <li>When checksums are published, compare the file's SHA-256 (<span class="mono">certutil -hashfile FILE SHA256</span> on Windows, <span class="mono">shasum -a 256 FILE</span> on Mac).</li>
      <li>Expect Windows SmartScreen or macOS Gatekeeper warnings for unsigned apps. Only approve them for projects you trust.</li>
      <li>Keep apps updated. Most security problems are fixed in newer versions.</li>
    </ol>
    <h2>What it can't catch</h2>
    <p>A popular, well-run project can still be compromised, and a tiny one-person app can be perfectly safe. Use the score to decide how careful to be, not as a promise.</p>
  </div>`;
}
function viewAbout() {
  setTitle("About");
  const m = S.meta;
  $("#view").innerHTML = `<div class="wrap prose">
    <div class="eyebrow">about</div>
    <h1>What is OpenShelf?</h1>
    <p>OpenShelf is a free directory for finding open-source desktop apps for Windows, macOS, and Linux. It shows public release and maintenance signals and links to the original projects for downloads.</p>
    <h2>Is OpenShelf a marketplace?</h2>
    <p>OpenShelf helps you discover apps. It does not sell them, host installers, or audit their security.</p>
    <h2>How apps get in</h2>
    <ol>
      <li>The crawler collects candidates from the Homebrew cask catalog (${nf.format(m.sources.brew)} apps here), Scoop's Extras bucket (${nf.format(m.sources.scoop)}) and GitHub topic searches (${nf.format(m.sources.search)}).</li>
      <li>It keeps only projects with an open-source license and at least 150 stars, and drops forks, fonts, libraries and download-only mirrors of closed apps.</li>
      <li>It checks projects for desktop releases or supported package-manager listings.</li>
      <li>It fetches the README, screenshots and security reports, then computes the trust score.</li>
    </ol>
    <h2>Downloads</h2>
    <p>OpenShelf never hosts or modifies app files. Every Get button links to the file the project published on its own GitHub releases page.</p>
    <h2>Reviews</h2>
    <p>Anyone can leave a rating, a short review and an experience tag. Reviews are anonymous unless you add a name, and you can edit or delete only your own.</p>
    <h2>Catalog status</h2>
    <p>Last updated ${new Date(m.generated).toLocaleString()}.</p>
  </div>`;
}

/* ---------- overlays / toast / copy ---------- */
function overlay(inner) {
  closeOverlays();
  const ov = document.createElement("div");
  ov.className = "ov"; ov.innerHTML = inner;
  ov.addEventListener("click", (e) => { if (e.target === ov || e.target.closest("[data-close]")) closeOverlays(); });
  document.body.appendChild(ov); document.body.style.overflow = "hidden";
  return ov;
}
function closeOverlays() { $$(".ov").forEach((o) => o.remove()); document.body.style.overflow = ""; }
function toast(t) { const el = document.createElement("div"); el.className = "toast"; el.textContent = t; document.body.appendChild(el); setTimeout(() => el.remove(), 2200); }
function copy(text, btn) {
  const done = () => { btn.textContent = "Copied"; setTimeout(() => (btn.textContent = "Copy"), 1600); };
  try { navigator.clipboard.writeText(text).then(done, () => selectFallback(btn)); } catch { selectFallback(btn); }
}
function selectFallback(btn) { const code = btn.parentElement.querySelector("code"); const r = document.createRange(); r.selectNodeContents(code); const s = getSelection(); s.removeAllRanges(); s.addRange(r); btn.textContent = "Press Ctrl+C"; }

/* ---------- global events ---------- */
$("#open-pal").addEventListener("click", () => openPalette());
document.addEventListener("click", (e) => {
  if (e.target.closest("[data-open-pal]")) { openPalette(); return; }
  const sv = e.target.closest("[data-save]");
  if (sv) {
    e.preventDefault();
    const a = S.byId.get(sv.dataset.save), on = Saved.toggle(sv.dataset.save);
    toast(on ? `Saved ${a.name}. New versions will show on your Saved page.` : `Removed ${a.name} from saved`);
    return;
  }
  const get = e.target.closest("[data-get]");
  if (get) { e.preventDefault(); openInstall(S.byId.get(get.dataset.get)); return; }
  const card = e.target.closest("[data-card]");
  if (card && !e.target.closest("a, button")) { go("app-" + card.dataset.card); return; }
  const cmp = e.target.closest("[data-compare]");
  if (cmp) { toggleCompare(cmp.dataset.compare); return; }
  const a = e.target.closest("a[href]");
  if (PATHS && a && !a.target && a.origin === location.origin && !e.metaKey && !e.ctrlKey && !e.shiftKey) {
    const h = a.getAttribute("href");
    if (h === "#meet") return;
    e.preventDefault();
    if (h.startsWith("#")) go(h.slice(1)); else { history.pushState(null, "", h); route(); }
  }
});
$$(".os button").forEach((b) => b.addEventListener("click", () => setOS(b.dataset.os)));
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") closeOverlays();
  const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName || "");
  if ((e.key === "/" && !typing) || (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey))) { e.preventDefault(); if (!$(".palette")) openPalette(); }
});

boot();
})();
