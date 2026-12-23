// Build-time HTML prerenderer for the site shell and homepage.
// Vite emits a bare <div id="root"></div> shell; this script replaces that body
// with real markup — header, editorial copy, FAQ, topic links and a static
// listing grid from src/snapshot.js — so the served HTML has content before any
// JavaScript runs. React replaces it on mount (React 18 createRoot renders over
// the same node), and the app reuses the identical markup as its fallback.
//
// Also writes the homepage JSON-LD, refreshes sitemap/robots, and normalises the
// static pages' canonical URLs. Runs after generate-seo.mjs.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  SITE, EDITORIAL, snapshotListings, snapshotCategories, snapshotPerformers, snapshotProfiles,
  FALLBACK_CATEGORIES, formatCount,
} from "../src/content.js";
import { SORTS } from "../src/sorts.js";
import { ensureVerificationTags } from "./lib/verification.mjs";

// Query-param links for the prerendered sidebar (the app handles these client-side).
const SORT_LINKS = SORTS;
import { shell, liveNav } from "./lib/page-shell.mjs";
import { LIVE_DIRECTORY, LIVE_ROOM } from "../src/live.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Overridable so the prerenderer can be exercised against a fixture build.
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const BASE = SITE.baseUrl;

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

// BreadcrumbList JSON-LD for a chain of [name, url] crumbs. Answer engines
// read this to place a page in the site hierarchy when they cite it.
const breadcrumbScript = (crumbs) => `<script type="application/ld+json">${ld({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: crumbs.map(([name, item], i) => ({ "@type": "ListItem", position: i + 1, name, item })),
})}</script>`;

const byPopularity = (a, b) => (b.views || 0) - (a.views || 0);

export function listingGridMarkup(listings, { heading = "Popular listings", note } = {}) {
  const cards = [...listings].sort(byPopularity).slice(0, 24).map((v) => `<article class="video-card">
        <a class="video-open" href="/watch/${esc(v.id)}/">
          <div class="thumb-wrap">${v.default_thumb?.src
            ? `<img src="${esc(v.default_thumb.src)}" alt="" loading="lazy" decoding="async"/>`
            : `<div class="thumb-placeholder"></div>`}
            ${v.length_min ? `<span class="duration">${esc(v.length_min)}</span>` : ""}
          </div>
          <div class="video-info"><h3>${esc(v.title)}</h3>
            <div class="video-meta"><span>${compact(v.views)} views</span><span>${esc(v.rate || "—")}</span></div>
          </div>
        </a>
      </article>`).join("\n      ");

  return `<section class="prerender-block" id="starting-points">
      <div class="section-heading"><div>
        <p class="eyebrow">STARTING POINTS</p>
        <h2>${esc(heading)}</h2>
        <p class="subtle">${esc(note || "A snapshot of the catalogue written at build time. Use the search box above for live results.")}</p>
      </div></div>
      <div class="video-grid">${cards}</div>
    </section>`;
}

// When the snapshot is empty (provider unreachable at build time) the homepage
// still needs a visual grid to browse from, not just a row of chips.
export function topicCardsMarkup(topics) {
  const cards = topics.slice(0, 24).map((t) => {
    const href = t.slug ? `/category/${esc(t.slug)}/` : `/?q=${encodeURIComponent(t.name)}`;
    return `<a class="video-card topic-card" href="${href}">
          <h3>${esc(t.name)}</h3>
          <p>Most-watched ${esc(t.name.toLowerCase())} listings, rebuilt at build time.</p>
          <span class="topic-card-cta">Browse topic →</span>
        </a>`;
  }).join("\n        ");
  return `<section class="prerender-block" id="starting-points">
      <div class="section-heading"><div>
        <p class="eyebrow">STARTING POINTS</p>
        <h2>Browse the catalogue by topic</h2>
        <p class="subtle">Each topic is a saved search over the catalogue. Use the box above for anything else.</p>
      </div></div>
      <div class="video-grid">
        ${cards}
      </div>
    </section>`;
}

