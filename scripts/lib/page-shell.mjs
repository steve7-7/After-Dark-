// Shared HTML shell for the build-time static pages (/category/*, /watch/*,
// /performers, /category/). Extracted so generate-seo.mjs and
// prerender-shell.mjs render identical markup without importing each other
// (both run main() on import).

import { loadEnv } from "vite";
import { liveConfig } from "../../src/chaturbate.js";
import { LIVE_DIRECTORY } from "../../src/live.js";
import { ensureVerificationTags } from "./verification.mjs";

// Like the production React nav, do not advertise an unconfigured directory.
export const liveNav = liveConfig(loadEnv("production", process.cwd(), "CHATURBATE_"))
  ? `<a class="live-nav" href="${LIVE_DIRECTORY.path}">Live Cams</a>` : "";

// Separation of concerns: page-level SEO controls (title, description,
// robots, canonical, og:url) are rendered by renderShell() below purely from
// the caller's parameters. Site-ownership verification (JuicyAds, Google
// Search Console) is a document-level concern applied afterwards by
// ensureVerificationTags(), which only ever adds its own two named tags and
// cannot alter the SEO controls — so verification changes can never block
// or redirect a page, and SEO changes never risk dropping a tag.

// `base` defaults to the live origin; callers pass SITE.baseUrl when they have it.
const esc = (value = "") =>
  String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

