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
  snapshotDirectory, performerSlugFor, FALLBACK_CATEGORIES, formatCount,
} from "../src/content.js";
import { SORTS } from "../src/sorts.js";
import { ensureVerificationTags } from "./lib/verification.mjs";
import { ensureAnalytics } from "./lib/analytics.mjs";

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
        <li><a href="/browse/">Browse all listings</a></li>
        <li><a href="/performers/">Pornstars</a></li>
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
        <a href="/browse/">Browse</a>
        <a href="/performers/">Pornstars</a>
        <a href="/category/">Topics</a>
        <a href="/saved/">Saved</a>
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
      <a href="/performers/${esc(performerSlugFor(p.name))}/">${esc(p.name)}</a>
      ${p.videos ? `<small>${compact(p.videos)} listings · videos and photos</small>` : `<small>videos and photos</small>`}
    </li>`).join("\n      ");
}

async function writePerformersPage(performers, directory = []) {
  const canonical = `${BASE}/performers/`;
  const known = performers.length;
  const copy = [
    "The performer directory is read from the provider's public index, ordered by popularity. It is a name list: the endpoint publishes no profile photos, so the pictures shown on this site are thumbnails taken from listings the provider ties to that performer, and a card falls back to an initials tile when nothing resolves.",
    "Each card opens that performer's profile on this site, with their listings and pictures, and the source page stays one clearly labelled tap away. Nothing here is a claim about a person beyond the metadata the provider publishes: names, counts of listings and photos, and the performer's stated gender. If something is wrong or misattributed, use the report page.",
    "Profiles for the top of the directory are baked into this build, so they carry their listings before any request is made. Every other profile is assembled the same way, live, from the listings the provider ties to that performer.",
  ];
  // The directory snapshot carries several pages of the provider's index; the
  // thumb-resolved entries are the first page of it. Merge so every name the
  // static page lists has a picture where one resolved and a profile page.
  const listed = [];
  const seen = new Set();
  for (const p of [...directory, ...performers]) {
    const slug = performerSlugFor(p.name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    const thumb = p.thumb || performers.find((x) => x.name === p.name)?.thumb || "";
    listed.push({ name: p.name, thumb, videos: Number(p.videos) || 0, slug });
  }
  const totalListed = listed.length || known;
  const html = shell({
    title: "Pornstars — browse the adult performer directory — AfterDark",
    description: totalListed
      ? `Browse ${totalListed} performers from the adult catalogue directory, most popular first, with pictures drawn from listing thumbnails. Adults only, 18+.`
      : "The performer directory for the AfterDark adults-only catalogue, most popular first. Adults only, 18+.",
    canonical,
    body: `<main class="wrap">
<span class="eyebrow">Directory</span>
<h1>Pornstars</h1>
<p class="sub">The catalogue's performer index, most popular first.</p>
${copy.map((c) => `<p class="sub">${esc(c)}</p>`).join("\n")}
<div class="notice">18+ adults only. Names and counts are third-party metadata; pictures are listing thumbnails, not official profile photos. <a href="/report.html">Report content</a> · <a href="/">Search the catalogue →</a></div>
${listed.length
  ? `<h2 style="font-size:16px;margin:22px 0 4px">Most popular at build time</h2>
<ul class="perf-grid">
      ${performerGridMarkup(listed)}
</ul>
<p class="sub" style="margin-top:18px">This is a snapshot from the last deployment; the live directory is longer and paginates 60 at a time. <a href="/performers/">Open the live directory →</a></p>`
  : known
    ? `<ul class="perf-grid">
      ${performerGridMarkup(performers)}
</ul>
<p class="sub" style="margin-top:18px">This is a snapshot from the last deployment. <a href="/performers/">Open the live directory →</a></p>`
    : `<p class="sub">The directory could not be read when this page was last built, so no names are listed here. <a href="/performers/">Open the live directory →</a></p>`}