// Static twin of the app's topic sidebar: every topic with its count plus the
// sort doorways, so the served HTML has the same navigation as the hydrated app.
export function topicSidebarMarkup(topics) {
  // The static twin mirrors the React sidebar: intro, letter groups, accent
  // rail on the first topic, count pills and a jump-to-hub arrow per row.
  const slugOf = (t) => t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const sorted = [...topics].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const groups = new Map();
  for (const t of sorted) {
    const key = String(t.name).trim().charAt(0).toUpperCase().replace(/[^A-Z0-9]/, "#");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  const grouped = [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));

  const row = (t, first) => {
    const count = Number(t.count) || 0;
    const slug = slugOf(t);
    return `<li><a${first ? ' class="is-active"' : ""} href="/category/${esc(slug)}/"><span class="sidebar-topic-name">${esc(t.name)}</span>${count ? `<small>${formatCount(count)}</small>` : ""}</a><a class="sidebar-jump" href="/browse/${esc(slug)}/" title="Browse all ${esc(t.name)} listings" aria-label="Browse all ${esc(t.name)} listings" tabindex="-1">&#8599;</a></li>`;
  };

  let firstRow = true;
  const groupsHtml = grouped.map(([letter, list]) => {
    const rows = list.map((t) => { const html = row(t, firstRow); firstRow = false; return html; }).join("\n          ");
    return `<div class="sidebar-group"><span class="sidebar-letter" aria-hidden="true">${esc(letter)}</span><ul class="sidebar-list">\n          ${rows}\n        </ul></div>`;
  }).join("\n        ");

  const sorts = SORT_LINKS.map(([value, label]) =>
    `<li><a href="/videos/${encodeURIComponent(value)}/">${esc(label)}</a></li>`).join("\n        ");

  return `<aside class="topic-sidebar" aria-label="Topics">
      <div class="sidebar-intro"><span class="eyebrow">CATALOGUE</span><p>${topics.length} topics, refreshed with the catalogue. Pick one to filter the listings, or jump straight to its hub.</p></div>
      <p class="sidebar-heading">Browse by topic</p>
      ${groupsHtml}
      <p class="sidebar-heading">Production</p>
      <ul class="sidebar-list sidebar-links">
        <li><a href="/"><span class="sidebar-dot"></span>All</a></li>
        <li><a href="/?production=professional"><span class="sidebar-dot"></span>Professional</a></li>
        <li><a href="/?production=homemade"><span class="sidebar-dot"></span>Homemade</a></li>
      </ul>
      <p class="sidebar-heading">Sort by</p>
      <ul class="sidebar-list sidebar-links">
        ${sorts}
      </ul>
      <p class="sidebar-heading">More</p>
      <ul class="sidebar-list sidebar-links">
        <li><a href="/browse">Browse all listings</a></li>
        <li><a href="/performers">Pornstars</a></li>
        <li><a href="/category/">All topics</a></li>
        <li><a href="/report.html">Report content</a></li>
      </ul>
      <p class="sidebar-foot">18+ only · metadata from the original publishers</p>
    </aside>`;
}

export function topicLinksMarkup(topics) {
  // Carry the same class the app renders: the prerendered row and the hydrated
  // one are the same control, so they must be the same chip.
  return topics.map((t) => (t.slug
    ? `<a class="category-chip" href="/category/${esc(t.slug)}/">${esc(t.name)}</a>`
    : `<a class="category-chip" href="/?q=${encodeURIComponent(t.name)}">${esc(t.name)}</a>`)).join("\n        ");
}

