// Build-time HTML prerenderer for the site shell and homepage.
// Vite emits a bare <div id="root"></div> shell; this script replaces that body
// with real markup — header, editorial copy, FAQ, topic links and a static
// listing grid from src/snapshot.js — so the served HTML has content before any
// JavaScript runs. React replaces it on mount (React 18 createRoot renders over
// the same node), and the app reuses the identical markup as its fallback.
//
// Also writes the homepage JSON-LD, refreshes sitemap/robots, and normalises the
// static pages' canonical URLs. Runs after generate-seo.mjs.

import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE, EDITORIAL, snapshotListings, snapshotCategories, FALLBACK_CATEGORIES } from "../src/content.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const BASE = SITE.baseUrl;

const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const ld = (obj) => JSON.stringify(obj).replace(/</g, "\\u003c");

const compact = (n = 0) =>
  Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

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

export function topicLinksMarkup(topics) {
  return topics.map((t) => (t.slug
    ? `<a href="/category/${esc(t.slug)}/">${esc(t.name)}</a>`
    : `<a href="/?q=${encodeURIComponent(t.name)}">${esc(t.name)}</a>`)).join("\n        ");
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
    </section>`;
}

function shellBody(listings) {
  const topics = snapshotCategories.length ? snapshotCategories : FALLBACK_CATEGORIES.map((c) => ({ name: c.name }));
  const grid = listings.length
    ? listingGridMarkup(listings)
    : topicCardsMarkup(topics);

  return `<div class="app-shell">
    <div class="notice">Adults only · Browse responsibly · <a href="#safety">Safety information</a></div>
    <header class="topbar">
      <a class="brand" href="/"><span class="brand-mark">AD</span><span>AFTER<span class="brand-accent">DARK</span><small>VIDEO DISCOVERY</small></span></a>
      <nav class="nav">
        <a href="/">Discover</a>
        <a href="/performers">Performers</a>
        <a href="/saved">Saved</a>
        <a href="/category/">All topics</a>
      </nav>
      <form class="searchbar" action="/" method="get" role="search">
        <label class="visually-hidden" for="prerender-search">Search videos</label>
        <input id="prerender-search" name="q" type="search" placeholder="Search videos..." autocomplete="off"/>
        <button type="submit">Search</button>
      </form>
    </header>
    <main>
      <section class="hero" id="discover">
        <div class="hero-content">
          <span class="hero-kicker">VIDEO DISCOVERY</span>
          <h1>Find what you're<br/><em>looking for.</em></h1>
          <p>${esc(EDITORIAL.lede)}</p>
          <ul class="hero-foot">
            <li>Adults-only catalogue</li>
            <li>Live search results</li>
            <li>Saved links stay on your device</li>
          </ul>
        </div>
      </section>
      <section class="prerender-block category-section" id="topics">
        <div class="section-heading"><div>
          <p class="eyebrow">BROWSE BY TOPIC</p>
          <h2>Popular topics</h2>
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
  html = html.replace(rootPattern, `<div id="root">${body}</div>`);

  // The homepage is no longer client-rendered only: advertise the real content.
  const jsonLd = `<script type="application/ld+json">${ld(homeJsonLd(listings))}</script>`;
  const noscript = `<noscript><p>JavaScript is required for live search and saved listings. The topic links and listing samples on this page work without it.</p></noscript>`;

  html = html
    .replace("</head>", `${jsonLd}\n  </head>`)
    .replace("<body>", `<body>\n    ${noscript}`);

  await writeFile(indexFile, html);

  // 404 fallback: GitHub Pages serves 404.html for unknown paths. It must carry
  // the same prerendered shell so SPA deep links still render something useful.
  await writeFile(path.join(DIST, "404.html"), html);

  // Refresh robots.txt with a sitemap reference pointing at the live domain.
  const sitemapPath = path.join(DIST, "sitemap.xml");
  let sitemapUrls = [];
  try {
    const xml = await readFile(sitemapPath, "utf8");
    sitemapUrls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  } catch {
    sitemapUrls = [`${BASE}/`];
  }
  await writeFile(path.join(DIST, "robots.txt"),
    `User-agent: *\nAllow: /\n\nSitemap: ${BASE}/sitemap.xml\n`);

  console.log(`prerender: homepage written (${listings.length} listings, ${body.length} bytes of markup)`);
  console.log(`prerender: robots.txt refreshed, ${sitemapUrls.length} sitemap URLs present`);
}

main().catch((err) => {
  console.error(`prerender: failed (${err.message})`);
  process.exitCode = 1;
});