<script type="application/ld+json">${ld({
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: "Performer directory",
    description: "Performer index for the AfterDark catalogue.",
    url: canonical,
    ...(known ? {
      mainEntity: {
        "@type": "ItemList",
        numberOfItems: (listed.length ? listed : performers).length,
        itemListElement: (listed.length ? listed : performers).map((p, i) => ({
          "@type": "ListItem",
          position: i + 1,
          name: p.name,
          url: `${BASE}/performers/${performerSlugFor(p.name)}/`,
        })),
      },
    } : {}),
  })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", canonical]])}
</main>`,
  });
  await mkdir(path.join(DIST, "performers"), { recursive: true });
  await writeFile(path.join(DIST, "performers", "index.html"), html);
  return listed.length || known;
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
      robots: "index,follow,max-image-preview:large",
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
    return listings.length ? canonical : null;
  }));
}

// A profile for a directory entry whose listings were not baked into the
// snapshot. It carries the provider's own directory facts (name, stated gender,
// listing count, photo sets), the same copy and marked-up ProfilePage as a baked
// profile, and links to the pages where the listings are listed. No listings
// are invented: the live page assembles them from the same matching rules.
//
// Without these documents every name on /performers/ beyond the handful of
// baked profiles pointed at 404.html, which is a soft 404 for a crawler.
function directoryProfileCopy(p) {
  const facts = [];
  if (p.videos) facts.push(`${Number(p.videos).toLocaleString("en")} listing${Number(p.videos) === 1 ? "" : "s"}`);
  if (p.photos) facts.push(`${Number(p.photos).toLocaleString("en")} photo set${Number(p.photos) === 1 ? "" : "s"}`);
  return facts.length
    ? `The source index counts ${facts.join(" and ")} for ${p.name}.`
    : `The source index does not publish a count for ${p.name}.`;
}

function directoryProfileHtml(p) {
  const slug = performerSlugFor(p.name);
  const canonical = `${BASE}/performers/${slug}/`;
  const facts = [
    p.gender ? `${p.gender === "male" ? "Male" : "Female"} performer` : "",
    p.videos ? `${compact(p.videos)} listings` : "",
    p.photos ? `${compact(p.photos)} photo sets` : "",
  ].filter(Boolean);
  const title = `${p.name} — videos and photos — AfterDark`;
  const description = `${p.name}: performer profile on AfterDark with listings, pictures and counts from the directory. ${facts.join(", ")}. Adults only, 18+.`.slice(0, 190);
  return shell({
    title, description, canonical,
    body: `<main class="wrap">
<p><a href="/performers/">← All performers</a></p>
<span class="eyebrow">Performer profile</span>
<h1>${esc(p.name)}</h1>
<div class="meta-row">${facts.map((f) => `<span>${esc(f)}</span>`).join("")}</div>
<div class="notice">18+ adults only. Names and counts are third-party metadata. Pictures are listing thumbnails and frames sampled from those listings, not official profile albums. <a href="/report.html">Report content</a> · <a href="/performers/">Back to the directory</a></div>
<p class="sub">${esc(directoryProfileCopy(p))} This build-time page carries the directory facts; the listing grid for ${esc(p.name)} is assembled live inside the app from the listings the provider ties to that performer. Open ${esc(p.name)} from the <a href="/performers/">performer directory</a> in the app, or search the catalogue below, to load those listings.</p>
<p class="sub">Looking for ${esc(p.name)}'s listings right now? <a href="/?q=${encodeURIComponent(p.name)}">Search the catalogue for ${esc(p.name)}</a>, or open the <a href="/performers/">full performer directory</a>.</p>
${p.url ? `<p class="sub">The performer's <a href="${esc(p.url)}" rel="noreferrer nofollow">page at the source</a> is the one hand-off on this page.</p>` : ""}
<script type="application/ld+json">${ld({
      "@context": "https://schema.org",
      "@type": "ProfilePage",
      url: canonical,
      name: title,
      description,
      about: { "@type": "Person", name: p.name },
      isPartOf: { "@type": "WebSite", name: SITE.name, url: `${BASE}/` },
    })}</script>
${breadcrumbScript([["Home", `${BASE}/`], ["Pornstars", `${BASE}/performers/`], [p.name, canonical]])}
</main>`,
  });
}

async function writePerformerProfilePages(profiles, directory = []) {
  let written = 0;
  const baked = new Set();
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
    baked.add(p.slug);
  }

  // Every other directory name gets a real static profile document too, so no
  // link on /performers/ or in a watch page's performer list lands on 404.html.
  const extra = [];
  const seen = new Set(baked);
  for (const p of directory) {
    const slug = performerSlugFor(p.name);
    if (!slug || seen.has(slug)) continue;
    seen.add(slug);
    extra.push({ slug, p });
  }
  for (const { slug, p } of extra) {
    const dir = path.join(DIST, "performers", slug);
    await mkdir(dir, { recursive: true });
    await writeFile(path.join(dir, "index.html"), directoryProfileHtml(p));
    written += 1;
  }
  return written;
}

// 404.html: the built Vite document with a "not found" head and body. GitHub
// Pages serves this file with status 404 for unknown URLs; the app bundle still
// loads and client-side routes (watch, performer, topic) render normally over
// the fallback content. A noindex on the error page is deliberate: it is not a
// destination, and its canonical link is removed so it cannot claim to be "/".
async function writeNotFoundPage(template) {
  const title = "Page not found — AfterDark";
  const description = "That address does not match a page on AfterDark. Use the search or the topic index to find listings. Adults only, 18+.";
  const html = template
    .replace(/<title>.*?<\/title>/, `<title>${title}</title>`)
    .replace(/<meta name="description"[^>]*>/, `<meta name="description" content="${esc(description)}">`)
    .replace(/<meta name="robots"[^>]*>/, '<meta name="robots" content="noindex,follow">')
    .replace(/<link rel="canonical"[^>]*>\s*/, "")
    .replace(/<meta property="og:title"[^>]*>/, `<meta property="og:title" content="${title}">`)
    .replace(/<meta property="og:description"[^>]*>/, `<meta property="og:description" content="${esc(description)}">`)
    .replace(/<meta property="og:url"[^>]*>/, `<meta property="og:url" content="${BASE}/">`);
  await writeFile(path.join(DIST, "404.html"), html);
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

  // Google Analytics: the same measurement ID the generated pages carry, added
  // to the head Vite emitted (this document's head does not come from
  // page-shell.mjs, so it needs its own guarantee). A silent no-op when no ID is
  // configured — and loud about it, because "GA4 shows nothing" is the whole
  // failure this replaces.
  const tracked = ensureAnalytics(html);
  html = tracked.html;
  if (tracked.added) {
    console.log("prerender: added the Google Analytics tag to dist/index.html");
  } else if (!/googletagmanager\.com\/gtag\/js\?id=G-/.test(html)) {
    console.warn(
      "prerender: no GA4 measurement ID configured — analytics will receive nothing. " +
        "Set DEFAULT_GA_MEASUREMENT_ID in src/analytics.js or VITE_GA_MEASUREMENT_ID.",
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

  // 404 fallback: GitHub Pages serves 404.html for unknown paths. It keeps the
  // Vite document so client-side routes still boot (a performer, a watch page
  // or a topic beyond the build), but its own head says what it is — the home
  // page's canonical and indexable robots copied here was a soft 404 for every
  // unknown URL.
  await writeNotFoundPage(html);

  // Prerendered performer directory page: /performers is otherwise purely
  // client-rendered, so it needs its own static HTML to be indexable.
  const performerCount = await writePerformersPage(snapshotPerformers, snapshotDirectory);
  console.log(`prerender: /performers written with ${performerCount} performers`);

  const profileCount = await writePerformerProfilePages(snapshotProfiles, [...snapshotDirectory, ...snapshotPerformers]);
  console.log(`prerender: ${profileCount} performer profile pages written`);

  // robots.txt is owned by generate-seo.mjs (which runs first); only report on
  // it here so the crawl directives cannot be clobbered by a later step.
  const sortUrls = (await writeSortPages()).filter(Boolean);
  // /live/ and /live/room/ are real indexable pages now; advertise them only
  // when the live directory is configured for this build (otherwise a visitor
  // lands on an "unavailable" state).
  const liveUrls = liveNav ? [LIVE_DIRECTORY, LIVE_ROOM].map((p) => `${BASE}${p.path}`) : [];
  const sortEntries = sortUrls.map(url => ({ url, freq: "daily", priority: "0.8" }));
  const liveEntries = liveUrls.map(url => ({ url, freq: "daily", priority: "0.6" }));
  const sitemapPath = path.join(DIST, "sitemap.xml");
  let sitemapUrls = [];
  try {
    let xml = await readFile(sitemapPath, "utf8");
    xml = xml.replace("</urlset>", [...sortEntries, ...liveEntries]
      .map(({ url, freq, priority }) => `<url><loc>${esc(url)}</loc><changefreq>${freq}</changefreq><priority>${priority}</priority></url>`).join("\n") + "\n</urlset>");
    await writeFile(sitemapPath, xml);
    sitemapUrls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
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