function editorialMarkup() {
  return `<section class="prerender-block content-sections" id="about-afterdark">
      <div class="section-heading"><div>
        <p class="eyebrow">ABOUT THIS SITE</p>
        <h2>What you are looking at</h2>
      </div></div>
      ${EDITORIAL.sections.map((s) => `<article class="content-section"><h3>${esc(s.heading)}</h3><p>${esc(s.body)}</p></article>`).join("\n      ")}
      <div class="faq-block"><h3>Questions</h3>
        ${EDITORIAL.faq.map((f) => `<details><summary>${esc(f.q)}</summary><p>${esc(f.a)}</p></details>`).join("\n        ")}
      </div>
      <section class="welcome-block" id="welcome">
        <h3>${esc(EDITORIAL.welcome.heading)}</h3>
        <p>${esc(EDITORIAL.welcome.body)}</p>
      </section>
    </section>`;
}

function shellBody(listings) {
  // Keep slugs so every sidebar and chip link points at a real hub page.
  const topics = snapshotCategories.length ? snapshotCategories : FALLBACK_CATEGORIES;
  const grid = listings.length
    ? listingGridMarkup(listings)
    : topicCardsMarkup(topics);

  return `<div class="app-shell">
    <div class="notice">Adults only · Browse responsibly · <a href="#safety">Safety information</a></div>
    <header class="topbar">
      <a class="brand" href="/"><span class="brand-mark">AD</span><span>AFTER<span class="brand-accent">DARK</span><small>VIDEO DISCOVERY</small></span></a>
      <nav class="nav">
        <a href="/">Discover</a>
        ${liveNav}
        <a href="/browse">Browse</a>
        <a href="/performers">Pornstars</a>
        <a href="/category/">Topics</a>
        <a href="/saved">Saved</a>
      </nav>
      <form class="searchbar" action="/" method="get" role="search">
        <label class="visually-hidden" for="prerender-search">Search videos</label>
        <input id="prerender-search" name="q" type="search" placeholder="Search videos..." autocomplete="off"/>
        <button type="submit">Search</button>
      </form>
    </header>
    <div class="home-layout">
    <aside class="topic-sidebar-wrap">${topicSidebarMarkup(topics)}</aside>
    <main class="home-main">
      <section class="prerender-block category-section" id="topics">
        <div class="section-heading"><div>
          <p class="eyebrow">BROWSE BY TOPIC</p>
          <h1>Popular topics</h1>
        </div></div>
        <div class="category-row">
        ${topicLinksMarkup(topics)}
        </div>
      </section>
      ${grid}
      ${editorialMarkup()}
      <section class="prerender-block safety" id="safety">
        <div><h3>Adults-only access</h3>
          <p>This interface is intended for adults. Follow applicable local laws, platform terms and content-rights requirements. Do not upload, link to, or promote illegal, non-consensual or underage material. Report and remove any content that violates the provider's policies.</p>
        </div>
      </section>
    </main>
    </div>
    <footer>
      <a class="footer-brand" href="/">AFTER<span>DARK</span></a>
      <span>Independent discovery interface · Metadata supplied by a third-party API</span>
      <p class="footer-links"><a href="/category/">All topics</a> <a href="#safety">Safety</a> <a href="/about.html">About</a> <a href="/privacy.html">Privacy</a> <a href="/terms.html">Terms</a> <a href="/contact.html">Contact</a> <a href="/report.html">Report content</a></p>
    </footer>
  </div>`;
}

function homeJsonLd(listings) {
  const graph = [
    {
      "@type": "WebSite",
      "@id": `${BASE}/#website`,
      url: `${BASE}/`,
      name: SITE.name,
      description: SITE.description,
      inLanguage: "en",
      potentialAction: {
        "@type": "SearchAction",
        target: { "@type": "EntryPoint", urlTemplate: `${BASE}/?q={search_term_string}` },
        "query-input": "required name=search_term_string",
      },
    },
    {
      "@type": "FAQPage",
      "@id": `${BASE}/#faq`,
      mainEntity: EDITORIAL.faq.map((f) => ({
        "@type": "Question",
        name: f.q,
        acceptedAnswer: { "@type": "Answer", text: f.a },
      })),
    },
  ];
  if (listings.length) {
    graph.push({
      "@type": "ItemList",
      "@id": `${BASE}/#snapshot`,
      name: "Popular listings at build time",
      numberOfItems: Math.min(listings.length, 24),
      itemListElement: [...listings].sort(byPopularity).slice(0, 24).map((v, i) => ({
        "@type": "ListItem",
        position: i + 1,
        url: `${BASE}/watch/${v.id}/`,
        name: v.title,
      })),
    });
  }
  return { "@context": "https://schema.org", "@graph": graph };
}

