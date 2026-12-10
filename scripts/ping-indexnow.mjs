// Pings IndexNow with the URLs from dist/sitemap.xml after a deploy, so the
// participating engines (Bing, Yandex, Seznam, Naver, …) learn about the
// fresh pages immediately instead of waiting for the next crawl.
//
// The key lives in public/<32-hex>.txt and is served from the site root by
// the deployment, so this must run AFTER the deploy step in the workflow.
// IndexNow keys are public by design — verification works by fetching the
// keyLocation, not by keeping the key secret.
//
// Never fails the workflow: the site is already deployed when this runs.

import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../src/content.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");
const PUBLIC = path.join(ROOT, "public");
// IndexNow caps one request at 10,000 URLs; the rest rides the next ping.
const MAX_URLS = 10000;

async function main() {
  // The key file is the source of truth: whatever the site serves at
  // /<key>.txt is what IndexNow will fetch to verify.
  const files = await readdir(PUBLIC);
  const keyFile = files.find((f) => /^[0-9a-f]{32}\.txt$/.test(f));
  if (!keyFile) {
    console.warn("indexnow: no <32-hex>.txt key file in public/ — skipping ping.");
    return;
  }
  const key = keyFile.slice(0, -".txt".length);

  let xml;
  try {
    xml = await readFile(path.join(DIST, "sitemap.xml"), "utf8");
  } catch {
    console.warn("indexnow: dist/sitemap.xml missing — skipping ping.");
    return;
  }
  const urls = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
  if (!urls.length) {
    console.warn("indexnow: sitemap has no URLs — skipping ping.");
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
    console.log(`indexnow: pinged ${payload.urlList.length}/${urls.length} URLs — HTTP ${res.status}`);
    if (urls.length > MAX_URLS) {
      console.warn(`indexnow: sitemap exceeds ${MAX_URLS} URLs; the remainder rides the next ping.`);
    }
  } catch (err) {
    console.warn(`indexnow: ping failed (${err.message}) — non-fatal.`);
  }
}

main().catch((err) => {
  console.warn(`indexnow: ${err.message} — non-fatal.`);
});
