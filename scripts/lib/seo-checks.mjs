// Build-time SEO invariants over the generated dist/ tree.
//
// The generators (generate-seo.mjs, prerender-shell.mjs) emit thousands of
// pages whose correctness is easy to break with a one-line template change:
// a stray canonical link inherited from the Vite homepage template, noindex
// leaking onto a canonical page, a hub canonicalising to the homepage.
// This module audits the finished HTML against the rules those accidents
// violate, and scripts/check-seo.mjs turns any violation into a failed
// build:
//
//   1. A canonical (non-stub) watch page must never contain noindex.
//   2. No generated page may carry multiple canonical tags.
//   3. A category page's canonical must be its own URL (never the homepage).
//   4. Every indexable (sitemap) URL must have exactly its own canonical.
//   5. No sitemap URL may be marked noindex.
//   6. Every generated page carries at most one robots directive, and
//      exactly one canonical pointing at itself (template-inherited
//      homepage metadata is the classic leak here).
//
// Sitemap URLs must also resolve to a generated file (the HTML Google
// receives), sitemap locs must not repeat, and video-sitemap durations
// must stay inside Google's 1..28800 second range. Deliberate exemptions:
// the 404 shell (no canonical by design, never in the sitemap), headless
// files such as search-engine verification tokens, and legacy bare-id
// watch stubs (noindex + meta-refresh to the canonical page by design).

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";

function canonicalHrefs(html) {
  const hrefs = [];
  for (const match of html.matchAll(/<link\b[^>]*>/gi)) {
    const tag = match[0];
    if (!/rel="canonical"/i.test(tag)) continue;
    hrefs.push(tag.match(/href="([^"]*)"/i)?.[1] || "");
  }
  return hrefs;
}

function robotsMetaTags(html) {
  return [...html.matchAll(/<meta\b[^>]*>/gi)]
    .map((m) => m[0])
    .filter((tag) => /name="robots"/i.test(tag));
}

const hasNoindex = (html) => robotsMetaTags(html).some((tag) => /noindex/i.test(tag));
const isStub = (html) => /http-equiv="refresh"/i.test(html);

async function listHtmlFiles(dir, baseDir = dir) {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out = [];
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await listHtmlFiles(full, baseDir)));
    else if (entry.isFile() && entry.name.endsWith(".html")) out.push(path.relative(baseDir, full));
  }
  return out;
}

async function readText(filePath) {
  try {
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

/** Run `worker` over `items` in small concurrent batches (dist has ~13k files). */
async function mapBatches(items, worker) {
  const BATCH = 32;
  for (let i = 0; i < items.length; i += BATCH) {
    await Promise.all(items.slice(i, i + BATCH).map(worker));
  }
}

/**
 * Audit a generated dist directory. Returns { violations, stats } where
 * violations is a list of human-readable problems (empty when clean) and
 * stats counts what was checked.
 */
export async function collectSeoViolations({ distDir, baseUrl }) {
  const violations = [];
  const stats = { sitemapUrls: 0, watchPages: 0, htmlPages: 0 };
  const base = String(baseUrl || "").replace(/\/+$/, "");
  const homeUrl = `${base}/`;

  // --- Sitemap pass: rules 4/5 support — existence, duplicates, noindex -
  const sitemapXml = await readText(path.join(distDir, "sitemap.xml"));
  if (sitemapXml === null) {
    violations.push("sitemap.xml is missing — the SEO checker requires a generated sitemap");
    return { violations, stats };
  }
  const locs = [...sitemapXml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].trim());
  stats.sitemapUrls = locs.length;
  const seen = new Set();
  for (const loc of locs) {
    if (seen.has(loc)) violations.push(`duplicate sitemap loc: ${loc}`);
    seen.add(loc);
  }
  await mapBatches(locs, async (loc) => {
    if (!loc.startsWith(base)) {
      violations.push(`sitemap loc outside the canonical domain: ${loc}`);
      return;
    }
    const locPath = loc.slice(base.length);
    const file = locPath === "/"
      ? path.join(distDir, "index.html")
      : locPath.endsWith("/")
        ? path.join(distDir, locPath, "index.html")
        : path.join(distDir, locPath);
    const html = await readText(file);
    if (html === null) {
      violations.push(`sitemap URL has no generated file: ${loc}`);
      return;
    }
    if (hasNoindex(html)) {
      violations.push(`sitemap URL is marked noindex: ${loc}`);
    }
  });

  // --- Watch pass: rule 1 over every generated watch document -----------
  const watchFiles = await listHtmlFiles(path.join(distDir, "watch"), distDir);
  stats.watchPages = watchFiles.length;
  await mapBatches(watchFiles, async (rel) => {
    const html = await readText(path.join(distDir, rel));
    if (html === null) return;
    const posixRel = rel.split(path.sep).join("/");
    // Legacy bare-id stubs are noindex by design (they refresh to the
    // canonical slugged page); every other watch page is a canonical
    // video page and must never carry noindex.
    if (!isStub(html) && hasNoindex(html)) {
      violations.push(`canonical video page contains noindex: /${posixRel}`);
    }
  });

  // --- Full scan: rules 2, 3, 4, 6 over every generated page ------------
  // The Vite template ships homepage canonical/robots metadata; any
  // generator that reuses that head without replacing it correctly leaks
  // the homepage's directives onto the page. Scanning the whole dist tree
  // (not just known page families) is what catches the next family added.
  const allHtml = await listHtmlFiles(distDir);
  await mapBatches(allHtml, async (rel) => {
    const posixRel = rel.split(path.sep).join("/");
    if (posixRel === "404.html") return; // by design: no canonical (see header)
    const html = await readText(path.join(distDir, rel));
    if (html === null || !/<head[\s>]/i.test(html)) return; // verification token files
    stats.htmlPages += 1;
    const ownUrl = posixRel === "index.html"
      ? homeUrl
      : posixRel.endsWith("/index.html")
        ? `${base}/${posixRel.slice(0, -"index.html".length)}`
        : `${base}/${posixRel}`;
    const canonicals = canonicalHrefs(html);
    if (canonicals.length === 0) {
      violations.push(`generated page has no canonical: /${posixRel}`);
    } else if (canonicals.length > 1) {
      violations.push(`multiple canonical tags (${canonicals.length}) on generated page: /${posixRel}`);
    } else if (!isStub(html) && canonicals[0] !== ownUrl) {
      violations.push(
        posixRel.startsWith("category/") && canonicals[0] === homeUrl
          ? `category page canonicalizes to the homepage: ${ownUrl}`
          : `canonical mismatch on generated page: /${posixRel} declares ${canonicals[0] || "(empty)"} (expected ${ownUrl})`,
      );
    }
    const robotsTags = robotsMetaTags(html);
    if (robotsTags.length > 1) {
      violations.push(`multiple robots directives (${robotsTags.length}) on generated page: /${posixRel}`);
    }
  });

  // --- Video sitemap durations stay inside Google's 1..28800s range -----
  const videoSitemapXml = await readText(path.join(distDir, "video-sitemap.xml"));
  if (videoSitemapXml !== null) {
    for (const match of videoSitemapXml.matchAll(/<video:duration>(\d+)<\/video:duration>/g)) {
      const seconds = Number(match[1]);
      if (!Number.isFinite(seconds) || seconds < 1 || seconds > 28800) {
        violations.push(`video-sitemap duration out of range (1..28800): ${match[1]}`);
      }
    }
  }

  return { violations: [...new Set(violations)], stats };
}