const initialsOf = (name = "") => String(name).split(/\s+/).filter(Boolean).slice(0, 2)
  .map((part) => part[0].toUpperCase()).join("") || "?";

const hueOf = (name = "") => {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
};

export function performerGridMarkup(performers) {
  return performers.map((p) => `<li class="perf-card">
      ${p.thumb
        ? `<img class="perf-img" src="${esc(p.thumb)}" alt="" loading="lazy" decoding="async">`
        : `<span class="perf-img perf-initials" style="background:linear-gradient(135deg,hsl(${hueOf(p.name)} 45% 32%),hsl(${(hueOf(p.name) + 40) % 360} 40% 20%))">${esc(initialsOf(p.name))}</span>`}
      <a href="/performers/${esc(String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}/">${esc(p.name)}</a>
      ${p.videos ? `<small>${compact(p.videos)} listings · videos and photos</small>` : `<small>videos and photos</small>`}
    </li>`).join("\n      ");
}

// /browse is a client-rendered catalogue view; without this it has no HTML at
// all. The static page explains what the browser does and pre-links the
// strongest topics, so it is indexable and useful with JavaScript off.
async function writeBrowsePage(topics) {
  const canonical = `${BASE}/browse`;
  const byCount = [...topics].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
  const links = (byCount.length ? byCount : topics).slice(0, 36).map((t) =>
    `<li><a href="/browse/${esc(t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-"))}/">${esc(t.name)}${Number(t.count) ? `<small>${formatCount(t.count)}</small>` : ""}</a></li>`).join("\n        ");

  const html = shell({
    title: "Browse every listing — the full catalogue — AfterDark",
    description: "Browse the whole AfterDark catalogue in a dense, fast view: sixty listings at a time, with search, sort and production filters. Adults only, 18+.",
    canonical,
    body: `<main class="wrap">
<span class="eyebrow">Catalogue</span>
<h1>Browse every listing</h1>
<p class="sub">The homepage shows a handful of results. This view pulls the catalogue sixty listings at a time and keeps going, so you can move through it quickly instead of paging one screen at a time.</p>
<p class="sub">Search from the bar at the top, switch the sort order between newest, most popular, top rated and trending, or narrow by production. Each card opens a detail page here with the player, running time and related topics; the file itself stays with the original publisher.</p>
<div class="notice">18+ adults only. Titles, thumbnails and counts are third-party metadata. <a href="/report.html">Report content</a> · <a href="/">Back to discover</a></div>
<h2 style="font-size:16px;margin:24px 0 6px">Start with a topic</h2>
<ul class="cat-index" style="list-style:none;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(170px,1fr));gap:8px">
        ${links}
</ul>
<p class="sub" style="margin-top:20px"><a href="/browse">Open the live catalogue browser →</a> — it needs JavaScript, the topic links above do not.</p>
${breadcrumbScript([["Home", `${BASE}/`], ["Browse", canonical]])}
</main>`,
  });
  await mkdir(path.join(DIST, "browse"), { recursive: true });
  await writeFile(path.join(DIST, "browse", "index.html"), html);
  return (byCount.length ? byCount : topics).slice(0, 36).length;
}

