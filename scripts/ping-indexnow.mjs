// Pings IndexNow with the URLs most likely to have changed after a deploy,
// so the participating engines (Bing, Yandex, Seznam, Naver, …) learn about
// fresh pages immediately instead of waiting for the next crawl. Google is
// NOT an IndexNow participant and never receives these pings.
//
// Selection matters: pinging the entire sitemap (~5,000+ watch pages) after
// every nightly rebuild floods the participating engines' crawl queues with
// unchanged URLs, which shows up there as endless "discovered, not yet
// indexed" backlogs. So the ping carries the non-watch URLs (homepage,
// hubs, collections, profiles — these genuinely rotate every build) plus
// only the newest watch pages, taken from dist/feed.xml (the newest-50
// digest generate-seo.mjs builds). Everything else rides normal crawling.
//
// The key lives in public/<32-hex>.txt and is served from the site root by
// the deployment, so this must run AFTER the deploy step in the workflow.
// IndexNow keys are public by design — verification works by fetching the
// keyLocation, not by keeping the key secret. Several 32-hex verification
// files live in public/ and every one's contents equal its own stem, so any
// of them verifies; findIndexNowKeyFile picks alphabetically first so the
// choice is stable across filesystems (readdir order is not specified).
//
// Never fails the workflow: the site is already deployed when this runs.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { SITE } from "../src/content.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const PUBLIC = path.join(ROOT, "public");
// IndexNow caps one request at 10,000 URLs; the rest rides the next ping.
const MAX_URLS = 10000;

/** Alphabetically first 32-hex `.txt` file name, or undefined. */
export function findIndexNowKeyFile(fileNames) {
  return [...fileNames].sort().find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
}

/**
 * URLs worth an IndexNow ping: every non-watch sitemap URL plus watch URLs
 * that appear in the newest-listings feed. Order follows the sitemap.
 * Returns { urls, total } where total is the full sitemap count.
 */
export function selectPingUrls(sitemapXml, feedXml = "") {
  const all = [...String(sitemapXml).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  const freshWatch = new Set(
    [...String(feedXml).matchAll(/<link>([^<]+)<\/link>/g)]
      .map((m) => m[1])
      .filter((u) => u.includes("/watch/")),
  );
  const urls = all.filter((u) => !u.includes("/watch/") || freshWatch.has(u));
  return { urls, total: all.length };
}

async function main() {
  const files = await readdir(PUBLIC);
  const keyFile = findIndexNowKeyFile(files);
  if (!keyFile) {
    console.warn("indexnow: no <32-hex>.txt key file in public/ — skipping ping.");
    return;
  }
  const key = keyFile.slice(0, -".txt".length);

  let sitemapXml;
  try {
    sitemapXml = await readFile(path.join(DIST, "sitemap.xml"), "utf8");
  } catch {
    console.warn("indexnow: dist/sitemap.xml missing — skipping ping.");
    return;
  }
  let feedXml = "";
  try {
    feedXml = await readFile(path.join(DIST, "feed.xml"), "utf8");
  } catch {
    console.warn("indexnow: dist/feed.xml missing — pinging non-watch URLs only.");
  }
  const { urls, total } = selectPingUrls(sitemapXml, feedXml);
  if (!urls.length) {
    console.warn("indexnow: no URLs selected for ping — skipping.");
    return;
  }

  const payload = {
    host: new URL(SITE.baseUrl).host,
    key,
    keyLocation: `${SITE.baseUrl}/${keyFile}`,
    urlList: urls.slice(0, MAX_URLS),
  };

  try {
    const res = await fetch("https://api.indexnow.org/indexnow", {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=utf-8" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(30000),
    });
    console.log(`indexnow: pinged ${payload.urlList.length}/${urls.length} selected URLs (${total} in sitemap) — HTTP ${res.status}`);
    if (urls.length > MAX_URLS) {
      console.warn(`indexnow: selection exceeds ${MAX_URLS} URLs; the remainder rides the next ping.`);
    }
  } catch (err) {
    console.warn(`indexnow: ping failed (${err.message}) — non-fatal.`);
  }
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((err) => {
    console.warn(`indexnow: ${err.message} — non-fatal.`);
  });
}
