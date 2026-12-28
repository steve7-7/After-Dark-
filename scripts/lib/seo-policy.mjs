// Shared SEO policy helpers for the build-time generators (generate-seo.mjs and
// prerender-shell.mjs). Keep these rules in one place so sitemap.xml, static
// pages and the homepage enforce the same standards everywhere.

export const ADULT_RATING_TAG = '<meta name="rating" content="adult">';

const escapeXml = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");

const escapeAttr = (value = "") =>
  String(value)
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;");

const attrPattern = (attr, value) =>
  new RegExp(`\\b${attr}\\s*=\\s*["']${String(value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i");

/** True when `<meta name="rating" content="adult">` (in any quote/attr order) is present. */
export function hasAdultRating(html = "") {
  const metas = String(html).match(/<meta\b[^>]*>/gi) || [];
  const nameRe = attrPattern("name", "rating");
  const contentRe = attrPattern("content", "adult");
  return metas.some((meta) => nameRe.test(meta) && contentRe.test(meta));
}

/** Ensure `<meta name="rating" content="adult">` is in `<head>` without duplicating it. */
export function ensureAdultRating(html = "") {
  if (hasAdultRating(html)) return { html, added: false };
  const tag = ADULT_RATING_TAG;
  if (/<head[^>]*>/i.test(html)) {
    return { html: html.replace(/<head[^>]*>/i, (open) => `${open}\n${tag}`), added: true };
  }
  return { html: `${tag}\n${html}`, added: true };
}

// Unfinished legal/contact templates contain explicit placeholder prompts that
// must never be advertised to search engines as finished policy pages.
const PLACEHOLDER_PATTERNS = [
  /\[Insert\b/i,
  /\bstarter template\b/i,
  /This template describes possible data practices/i,
  /These draft terms must be adapted/i,
  /Replace the placeholder contact details/i,
];

/** True when a static HTML document still contains unfinished template placeholders. */
export function hasTemplatePlaceholders(html = "") {
  const text = String(html);
  return PLACEHOLDER_PATTERNS.some((re) => re.test(text));
}

/** Read the robots directive from an HTML document's `<head>`, or null if absent. */
export function getRobotsDirective(html = "") {
  const head = String(html).includes("</head>")
    ? String(html).slice(0, String(html).indexOf("</head>"))
    : String(html);
  const match = head.match(/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>/i);
  if (!match) return null;
  const content = match[0].match(/\bcontent\s*=\s*["']([^"']*)["']/i);
  return content ? content[1].trim().toLowerCase() : null;
}

/** Replace or insert `<meta name="robots" content="...">` in `<head>`. */
export function setRobotsMeta(html = "", content = "index,follow") {
  const tag = `<meta name="robots" content="${escapeAttr(content)}">`;
  // Strip every existing robots directive first: a template that ever
  // gains a second one must not leak a conflicting directive alongside
  // the intended one (crawlers may honour the first they see).
  const stripped = html.replace(/<meta\b[^>]*\bname\s*=\s*["']robots["'][^>]*>/gi, "");
  if (/<\/head>/i.test(stripped)) {
    return stripped.replace(/<\/head>/i, `${tag}\n</head>`);
  }
  return `${tag}\n${stripped}`;
}

/**
 * True only when a static HTML page has no unfilled template placeholders and
 * is not explicitly marked `noindex`.
 */
export function isIndexableStaticPage(html = "") {
  if (hasTemplatePlaceholders(html)) return false;
  const robots = getRobotsDirective(html);
  if (robots && /\bnoindex\b/.test(robots)) return false;
  return true;
}

const VALID_LASTMOD = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/;
const HAS_TIMEZONE = /(?:Z|[+-]\d{2}:\d{2})$/;

/**
 * Validate a W3C Datetime `<lastmod>` value; returns "" if missing or malformed.
 * Retained for a future change-tracking ledger (Option B); the sitemap
 * builders below deliberately do not emit `<lastmod>` today (Option A).
 */
export function normaliseLastmod(value) {
  const s = String(value || "").trim();
  if (!VALID_LASTMOD.test(s)) return "";
  const datePart = s.slice(0, 10);
  const parsed = new Date(`${datePart}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== datePart) return "";
  // Keep date-only YYYY-MM-DD unless an explicit timezone offset is present.
  if (s.length === 10 || !HAS_TIMEZONE.test(s)) return datePart;
  return s.replace(" ", "T");
}

/**
 * Build a modern Sitemaps 0.9 XML document:
 *  - only canonical `<loc>` URLs (deduplicated)
 *  - no `<lastmod>` at all (Option A — omit entirely, better than lying):
 *    this build is stateless (nightly rebuild from scratch, no per-URL
 *    first-seen/change ledger), so we have no verifiable date for when a
 *    page's content last changed. The only date on hand, a listing's
 *    provider publish date (`added`), is NOT the page's modification date:
 *    it stays frozen while the page is rebuilt nightly (views, rating,
 *    hub membership), which tells Google "unchanged since <publish date>"
 *    and can suppress re-crawls of changed pages — and a freshly baked URL
 *    for an old video would claim to be years old. Stamping the build date
 *    instead would be the opposite lie (everything changed today) and
 *    equally distrusted. The publish date still belongs where it is
 *    truthful: VideoObject `uploadDate` on /watch/<id>/ pages. Any
 *    `lastmod` field on an entry is therefore ignored here. Revisit only
 *    with a persistent content-hash ledger (Option B).
 *  - no `<changefreq>`, no `<priority>`, no cross-domain `<image:image>`
 */