async function writePerformersPage(performers) {
  const canonical = `${BASE}/performers`;
  const known = performers.length;
  const copy = [
    "The performer directory is read from the provider's public index, ordered by popularity. It is a name list: the endpoint publishes no profile photos, so the pictures shown on this site are thumbnails taken from listings the provider ties to that performer, and a card falls back to an initials tile when nothing resolves.",
    "Each card opens that performer's profile on this site, with their listings and pictures, and the source page stays one clearly labelled tap away. Nothing here is a claim about a person beyond the metadata the provider publishes: names, counts of listings and photos, and the performer's stated gender. If something is wrong or misattributed, use the report page.",
    "Profiles for the top of the directory are baked into this build, so they carry their listings before any request is made. Every other profile is assembled the same way, live, from the listings the provider ties to that performer.",
  ];
  const html = shell({
    title: "Pornstars — browse the adult performer directory — AfterDark",
    description: known
      ? `Browse ${known} performers from the adult catalogue directory, most popular first, with pictures drawn from listing thumbnails. Adults only, 18+.`
      : "The performer directory for the AfterDark adults-only catalogue, most popular first. Adults only, 18+.",
    canonical,
    body: `<main class="wrap">
<span class="eyebrow">Directory</span>
<h1>Pornstars</h1>
<p class="sub">The catalogue's performer index, most popular first.</p>
${copy.map((c) => `<p class="sub">${esc(c)}</p>`).join("\n")}
<div class="notice">18+ adults only. Names and counts are third-party metadata; pictures are listing thumbnails, not official profile photos. <a href="/report.html">Report content</a> · <a href="/">Search the catalogue →</a></div>
${known
  ? `<h2 style="font-size:16px;margin:22px 0 4px">Most popular at build time</h2>
<ul class="perf-grid">
      ${performerGridMarkup(performers)}
</ul>
<p class="sub" style="margin-top:18px">This is a snapshot from the last deployment; the live directory is longer and paginates 60 at a time. <a href="/performers">Open the live directory →</a></p>`
  : `<p class="sub">The directory could not be read when this page was last built, so no names are listed here. <a href="/performers">Open the live directory →</a></p>`}
<script type="application/ld+json">${ld({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Performer directory",
    description: "Performer index for the AfterDark catalogue.",
    url: canonical,
    ...(known ? {
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: known,
        itemListElement: performers.map((p, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: p.name,
          url: `${BASE}/performers/${String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}/`,
        })),
      },
    } : {}),
  })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", canonical]])}
</main>`,
  });
  await mkdir(path.join(DIST, "performers"), { recursive: true });
  await writeFile(path.join(DIST, "performers", "index.html"), html);
  return known;
}

// Static twin of a performer profile (/performers/<slug>/).
//
// The React page is the real interface; this document exists so the profile is
// readable (and indexable) before JavaScript runs, and so a crawler sees the
// videos, the pictures and the copy. Its markup mirrors what the app renders
// once hydrated: the same listings, the same thumbnails from the same provider
// URLs, the same explanation of what the pictures are.
function profileListingCard(v) {
  return `<a class="card" href="/watch/${esc(v.id)}/">
  ${v.default_thumb?.src ? `<img src="${esc(v.default_thumb.src)}" alt="" loading="lazy">` : ""}
  <div class="body"><h2>${esc(v.title)}</h2>
  <small>${compact(v.views)} views${v.length_min ? ` · <span class="pill">${esc(v.length_min)}</span>` : ""}</small></div>
</a>`;
}