// Every generated page carries the five core Open Graph tags in <head>
// (og:title, og:description, og:image, og:url, og:type) so link previews
// work on any shared URL. `og:type` defaults to the generic "website";
// only actual video pages (/watch/<id>/) pass "video.other".
const renderShell = ({ title, description, canonical, image, ogType = "website", body, robots = "index,follow", base = "https://afterdark.hyper.co.ke" }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta name="rating" content="adult">
<meta name="robots" content="${robots || "index,follow"}">
<meta name="theme-color" content="#111016">
<link rel="canonical" href="${esc(canonical)}">
<meta property="og:type" content="${esc(ogType)}">
<meta property="og:site_name" content="AfterDark">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
${image ? `<meta property="og:image" content="${esc(image)}">` : `<meta property="og:image" content="${base}/og-cover.jpg"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">`}
<meta name="twitter:card" content="summary_large_image">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<style>
:root{color-scheme:dark;--bg:#111016;--panel:#1a1820;--line:#34303a;--text:#f4eff5;--muted:#aaa3b0;--accent:#ef4b75}
*{box-sizing:border-box;margin:0}
body{background:var(--bg);color:var(--text);font:15px/1.7 Inter,system-ui,sans-serif;padding:0 18px}
a{color:#f28aa4;text-decoration:none}
header.site,footer.site,main.wrap{width:min(1200px,100%);margin:0 auto}
header.site{display:flex;justify-content:space-between;align-items:center;gap:16px;padding:20px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.brand{font-weight:800;letter-spacing:.06em;color:#fff}.brand span{color:var(--accent)}
nav.crumbs a{color:var(--muted);font-size:13px}
main.wrap{padding:28px 0 56px}
.eyebrow{font-size:11px;letter-spacing:.18em;font-weight:700;color:var(--accent);text-transform:uppercase}
h1{font-size:clamp(24px,4vw,38px);letter-spacing:-.02em;margin:8px 0 6px}
.sub{color:var(--muted);max-width:680px;margin:0 0 14px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:18px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;color:var(--text)}
.card img{width:100%;aspect-ratio:16/9;object-fit:cover;background:#0c0b10;display:block}
.card .body{padding:10px 12px 12px}
.card h2{font-size:13px;font-weight:600;line-height:1.4;height:2.8em;overflow:hidden}
.card small{color:var(--muted);font-size:11px;display:block;margin-top:6px}
.card:hover{border-color:#4a4050}
.pill{display:inline-block;font-size:10px;border:1px solid #a63a5c;background:#8e2a4c;border-radius:999px;padding:2px 8px;color:#fff}
.notice{border:1px solid #513044;background:#241b23;color:#f3c6d2;border-radius:10px;padding:12px 14px;font-size:12px;margin:18px 0}
.cat-index{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}
.cat-index a{border:1px solid #a63a5c;background:#8e2a4c;border-radius:999px;padding:8px 14px;color:#fff;font-size:13px}
.cat-index a:hover{background:#a1365a;border-color:#c4517a;color:#fff}
.jump-bar{display:flex;flex-wrap:wrap;gap:6px;margin:20px 0 8px}
.jump-bar a{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--line);border-radius:7px;padding:6px 9px;color:#e8dce4;font-size:12px;font-weight:700}
.jump-bar a small{color:var(--muted);font-weight:400;font-size:10px}
.jump-bar a:hover{border-color:var(--accent);color:#fff}
.letter-group{margin-top:30px;scroll-margin-top:18px}
.letter-heading{display:flex;align-items:baseline;gap:10px;font-size:26px;letter-spacing:-.02em;border-bottom:1px solid var(--line);padding-bottom:7px}
.letter-heading span{font-size:11px;font-weight:400;color:var(--muted);letter-spacing:0}
.topic-list{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(190px,1fr));gap:8px;margin:14px 0 0;padding:0}
.topic-list a{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--panel)}
.topic-list a:hover{border-color:var(--accent)}
.topic-list strong{font-size:13px;color:#f0ecf3;font-weight:600}
.topic-list small{color:var(--muted);font-size:10px}
.watch-poster{position:relative;display:block;width:100%;aspect-ratio:16/9;background:#050507;border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:14px 0;color:#fff}
.watch-poster img{width:100%;height:100%;object-fit:cover;display:block}
.watch-poster-placeholder{position:absolute;inset:0;display:grid;place-items:center;color:var(--muted);font-size:34px}
.watch-poster-label{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:linear-gradient(180deg,rgba(5,5,7,.10),rgba(5,5,7,.58));font-weight:700;letter-spacing:.02em;text-shadow:0 1px 8px rgba(0,0,0,.65)}
.watch-poster-duration{position:absolute;right:10px;bottom:10px;padding:2px 7px;border-radius:5px;background:rgba(8,8,10,.82);color:#fff;font-size:11px;font-weight:700}
.watch-poster.is-unavailable{cursor:default}
button.watch-poster{padding:0;font:inherit;cursor:pointer}
.player-frame{width:100%;aspect-ratio:16/9;display:block;border:1px solid var(--line);border-radius:12px;background:#000;margin:14px 0}
video.player-frame{object-fit:contain}
.watch-source-note{color:var(--muted);font-size:13px;margin:-6px 0 14px}
.player-overlay{position:fixed;inset:0;z-index:70;display:grid;place-items:center;background:rgba(3,3,5,.88);padding:18px}
.player-overlay[hidden]{display:none}
.player-modal{width:min(1024px,100%)}
.player-modal .player-frame{margin:0}
.player-close{display:block;margin:0 0 10px auto;width:38px;height:38px;border:1px solid var(--line);background:var(--panel);color:var(--text);border-radius:9px;font-size:17px;cursor:pointer}
.meta-row{display:flex;gap:16px;flex-wrap:wrap;color:var(--muted);font-size:13px;margin:10px 0 4px}
.fact-list{margin:0 0 6px}.fact-list div{display:grid;grid-template-columns:210px 1fr;gap:12px;padding:7px 0;border-top:1px solid var(--line)}.fact-list dt{color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.08em}.fact-list dd{font-size:13px}@media(max-width:600px){.fact-list div{grid-template-columns:1fr;gap:2px}}
.kw{display:flex;flex-wrap:wrap;gap:7px;margin-top:10px}
.kw a{display:inline-block;padding:6px 9px;background:#211e27;border:1px solid var(--line);border-radius:6px;color:#c9c3ce;font-size:11px}
.kw a:hover{border-color:var(--accent);color:#fff}
a.pill{cursor:pointer;transition:border-color .15s ease,color .15s ease}
a.pill:hover{background:#a1365a;border-color:#c4517a;color:#fff}
footer.site{border-top:1px solid var(--line);padding:18px 0 30px;color:var(--muted);font-size:12px;display:flex;gap:18px;flex-wrap:wrap}
aside.topic-sidebar-wrap{display:none}
.perf-grid{list-style:none;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:12px;margin:14px 0 0;padding:0}
.perf-card{display:flex;flex-direction:column;gap:6px;background:var(--panel);border:1px solid var(--line);border-radius:10px;overflow:hidden;padding-bottom:10px}
.perf-card:hover{border-color:var(--accent)}
.perf-img{width:100%;aspect-ratio:3/4;object-fit:cover;display:block;background:#141118}
.perf-initials{display:grid;place-items:center;font-size:22px;font-weight:700;color:#fff;letter-spacing:.04em}
.perf-card a{font-size:12px;font-weight:600;color:#f0ecf3;padding:0 9px;line-height:1.35}
.perf-card small{font-size:10px;color:var(--muted);padding:0 9px}
</style>
<link rel="alternate" type="application/rss+xml" title="AfterDark — newest listings" href="/feed.xml">
</head>
<body>
<header class="site">
  <a class="brand" href="/">AFTER<span>DARK</span></a>
  <nav class="crumbs"><a href="/">Discover</a>${liveNav ? ` · ${liveNav}` : ""} · <a href="/category/">All topics</a></nav>
</header>
${body}
<footer class="site">
  <span>AfterDark · 18+ adults only</span>
  <a href="/about.html">About</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/contact.html">Contact</a><a href="/report.html">Report content</a>
</footer>
</body>
</html>`;

// The public shell: page-level SEO controls from renderShell(), then the
// separate ownership-verification step (see the separation note above).
export const shell = (params) => ensureVerificationTags(renderShell(params)).html;