export function buildSitemapXml(entries = []) {
  const seen = new Set();
  const lines = [];
  for (const entry of entries) {
    const loc = String(entry?.loc || entry || "").trim();
    if (!loc || seen.has(loc)) continue;
    seen.add(loc);
    lines.push(`  <url><loc>${escapeXml(loc)}</loc></url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${lines.join("\n")}\n</urlset>\n`;
}

/**
 * video-sitemap.xml: the same canonical watch URLs as sitemap.xml, each
 * declared with a `<video:video>` extension so Google registers the URL
 * as a video page, not just a web page. Kept in its own file (with the
 * sitemap-video namespace) so sitemap.xml keeps the plain policy above.
 *
 * Google requires per video: thumbnail_loc, title, description, and a
 * playable locator — `content_loc` for a hosted copy (our own media
 * file) or `player_loc` for the provider's embed player. Entries missing
 * all playable locators (or any other required field) are dropped rather
 * than emitted invalid; a listing without a thumbnail or any playable
 * copy still gets its watch page and VideoObject, it just cannot be
 * declared in this file. `thumbnail_loc` may point at the
 * provider CDN for rows whose hosted copy has not been mirrored yet —
 * Google fetches the thumbnail directly either way, and callers pass the
 * hosted URL whenever one is staged.
 */
export function buildVideoSitemapXml(entries = []) {
  const seen = new Set();
  const lines = [];
  for (const entry of entries) {
    const loc = String(entry?.loc || "").trim();
    const thumbnail = String(entry?.thumbnail || "").trim();
    const title = String(entry?.title || "").trim().slice(0, 2048);
    const description = String(entry?.description || "").trim().slice(0, 2048);
    const embed = String(entry?.embed || "").trim();
    // A hosted copy (`content`: our own media file) is the playable
    // locator for owned playback; `player_loc` (the provider embed) is
    // the fallback. Either one satisfies Google, but at least one is
    // required — an entry with neither declares nothing playable.
    const content = String(entry?.content || "").trim();
    if (!loc || !thumbnail || !title || !description || (!content && !embed) || seen.has(loc)) continue;
    seen.add(loc);
    const parts = [
      `      <video:thumbnail_loc>${escapeXml(thumbnail)}</video:thumbnail_loc>`,
      `      <video:title>${escapeXml(title)}</video:title>`,
      `      <video:description>${escapeXml(description)}</video:description>`,
    ];
    if (content) parts.push(`      <video:content_loc>${escapeXml(content)}</video:content_loc>`);
    if (embed) {
      parts.push(`      <video:player_loc allow_embed="${entry.allowEmbed === false ? "no" : "yes"}">${escapeXml(embed)}</video:player_loc>`);
    }
    // Google accepts durations of 1..28800 seconds (8 hours) only; anything
    // longer (compilations run to 11h+) omits the optional tag instead of
    // invalidating the entry in Search Console.
    const duration = Math.trunc(Number(entry.durationSec));
    if (Number.isFinite(duration) && duration >= 1 && duration <= 28800) {
      parts.push(`      <video:duration>${duration}</video:duration>`);
    }
    const publicationDate = String(entry.publicationDate || "").trim();
    if (publicationDate) {
      parts.push(`      <video:publication_date>${escapeXml(publicationDate)}</video:publication_date>`);
    }
    for (const tag of (Array.isArray(entry.tags) ? entry.tags : []).slice(0, 32)) {
      const clean = String(tag || "").trim().slice(0, 255);
      if (clean) parts.push(`      <video:tag>${escapeXml(clean)}</video:tag>`);
    }
    // Every listing on this adult catalogue is 18+ material.
    parts.push("      <video:family_friendly>no</video:family_friendly>");
    lines.push(`  <url>\n    <loc>${escapeXml(loc)}</loc>\n    <video:video>\n${parts.join("\n")}\n    </video:video>\n  </url>`);
  }
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.0">\n${lines.join("\n")}${lines.length ? "\n" : ""}</urlset>\n`;
}

/**
 * Append canonical URLs to an existing sitemap.xml string, avoiding duplicates
 * and never injecting ignored tags (`changefreq`, `priority`) or any `lastmod`
 * (see buildSitemapXml: omitted entirely rather than stale or faked). Any
 * `lastmod` field on an addition is ignored.
 */
export function appendSitemapUrls(xml = "", additions = []) {
  const base = String(xml || "");
  const existing = new Set(
    [...base.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim()),
  );
  const fresh = [];
  for (const item of additions) {
    const loc = String(item?.loc || item?.url || item || "").trim();
    if (!loc || existing.has(loc)) continue;
    existing.add(loc);
    fresh.push(`  <url><loc>${escapeXml(loc)}</loc></url>`);
  }
  if (!fresh.length) return base;
  if (base.includes("</urlset>")) {
    return base.replace(/<\/urlset>\s*$/, `${fresh.join("\n")}\n</urlset>\n`);
  }
  return buildSitemapXml([
    ...[...existing].map((loc) => ({ loc })),
  ]);
}

/** Remove specific `<url><loc>...</loc>...</url>` entries from an existing sitemap.xml string. */
export function removeSitemapUrls(xml = "", locsToRemove = []) {
  const removeSet = new Set(locsToRemove.map((loc) => String(loc).trim()).filter(Boolean));
  if (!removeSet.size || !xml) return xml;
  return String(xml).replace(/[ \t]*<url>\s*<loc>([^<]+)<\/loc>[\s\S]*?<\/url>\r?\n?/g, (match, loc) => {
    const decoded = String(loc)
      .replace(/&amp;/g, "&")
      .replace(/&apos;|&#39;/g, "'")
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .trim();
    return removeSet.has(decoded) || removeSet.has(String(loc).trim()) ? "" : match;
  });
}