// Each collection has its own server-readable document, not a query facet.
async function writeSortPages() {
  return Promise.all(SORTS.map(async ([order, label]) => {
    let listings = [];
    try {
      const params = new URLSearchParams({format: "json", query: "all", order, page: "1", per_page: "60", thumbs: "default"});
      const response = await fetch(`${process.env.AFTERDARK_API || "https://www.eporner.com/api/v2"}/video/search/?${params}`, {signal: AbortSignal.timeout(5000)});
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      listings = Array.isArray(data.videos) ? data.videos : [];
    } catch (error) {
      console.warn(`prerender: ${order} unavailable: ${error.message}`);
    }
    const canonical = `${BASE}/videos/${order}/`;
    const description = `${label} videos in the AfterDark catalogue. Browse listings, search this collection and explore related topics. Adults only, 18+.`;
    const html = shell({title: `${label} videos — AfterDark`, description, canonical,
      robots: "index,follow",
      body: `<main class="wrap"><span class="eyebrow">Video collection</span><h1>${esc(label)}</h1><p class="sub">${esc(description)}</p>
      <nav class="cat-index" aria-label="Video collections">${SORTS.map(([v,l]) => `<a href="/videos/${v}/">${esc(l)}</a>`).join(" ")}</nav>
      <p class="sub">Ranked by the provider's ${esc(label.toLowerCase())} order. Live results refresh when you open the interactive catalogue.</p>
      <div class="grid">${listings.map(profileListingCard).join("\n")}</div>
      ${listings.length ? "" : '<p>Listings are temporarily unavailable. Try the interactive catalogue or return later.</p>'}
      <script type="application/ld+json">${ld({"@context":"https://schema.org", "@type":"CollectionPage", name:label, url:canonical, description,
        mainEntity:{"@type":"ItemList",itemListElement:listings.map((v,i)=>({"@type":"ListItem",position:i+1,url:`${BASE}/watch/${v.id}/`,name:v.title}))}})}</script>${breadcrumbScript([["Home", `${BASE}/`], [label, canonical]])}</main>`});
    const dir = path.join(DIST, "videos", order);
    await mkdir(dir, {recursive:true});
    await writeFile(path.join(dir, "index.html"), html);
    return canonical;
  }));
}

async function writePerformerProfilePages(profiles) {
  let written = 0;
  for (const p of profiles) {
    const canonical = `${BASE}/performers/${p.slug}/`;
    const listings = Array.isArray(p.listings) ? p.listings : [];
    const photos = listings.map((v) => v.default_thumb?.src).filter(Boolean);
    const topics = Array.isArray(p.topics) ? p.topics : [];
    const facts = [
      p.gender ? `${p.gender === "male" ? "Male" : "Female"} performer` : "",
      p.videos ? `${compact(p.videos)} listings` : "",
      p.photos ? `${compact(p.photos)} photo sets` : "",
    ].filter(Boolean);
    const title = `${p.name} — videos and photos — AfterDark`;
    const description = `${p.name}: ${listings.length} listings and ${photos.length} pictures on AfterDark, with every listing playing on this site. ${facts.join(", ")}. Adults only, 18+.`.slice(0, 190);

    const html = shell({
      title, description, canonical,
      image: photos[0],
      body: `<main class="wrap">
<p><a href="/performers">← All performers</a></p>
<span class="eyebrow">Performer profile</span>
<h1>${esc(p.name)}</h1>
<div class="meta-row">${facts.map((f) => `<span>${esc(f)}</span>`).join("")}</div>
<div class="notice">18+ adults only. Names, counts and thumbnails are third-party metadata. Pictures are listing thumbnails and frames sampled from those listings, not official profile albums. <a href="/report.html">Report content</a> · <a href="/performers">Back to the directory</a></div>
${
  photos.length
    ? `<h2 style="font-size:16px;margin:22px 0 4px">Photos</h2>
<p class="sub">${photos.length} picture${photos.length === 1 ? "" : "s"} from ${p.name}'s listings. The live page opens them in a full-screen gallery; this static page shows the same thumbnails.</p>
<ul class="perf-grid">${photos.slice(0, 12).map((src) => `<li class="perf-card"><img class="perf-img" src="${esc(src)}" alt="" loading="lazy" decoding="async"></li>`).join("\n")}</ul>`
    : `<p class="sub">No listing thumbnails were available for this performer when the page was built.</p>`
}
<h2 style="font-size:16px;margin:26px 0 4px">Videos</h2>
<p class="sub">Every listing below opens on AfterDark, where it plays in this site's player rather than sending you away.</p>
<div class="grid">${listings.map(profileListingCard).join("\n") || "<p class=\"sub\">No listings matched this performer at build time.</p>"}</div>
${
  topics.length
    ? `<h2 style="font-size:16px;margin:26px 0 4px">Recurring topics</h2>
<div class="kw">${topics.map((t) => `<a href="/browse/${esc(String(t.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}/">${esc(t.name)}</a>`).join("")}</div>`
    : ""
}
<p class="sub" style="margin-top:24px">Listings are matched to ${esc(p.name)} by the provider's own tags — the listing's performer list names them exactly, or its title does. That is stricter than a keyword search, which is why the page can be shorter than the search total. ${p.url ? `The performer's <a href="${esc(p.url)}" rel="noreferrer nofollow">page at the source</a> is the one hand-off on this page.` : ""}</p>
<script type="application/ld+json">${ld({
      "@context": "https://schema.org",
      "@graph": [
        {
          "@type": "ProfilePage",
          url: canonical,
          name: title,
          description,
          about: { "@type": "Person", name: p.name },
          isPartOf: { "@type": "WebSite", name: SITE.name, url: `${BASE}/` },
        },
        {
          "@type": "ItemList",
          name: `${p.name} listings`,
          numberOfItems: listings.length,
          itemListElement: listings.map((v, i) => ({
            "@type": "ListItem", position: i + 1, url: `${BASE}/watch/${v.id}/`, name: v.title,
          })),
        },
      ],
    })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", `${BASE}/performers`], [p.name, canonical]])}
</main>`,
    });
    const dir = path.join(DIST, "performers", p.slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
    written += 1;
  }
  return written;
}

// Use the built Vite document, not the static-only catalogue shell. A direct
// request must still mount the app and run the age gate. Neither this build
// nor the sitemap touches the feed, room names, player URLs or thumbnails.
async function writeLivePages(template, rootPattern) {
  for (const { path: route, title, description } of [LIVE_DIRECTORY, LIVE_ROOM]) {
    const canonical = BASE + route;
    const html = template
      .replace(/<title>.*?<\/title>/, `<title>${title} — AfterDark</title>`)
      .replace(/<meta name="robots"[^>]*>/, '<meta name="robots" content="index,follow,max-image-preview:large"><meta name="rating" content="adult">')
      .replace(/<link rel="canonical"[^>]*>/, `<link rel="canonical" href="${canonical}">`)
      .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}">`)
      .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}">`)
      .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title} — AfterDark">`)
      .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${canonical}">`)
      .replace(rootPattern, `<div id="root"><main class="app-shell live-page"><h1>${title}</h1>
        <p>${esc(description)}</p><noscript>JavaScript and age confirmation are required to check availability.</noscript>
        <a href="/">Back to discover</a></main></div>`);
    const dir = path.join(DIST, route);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), html);
  }
}

// GitHub Pages serves this document with a real 404 status for unknown paths.
// Keep the SPA shell for visitors without claiming that an arbitrary missing
// URL is the homepage. The HTTP 404 still distinguishes it from real pages.
function notFoundShell(html) {
  const robots = /<meta\b[^>]*\bname=["']robots["'][^>]*>/i;
  const tag = '<meta name="robots" content="index,follow,max-image-preview:large">';
  const fallback = html
    .replace(/<link\b[^>]*\brel=["']canonical["'][^>]*>/gi, "")
    .replace(/<meta\b[^>]*\bproperty=["']og:url["'][^>]*>/gi, "")
    .replace(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>[\s\S]*?<\/script>/gi, "");
  return robots.test(fallback) ? fallback.replace(robots, tag) : fallback.replace("</head>", `${tag}</head>`);
}

async function main() {
  const indexFile = path.join(DIST, "index.html");
  let html;
  try {
    html = await readFile(indexFile, "utf8");
  } catch {
    console.error("prerender: dist/index.html not found — run vite build first");
    process.exitCode = 1;
    return;
  }

  // Verification tags must be in the head of the HTML GitHub Pages actually
  // serves. index.html already carries them, so this is a no-op today; it makes
  // the build fail loudly if a template change ever drops one.
  const guarded = ensureVerificationTags(html);
  html = guarded.html;
  if (guarded.added.length) {
    console.warn(
      "prerender: restored missing verification tag(s) in dist/index.html: " +
        guarded.added.map((tag) => tag.name).join(", "),
    );
  }

  const listings = snapshotListings;
  const body = shellBody(listings);

  // Replace Vite's empty mount node with prerendered markup. React mounts over
  // this same node, so the static content stays visible until hydration.
  const rootPattern = /<div id="root">\s*<\/div>/;
  if (!rootPattern.test(html)) {
    console.error('prerender: could not find <div id="root"></div> in dist/index.html');
    process.exitCode = 1;
    return;
  }
  await writeLivePages(html, rootPattern);
  html = html.replace(rootPattern, `<div id="root">${body}</div>`);

  // The homepage is no longer client-rendered only: advertise the real content.
  const jsonLd = `<script type="application/ld+json">${ld(homeJsonLd(listings))}</script>`;
  const noscript = `<noscript><p>JavaScript is required for live search and saved listings. The topic links and listing samples on this page work without it.</p></noscript>`;

  html = html
    .replace("</head>", `${jsonLd}\n  </head>`)
    .replace("<body>", `<body>\n    ${noscript}`);

  await writeFile(indexFile, html);

  // 404 fallback: GitHub Pages serves 404.html for unknown paths. It must carry
  // the same prerendered shell so SPA deep links still render something useful,
  // but not the homepage's canonical or structured data.
  await writeFile(path.join(DIST, "404.html"), notFoundShell(html));

  // Prerendered performer directory page: /performers is otherwise purely
  // client-rendered, so it needs its own static HTML to be indexable.
  const browseTopics = snapshotCategories.length ? snapshotCategories : FALLBACK_CATEGORIES;
  const browseLinks = await writeBrowsePage(browseTopics);
  console.log(`prerender: /browse written with ${browseLinks} topic links`);

  const performerCount = await writePerformersPage(snapshotPerformers);
  console.log(`prerender: /performers written with ${performerCount} performers`);

  const profileCount = await writePerformerProfilePages(snapshotProfiles);
  console.log(`prerender: ${profileCount} performer profile pages written`);

  // robots.txt is owned by generate-seo.mjs (which runs first); only report on
  // it here so the crawl directives cannot be clobbered by a later step.
  const sortUrls = await writeSortPages();
  const liveUrls = [LIVE_DIRECTORY, LIVE_ROOM].map((page) => `${BASE}${page.path}`);
  const extraUrls = [
    ...sortUrls.map((url) => ({ url, freq: "daily", priority: "0.8" })),
    ...liveUrls.map((url) => ({ url, freq: "daily", priority: "0.6" })),
  ];
  const sitemapPath = path.join(DIST, "sitemap.xml");
  let sitemapUrls = [];
  try {
    let xml = await readFile(sitemapPath, "utf8");
    const pageLocs = () => [...xml.matchAll(/<url>\s*<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const existing = new Set(pageLocs());
    const additions = extraUrls.filter(({ url }) => !existing.has(url));
    xml = xml.replace("</urlset>", additions.map(({ url, freq, priority }) => `<url><loc>${esc(url)}</loc><changefreq>${freq}</changefreq><priority>${priority}</priority></url>`).join("\n") + "\n</urlset>");
    await writeFile(sitemapPath, xml);
    sitemapUrls = pageLocs();
  } catch {
    sitemapUrls = [`${BASE}/`];
  }

  console.log(`prerender: homepage written (${listings.length} listings, ${body.length} bytes of markup)`);
  console.log(`prerender: ${sitemapUrls.length} sitemap URLs present`);
}

main().catch((err) => {
  console.error(`prerender: failed (${err.message})`);
  process.exitCode = 1;
});
