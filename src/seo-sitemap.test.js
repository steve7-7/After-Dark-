import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  ADULT_RATING_TAG, appendSitemapUrls, buildSitemapXml, buildVideoSitemapXml, ensureAdultRating,
  hasAdultRating, hasTemplatePlaceholders, isIndexableStaticPage, normaliseLastmod,
  removeSitemapUrls, setRobotsMeta,
} from "../scripts/lib/seo-policy.mjs";
import { LIVE_DIRECTORY, LIVE_ROOM } from "./live.js";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const BASE = "https://afterdark.hyper.co.ke";

let server;
let port;
const directories = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url, "http://fixture.test");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/categories/") {
      res.end(JSON.stringify({
        categories: [
          { name: "Amateur", slug: "amateur" },
          { name: "QuietTopic", slug: "quiettopic" },
        ],
      }));
      return;
    }
    if (url.pathname === "/video/search/") {
      const q = (url.searchParams.get("query") || "").toLowerCase();
      if (q === "amateur") {
        res.end(JSON.stringify({
          total_count: 2,
          videos: [
            {
              id: "aaaaaaaaaaa",
              title: "Dated Listing",
              added: "2025-11-10 14:22:00",
              length_min: "10:05",
              length_sec: 605,
              views: 42000,
              rate: "94%",
              default_thumb: { src: "https://static.example/cdn/amateur-thumb.jpg" },
            },
            {
              id: "bbbbbbbbbbb",
              title: "Older Listing",
              added: "2025-10-05 09:00:00",
              length_min: "08:15",
              length_sec: 495,
              views: 18000,
              rate: "90%",
              default_thumb: { src: "https://static.example/cdn/undated-thumb.jpg" },
            },
          ],
        }));
        return;
      }
      if (url.pathname.includes("/video/search/")) {
        const order = url.searchParams.get("order");
        if (order === "latest") {
          res.end(JSON.stringify({
            total_count: 1,
            videos: [
              {
                id: "ccccccccccc",
                title: "Latest Fixture Clip",
                added: "2025-12-01 08:00:00",
                length_min: "05:00",
                length_sec: 300,
                views: 9000,
                rate: "92%",
                default_thumb: { src: "https://static.example/cdn/latest.jpg" },
              },
            ],
          }));
          return;
        }
      }
      res.end(JSON.stringify({ total_count: 0, videos: [] }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
});

afterEach(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories.length = 0;
});

async function runFullBuild() {
  const dist = await mkdtemp(path.join(tmpdir(), "afterdark-seo-"));
  directories.push(dist);
  const index = await readFile(path.join(ROOT, "index.html"), "utf8");
  await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
  await cp(path.join(ROOT, "public"), dist, { recursive: true });
  // Pre-seed sitemap.xml with a stale /live/room/ entry and changefreq/priority
  // to prove prerender-shell.mjs cleans them out even if stale XML existed.
  await writeFile(
    path.join(dist, "sitemap.xml"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${BASE}/live/room/</loc><changefreq>daily</changefreq><priority>0.6</priority></url></urlset>\n`,
  );

  const env = {
    ...process.env,
    AFTERDARK_DIST: dist,
    AFTERDARK_API: `http://127.0.0.1:${port}`,
    AFTERDARK_MAX_REQUESTS: "4",
    AFTERDARK_REQUIRE_LISTINGS: "0",
    AFTERDARK_ARCHIVE_LISTINGS: "0",
  };
  await run(process.execPath, ["scripts/generate-seo.mjs"], { cwd: ROOT, env });
  await run(process.execPath, ["scripts/prerender-shell.mjs"], { cwd: ROOT, env });
  return dist;
}

const read = (dist, rel) => readFile(path.join(dist, rel), "utf8");

describe("SEO policy helpers", () => {
  it("normalises only genuine calendar dates and rejects invalid ones", () => {
    expect(normaliseLastmod("2025-11-10 14:22:00")).toBe("2025-11-10");
    expect(normaliseLastmod("2024-02-29")).toBe("2024-02-29");
    expect(normaliseLastmod("2026-02-31")).toBe("");
    expect(normaliseLastmod("")).toBe("");
    expect(normaliseLastmod(undefined)).toBe("");
    expect(normaliseLastmod("not-a-date")).toBe("");
  });

  it("detects unfinished template placeholders and manages adult rating / robots tags", () => {
    expect(hasTemplatePlaceholders("<p>[Insert legal name]</p>")).toBe(true);
    expect(hasTemplatePlaceholders("<p>This page is a starter template.</p>")).toBe(true);
    expect(hasTemplatePlaceholders("<p>Complete about page with no placeholders.</p>")).toBe(false);

    const withoutRating = "<html><head><title>X</title></head><body></body></html>";
    const ratedOnce = ensureAdultRating(withoutRating);
    expect(ratedOnce.added).toBe(true);
    expect(hasAdultRating(ratedOnce.html)).toBe(true);
    const ratedTwice = ensureAdultRating(ratedOnce.html);
    expect(ratedTwice.added).toBe(false);
    expect((ratedTwice.html.match(/name="rating"/g) || []).length).toBe(1);
    expect(ADULT_RATING_TAG).toContain('content="adult"');

    expect(isIndexableStaticPage('<head><meta name="robots" content="noindex,follow"></head>')).toBe(false);
    expect(isIndexableStaticPage('<head><meta name="robots" content="index,follow"></head><p>[Insert date]</p>')).toBe(false);
    expect(isIndexableStaticPage('<head><meta name="robots" content="index,follow"></head><p>Ready.</p>')).toBe(true);

    expect(setRobotsMeta('<head><meta name="robots" content="index,follow"></head>', "noindex,follow"))
      .toBe('<head><meta name="robots" content="noindex,follow">\n</head>');
    // Duplicated directives in the source collapse to exactly one.
    expect(setRobotsMeta('<head><meta name="robots" content="index,follow"><meta name="robots" content="noindex"></head>', "index,follow"))
      .toBe('<head><meta name="robots" content="index,follow">\n</head>');
  });

  it("builds clean Sitemaps 0.9 XML without lastmod, changefreq, priority, or cross-domain image tags", () => {
    // Option A: <lastmod> is omitted entirely. Even when a caller supplies a
    // date (e.g. a listing publish date, which is NOT the page's modification
    // date), the builders must ignore it — a frozen/stale date suppresses
    // re-crawls of changed pages, and a build date would be fake.
    const xml = buildSitemapXml([
      { loc: `${BASE}/`, lastmod: "2026-12-24" },
      { loc: `${BASE}/watch/aaaaaaaaaaa/`, lastmod: "2025-11-10" },
      { loc: `${BASE}/watch/bbbbbbbbbbb/`, lastmod: "" },
      { loc: `${BASE}/live/room/` },
    ]);
    expect(xml).not.toMatch(/<changefreq>|<priority>|xmlns:image|<image:image/);
    expect(xml).not.toContain("<lastmod>");
    expect(xml).toContain(`<loc>${BASE}/</loc></url>`);
    expect(xml).toContain(`<loc>${BASE}/watch/aaaaaaaaaaa/</loc></url>`);
    expect(xml).toContain(`<loc>${BASE}/watch/bbbbbbbbbbb/</loc></url>`);

    const updated = removeSitemapUrls(
      appendSitemapUrls(xml, [{ loc: `${BASE}/live/`, lastmod: "2026-12-24" }, { loc: `${BASE}/live/` }]),
      [`${BASE}/live/room/`],
    );
    expect(updated).toContain(`<loc>${BASE}/live/</loc></url>`);
    expect(updated).not.toContain("<lastmod>");
    expect(updated).not.toContain(`<loc>${BASE}/live/room/</loc>`);
  });
});

describe("all five live sitemap & SEO fixes end-to-end", () => {
  it("adds <meta name='rating' content='adult'> to index.html and every public/*.html page", async () => {
    const indexHtml = await readFile(path.join(ROOT, "index.html"), "utf8");
    expect(hasAdultRating(indexHtml)).toBe(true);
    for (const file of ["about.html", "privacy.html", "terms.html", "contact.html", "report.html"]) {
      const html = await readFile(path.join(ROOT, "public", file), "utf8");
      expect(hasAdultRating(html), `${file} must contain <meta name="rating" content="adult">`).toBe(true);
    }
    const aboutHtml = await readFile(path.join(ROOT, "public", "about.html"), "utf8");
    expect(hasTemplatePlaceholders(aboutHtml)).toBe(false);
    expect(isIndexableStaticPage(aboutHtml)).toBe(true);
    for (const file of ["privacy.html", "terms.html", "contact.html", "report.html"]) {
      const html = await readFile(path.join(ROOT, "public", file), "utf8");
      expect(hasTemplatePlaceholders(html), `${file} still carries operator placeholders`).toBe(true);
      expect(isIndexableStaticPage(html), `${file} must not be indexable while placeholders remain`).toBe(false);
    }
  });

  it("gives every public static page the five core OG tags matching its canonical", async () => {
    for (const file of ["about.html", "privacy.html", "terms.html", "contact.html", "report.html"]) {
      const html = await readFile(path.join(ROOT, "public", file), "utf8");
      const head = html.split("</head>")[0];
      const canonical = head.match(/<link rel="canonical" href="([^"]+)">/)?.[1];
      expect(canonical, `${file} needs a canonical for og:url`).toBeTruthy();
      for (const prop of ["og:title", "og:description", "og:image", "og:url", "og:type"]) {
        expect(head, `${file} must contain ${prop}`).toContain(`property="${prop}"`);
      }
      expect(head).toContain(`<meta property="og:url" content="${canonical}">`);
      expect(head).toContain('<meta property="og:type" content="website">');
      expect(head).toContain('<meta property="og:image" content="https://afterdark.hyper.co.ke/og-cover.jpg">');
    }
  });

  it("fixes all 5 sitemap & SEO issues in the generated dist/ output", async () => {
    const dist = await runFullBuild();
    const sitemap = await read(dist, "sitemap.xml");

    // Fix 2 & Fix 4: no cross-domain image sitemap tags, no changefreq, no priority.
    expect(sitemap).not.toMatch(/xmlns:image|<image:image|<image:loc|static\.example\/cdn/);
    expect(sitemap).not.toMatch(/<changefreq>|<priority>/);

    // Fix 1 (Option A): no <lastmod> anywhere in the sitemap. Dated and
    // undated watch pages, hubs, static pages and /live/ are all loc-only —
    // a stale publish date must never masquerade as a page modification date.
    expect(sitemap).not.toContain("<lastmod>");
    expect(sitemap).toContain(`<url><loc>${BASE}/watch/dated-listing-aaaaaaaaaaa/</loc></url>`);
    expect(sitemap).toContain(`<url><loc>${BASE}/watch/older-listing-bbbbbbbbbbb/</loc></url>`);
    expect(sitemap).toContain(`<url><loc>${BASE}/</loc></url>`);
    expect(sitemap).toContain(`<url><loc>${BASE}/category/amateur/</loc></url>`);
    expect(sitemap).toContain(`<url><loc>${BASE}/live/</loc></url>`);
    // The publish date is not lost — it still appears where it is truthful:
    // as uploadDate in the dated listing's VideoObject structured data.
    const watchHtml = await read(dist, "watch/dated-listing-aaaaaaaaaaa/index.html");
    expect(watchHtml).toContain('"uploadDate":"2025-11-10"');
    // Watch pages carry original, metadata-derived content: factual About
    // copy, a Listing details table with source attribution, and related
    // listings genuinely sharing this listing's topic (both fixtures are
    // Amateur). Exact figures come from the fixture payload.
    expect(watchHtml).toContain(">About this listing<");
    expect(watchHtml).toContain("42,000");
    expect(watchHtml).toContain("10 November 2025");
    expect(watchHtml).toContain("10m 5s");
    expect(watchHtml).toContain("Listing details");
    expect(watchHtml).toContain("aaaaaaaaaaa");
    expect(watchHtml).toContain("Related listings");
    expect(watchHtml).toContain('href="/watch/older-listing-bbbbbbbbbbb/"');
    // Beyond the API facts, the watch page carries original archive-context
    // analysis computed from this build's own index (rank under its lead
    // topic, view percentile) — not provider copy.
    expect(watchHtml).toContain("Archive context, computed from AfterDark's stored catalogue");
    expect(watchHtml).toContain("stored listings under “Amateur” by recorded views");

    // Populated hubs carry original, per-topic browsing notes (median
    // runtime computed from the hub's own rows) and a meta description
    // built from the same computed stats, so hubs differ in substance.
    const amateurHubHtml = await read(dist, "category/amateur/index.html");
    expect(amateurHubHtml).toContain("Browsing Amateur on AfterDark");
    expect(amateurHubHtml).toContain(">Typical runtime<");
    expect(amateurHubHtml).toContain("10m 5s (median across the listings baked into this hub)");
    expect(amateurHubHtml).toContain("typical runtime 10m 5s");

    // Five core OG tags in <head> on every generated document. The only
    // exceptions: 404.html omits og:url by design (it must not claim an
    // arbitrary missing URL is the homepage), and the hash-named
    // verification token files are plain tokens, not documents.
    const CORE_OG = ["og:title", "og:description", "og:image", "og:url", "og:type"];
    const TOKEN_FILES = new Set([
      "927b39da44c5e216e849e634e486d0f0cc9aaa2f.html",
      "ea71ca6b838074d35953e7d94d97a27941fb6f90.html",
    ]);
    const htmlFiles = [];
    const walk = async (dir) => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) await walk(full);
        else if (entry.name.endsWith(".html")) htmlFiles.push(path.relative(dist, full));
      }
    };
    await walk(dist);
    expect(htmlFiles.length).toBeGreaterThan(0);
    // P0: canonical + robots directives must agree with the sitemap and with
    // each page's own URL, on every generated document. 404.html is the one
    // designed exception (no canonical, never in the sitemap).
    const sitemapLocs = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]));
    const expectedUrl = (rel) => {
      if (rel === "index.html") return `${BASE}/`;
      if (rel === "404.html") return null;
      let m;
      if ((m = rel.match(/^category\/(.+)\/page\/(\d+)\/index\.html$/))) return `${BASE}/category/${m[1]}/page/${m[2]}/`;
      if ((m = rel.match(/^category\/(.+)\/index\.html$/))) return `${BASE}/category/${m[1]}/`;
      if ((m = rel.match(/^watch\/(.+)\/index\.html$/))) return `${BASE}/watch/${m[1]}/`;
      if ((m = rel.match(/^performers\/(.+)\/index\.html$/))) return `${BASE}/performers/${m[1]}/`;
      if ((m = rel.match(/^videos\/(.+)\/index\.html$/))) return `${BASE}/videos/${m[1]}/`;
      if ((m = rel.match(/^live\/(.+)\/index\.html$/))) return `${BASE}/live/${m[1]}/`;
      if (rel === "category/index.html") return `${BASE}/category/`;
      if (rel === "live/index.html") return `${BASE}/live/`;
      if (rel === "browse/index.html") return `${BASE}/browse/`;
      if (rel === "performers/index.html") return `${BASE}/performers/`;
      if (/^\w+\.html$/.test(rel)) return `${BASE}/${rel}`;
      return null;
    };
    for (const rel of htmlFiles) {
      if (TOKEN_FILES.has(rel)) continue;
      const html = await read(dist, rel);
      const head = html.split("</head>")[0];
      if (/^watch\/[A-Za-z0-9]{11}\/index\.html$/.test(rel) && head.includes('http-equiv="refresh"')) {
        // Legacy id-only watch URL: a redirect stub to the canonical title
        // URL. It canonicalizes to the slug page (checked here) and stays
        // out of the sitemap; the slug page itself gets the full checks.
        const stubCanonical = head.match(/<link rel="canonical" href="([^"]+)"/)?.[1] || "";
        expect(stubCanonical, `${rel} stub must canonicalize to its title URL`).toMatch(/\/watch\/[a-z0-9-]+-[A-Za-z0-9]{11}\/$/);
        expect(sitemapLocs.has(expectedUrl(rel)), `${rel} stub must not be in sitemap.xml`).toBe(false);
        continue;
      }
      for (const prop of CORE_OG) {
        if (rel === "404.html" && prop === "og:url") continue;
        expect(head, `${rel} must contain ${prop}`).toContain(`property="${prop}"`);
      }
      expect((html.match(/<h1[\s>]/g) || []).length, `${rel} must have exactly one h1`).toBe(1);
      const cans = [...head.matchAll(/<link rel="canonical" href="([^"]+)"\s*\/?>/g)].map((m) => m[1]);
      if (rel === "404.html") {
        expect(cans, "404.html must not claim a canonical URL").toEqual([]);
        continue;
      }
      const exp = expectedUrl(rel);
      expect(exp, `unmapped generated file ${rel}`).toBeTruthy();
      expect(cans, `${rel} must declare exactly its own URL as canonical`).toEqual([exp]);
      const ogUrl = head.match(/property="og:url" content="([^"]+)"/)?.[1];
      if (ogUrl) expect(ogUrl, `${rel} og:url must equal its canonical`).toBe(exp);
      const robots = head.match(/name="robots" content="([^"]+)"/)?.[1] || "";
      if (/noindex/.test(robots)) {
        expect(sitemapLocs.has(exp), `${rel} is noindex but present in sitemap.xml`).toBe(false);
      } else {
        expect(sitemapLocs.has(exp), `${rel} is indexable but missing from sitemap.xml`).toBe(true);
      }
    }
    // og:type is "website" generically and "video.other" only on watch pages.
    expect(watchHtml).toContain('<meta property="og:type" content="video.other">');
    const hubHead = (await read(dist, "category/amateur/index.html")).split("</head>")[0];
    expect(hubHead).toContain('<meta property="og:type" content="website">');
    // Category differentiation: the hub prose carries its factual added-date
    // span, and page 1 slices a newest-additions grid (added-date order,
    // 10 Nov 2025 listing before 5 Oct 2025) distinct from most-popular.
    const hubFull = await read(dist, "category/amateur/index.html");
    expect(hubFull).toContain("between 5 October 2025 and 10 November 2025");
    expect(hubFull).toContain("Newest additions on this hub");
    const newestSection = hubFull.split("Newest additions on this hub")[1] || "";
    expect(newestSection.indexOf("/watch/dated-listing-aaaaaaaaaaa/")).toBeLessThan(newestSection.indexOf("/watch/older-listing-bbbbbbbbbbb/"));

    // Hub prose is deterministic (no nightly build date injected into copy).
    const hubHtml = await read(dist, "category/amateur/index.html");
    expect(hubHtml).toContain('name="robots" content="index,follow"');
    expect(hubHtml).not.toMatch(/when the page was built on \d{4}-\d{2}-\d{2}/);

    // Fix 3a: /live/ is indexable and in sitemap; /live/room/ is noindex,follow and NOT in sitemap.
    const liveDirHtml = await read(dist, "live/index.html");
    const liveRoomHtml = await read(dist, "live/room/index.html");
    expect(liveDirHtml).toContain('name="robots" content="index,follow,max-image-preview:large"');
    expect(hasAdultRating(liveDirHtml)).toBe(true);
    expect(liveRoomHtml).toContain('name="robots" content="noindex,follow"');
    expect(hasAdultRating(liveRoomHtml)).toBe(true);
    expect(sitemap).toContain(`<loc>${BASE}${LIVE_DIRECTORY.path}</loc>`);
    expect(sitemap).not.toContain(`<loc>${BASE}${LIVE_ROOM.path}</loc>`);

    // Fix 3b: empty category hub is reachable (200 HTML) with noindex,follow, excluded from sitemap & CollectionPage hasPart.
    const emptyHubHtml = await read(dist, "category/quiettopic/index.html");
    expect(emptyHubHtml).toContain('name="robots" content="noindex,follow"');
    expect(sitemap).toContain(`<loc>${BASE}/category/amateur/</loc>`);
    expect(sitemap).not.toContain(`<loc>${BASE}/category/quiettopic/</loc>`);
    const catIndexHtml = await read(dist, "category/index.html");
    expect(catIndexHtml).toContain(`"url":"${BASE}/category/amateur/"`);
    expect(catIndexHtml).not.toContain(`"url":"${BASE}/category/quiettopic/"`);

    // Empty sort pages & empty /performers are noindex,follow and excluded from sitemap.
    expect(sitemap).not.toContain(`<loc>${BASE}/performers</loc>`);
    expect(sitemap).not.toContain(`<loc>${BASE}/videos/most-popular/</loc>`);
    expect(sitemap).toContain(`<loc>${BASE}/videos/latest/</loc>`);

    // Fix 3c: completed about.html is indexed & in sitemap; unfinished placeholder pages are noindex,follow & excluded.
    const aboutDist = await read(dist, "about.html");
    expect(hasAdultRating(aboutDist)).toBe(true);
    expect(aboutDist).toContain('name="robots" content="index,follow"');
    expect(sitemap).toContain(`<loc>${BASE}/about.html</loc>`);
    for (const file of ["privacy.html", "terms.html", "contact.html", "report.html"]) {
      const distPage = await read(dist, file);
      expect(hasAdultRating(distPage)).toBe(true);
      expect(distPage).toContain('name="robots" content="noindex,follow"');
      expect(sitemap).not.toContain(`<loc>${BASE}/${file}</loc>`);
    }

    // Fix 5a & 5b: homepage has adult rating, 50–60 char SEO title, and #prerender-home-data JSON payload.
    const homeHtml = await read(dist, "index.html");
    expect(hasAdultRating(homeHtml)).toBe(true);
    expect(homeHtml).toContain('id="prerender-home-data"');
    const titleMatch = homeHtml.match(/<title>([^<]+)<\/title>/);
    expect(titleMatch).toBeTruthy();
    const decodedTitle = titleMatch[1].replace(/&amp;/g, "&").replace(/&#39;|&apos;/g, "'");
    expect(decodedTitle.length).toBeGreaterThanOrEqual(50);
    expect(decodedTitle.length).toBeLessThanOrEqual(60);
    expect(decodedTitle).toMatch(/Adult Video Discovery/i);
    expect(decodedTitle).toContain("AfterDark");
    expect(decodedTitle).not.toMatch(/\[Add|YourBrand/i);
    expect(homeHtml).toContain(`<meta property="og:title" content="${titleMatch[1]}" />`);
    const h1Match = homeHtml.match(/<h1[^>]*>([^<]+)<\/h1>/);
    expect(h1Match).toBeTruthy();
    expect(h1Match[1]).toBe("Adult Video Discovery — Browse by Topic");
    expect(h1Match[1].toLowerCase()).toContain("adult video discovery");
    expect(decodedTitle.toLowerCase()).toContain(h1Match[1].toLowerCase());
  });

  it("forces noindex,follow and strips stale sitemap entries for unfinished legal templates even if edited in dist", async () => {
    const dist = await mkdtemp(path.join(tmpdir(), "afterdark-legal-"));
    directories.push(dist);
    const index = await readFile(path.join(ROOT, "index.html"), "utf8");
    await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
    await mkdir(path.join(dist, "contact"), { recursive: true });
    await cp(path.join(ROOT, "public", "contact.html"), path.join(dist, "contact.html"));
    await cp(path.join(ROOT, "public", "about.html"), path.join(dist, "about.html"));
    await writeFile(
      path.join(dist, "sitemap.xml"),
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${BASE}/contact.html</loc></url><url><loc>${BASE}/about.html</loc></url></urlset>\n`,
    );
    await run(process.execPath, ["scripts/prerender-shell.mjs"], {
      cwd: ROOT,
      env: { ...process.env, AFTERDARK_DIST: dist, AFTERDARK_API: "data:text/plain,offline", AFTERDARK_ARCHIVE_LISTINGS: "0" },
    });
    const contactHtml = await read(dist, "contact.html");
    expect(hasAdultRating(contactHtml)).toBe(true);
    expect(contactHtml).toContain('name="robots" content="noindex,follow"');
    const sitemap = await read(dist, "sitemap.xml");
    expect(sitemap).not.toContain(`<loc>${BASE}/contact.html</loc>`);
    expect(sitemap).toContain(`<loc>${BASE}/about.html</loc>`);
  });
});

describe("backlink readiness, internal linking & editorial collections", () => {
  it("includes a clean Link to AfterDark citation snippet block on /about.html", async () => {
    const dist = await runFullBuild();
    const aboutHtml = await read(dist, "about.html");
    expect(aboutHtml).toContain("<h2>Link to AfterDark</h2>");
    expect(aboutHtml).toContain('class="link-snippet"');
    expect(aboutHtml).toContain("https://afterdark.hyper.co.ke/");
    expect(aboutHtml).toContain("https://afterdark.hyper.co.ke/category/");
    expect(aboutHtml).toContain('href="/category/"');
    expect(aboutHtml).toContain('href="/browse/"');
    expect(aboutHtml).toContain('href="/performers/"');
    expect(aboutHtml).not.toContain("<script");
    expect(hasAdultRating(aboutHtml)).toBe(true);
    expect(aboutHtml).toContain('name="robots" content="index,follow"');
  });

  it("flows internal link equity across populated topic hubs, /category/, and curated collections while omitting empty collections from sitemap", async () => {
    const dist = await mkdtemp(path.join(tmpdir(), "afterdark-backlinks-"));
    directories.push(dist);
    const index = await readFile(path.join(ROOT, "index.html"), "utf8");
    await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
    await cp(path.join(ROOT, "public"), dist, { recursive: true });

    // Start a dedicated fixture server where amateur, milf, homemade, and wife
    // have listings, while quiettopic has zero listings.
    const popServer = createServer((req, res) => {
      const url = new URL(req.url, "http://fixture.test");
      res.setHeader("Content-Type", "application/json");
      if (url.pathname === "/categories/") {
        res.end(JSON.stringify({
          categories: [
            { name: "Amateur", slug: "amateur" },
            { name: "Milf", slug: "milf" },
            { name: "QuietTopic", slug: "quiettopic" },
          ],
        }));
        return;
      }
      if (url.pathname === "/video/search/") {
        const q = (url.searchParams.get("query") || "").toLowerCase();
        if (["amateur", "milf", "homemade", "wife"].includes(q)) {
          const idx = ["amateur", "milf", "homemade", "wife"].indexOf(q) + 1;
          res.end(JSON.stringify({
            total_count: 2,
            videos: [{
              id: `${String(idx).repeat(11)}`,
              title: `${q} sample`,
              added: "2025-11-12 10:00:00",
              length_min: "10:00",
              length_sec: 600,
              views: 10000 - idx * 100,
              rate: "93%",
              default_thumb: { src: `https://cdn.example/${q}.jpg` },
            }],
          }));
          return;
        }
        res.end(JSON.stringify({ total_count: 0, videos: [] }));
        return;
      }
      res.statusCode = 404;
      res.end("{}");
    });
    await new Promise((resolve) => popServer.listen(0, "127.0.0.1", resolve));
    const popPort = popServer.address().port;

    try {
      const env = {
        ...process.env,
        AFTERDARK_DIST: dist,
        AFTERDARK_API: `http://127.0.0.1:${popPort}`,
        AFTERDARK_MAX_REQUESTS: "50",
        AFTERDARK_REQUIRE_LISTINGS: "0",
        AFTERDARK_ARCHIVE_LISTINGS: "0",
      };
      await run(process.execPath, ["scripts/generate-seo.mjs"], { cwd: ROOT, env });
      await run(process.execPath, ["scripts/prerender-shell.mjs"], { cwd: ROOT, env });

      const amateurHtml = await read(dist, "category/amateur/index.html");
      expect(amateurHtml).toContain('class="related-topics"');
      expect(amateurHtml).toContain('href="/category/milf/"');
      // QuietTopic is empty (noindex,follow), so internal link equity on populated
      // hub /category/amateur/ must NOT link to /category/quiettopic/.
      const relatedBlock = amateurHtml.match(/<nav class="related-topics"[\s\S]*?<\/nav>/)?.[0] || "";
      expect(relatedBlock).toContain('href="/category/milf/"');
      expect(relatedBlock).not.toContain('href="/category/quiettopic/"');

      // /category/ highlights populated hubs in Featured topic hubs + lists Curated collections.
      const catIndex = await read(dist, "category/index.html");
      expect(catIndex).toContain("Featured topic hubs");
      expect(catIndex).toContain('href="/category/amateur-home/"');

      // Populated editorial collection (amateur-home matched amateur + homemade + wife -> 3 deduplicated listings).
      const colHtml = await read(dist, "category/amateur-home/index.html");
      expect(colHtml).toContain('name="robots" content="index,follow"');
      expect(colHtml).toContain("Curated collection");
      expect(colHtml).toContain("Built from:");
      expect(colHtml).toContain("<code>amateur</code>");
      expect(colHtml).toContain('href="/watch/amateur-sample-11111111111/"');
      expect(colHtml).toContain('href="/watch/homemade-sample-33333333333/"');
      expect(colHtml).toContain('href="/watch/wife-sample-44444444444/"');

      // Empty editorial collection (retro-vintage matched 0 listings) stays reachable with noindex,follow and out of sitemap.
      const emptyColHtml = await read(dist, "category/retro-vintage/index.html");
      expect(emptyColHtml).toContain('name="robots" content="noindex,follow"');

      const sitemap = await read(dist, "sitemap.xml");
      expect(sitemap).toContain(`<loc>${BASE}/category/amateur-home/</loc>`);
      expect(sitemap).not.toContain(`<loc>${BASE}/category/retro-vintage/</loc>`);
      expect(sitemap).not.toContain(`<loc>${BASE}/category/quiettopic/</loc>`);
    } finally {
      await new Promise((resolve) => popServer.close(resolve));
    }
  });
});

describe("buildVideoSitemapXml", () => {
  const entry = (overrides = {}) => ({
    loc: "https://afterdark.hyper.co.ke/watch/clip-AAAAAAAAAAA/",
    thumbnail: "https://afterdark.hyper.co.ke/thumbs/AA/AAAAAAAAAAA.jpg",
    title: "A Clip",
    description: "A clip. 12 views. Adults only, 18+.",
    embed: "https://www.eporner.com/embed/AAAAAAAAAAA/",
    durationSec: 600,
    publicationDate: "2026-01-15T10:00:00Z",
    tags: ["mature", " harbour "],
    ...overrides,
  });

  it("declares the video extension with the required fields", () => {
    const xml = buildVideoSitemapXml([entry()]);
    expect(xml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:video="http://www.google.com/schemas/sitemap-video/1.0">');
    expect(xml).toContain("<loc>https://afterdark.hyper.co.ke/watch/clip-AAAAAAAAAAA/</loc>");
    expect(xml).toContain("<video:thumbnail_loc>https://afterdark.hyper.co.ke/thumbs/AA/AAAAAAAAAAA.jpg</video:thumbnail_loc>");
    expect(xml).toContain("<video:title>A Clip</video:title>");
    expect(xml).toContain('<video:player_loc allow_embed="yes">https://www.eporner.com/embed/AAAAAAAAAAA/</video:player_loc>');
    expect(xml).toContain("<video:duration>600</video:duration>");
    expect(xml).toContain("<video:publication_date>2026-01-15T10:00:00Z</video:publication_date>");
    expect(xml).toContain("<video:tag>mature</video:tag>");
    expect(xml).toContain("<video:tag>harbour</video:tag>");
    expect(xml).toContain("<video:family_friendly>no</video:family_friendly>");
  });

  it("drops entries missing a required field instead of emitting them invalid", () => {
    const xml = buildVideoSitemapXml([
      entry({ loc: "https://afterdark.hyper.co.ke/watch/no-thumb-BBBBBBBBBBB/", thumbnail: "" }),
      entry({ loc: "https://afterdark.hyper.co.ke/watch/no-embed-CCCCCCCCCCC/", embed: "" }),
      entry({ loc: "https://afterdark.hyper.co.ke/watch/no-title-DDDDDDDDDDD/", title: "  " }),
      entry({ loc: "https://afterdark.hyper.co.ke/watch/no-desc-EEEEEEEEEEE/", description: "" }),
      entry(),
      entry(), // duplicate loc: emitted once
    ]);
    expect(xml.match(/<video:video>/g)).toHaveLength(1);
    expect(xml).not.toContain("no-thumb");
    expect(xml).not.toContain("no-embed");
    expect(xml).not.toContain("no-title");
    expect(xml).not.toContain("no-desc");
  });

  it("omits optional fields when absent and truncates overlong values", () => {
    const xml = buildVideoSitemapXml([entry({
      durationSec: 0,
      publicationDate: "",
      title: "T".repeat(3000),
      tags: Array.from({ length: 40 }, (_, i) => `tag-${i}`),
    })]);
    expect(xml).not.toContain("<video:duration>");
    expect(xml).not.toContain("<video:publication_date>");
    expect([...xml.matchAll(/<video:tag>tag-(\d+)<\/video:tag>/g)].map((m) => m[1]))
      .toEqual(Array.from({ length: 32 }, (_, i) => String(i)));
    const title = xml.match(/<video:title>([^<]*)<\/video:title>/)?.[1];
    expect(title).toHaveLength(2048);
  });

  it("only emits durations inside Google's 1..28800 second range", () => {
    // 8 hours is the ceiling: compilations longer than that (the archive
    // holds 11h+ listings) must omit the optional tag, not invalidate
    // the entry — Search Console rejects the whole value.
    const atCeiling = buildVideoSitemapXml([entry({ durationSec: 28800 })]);
    expect(atCeiling).toContain("<video:duration>28800</video:duration>");
    const overCeiling = buildVideoSitemapXml([entry({ durationSec: 41799 })]);
    expect(overCeiling).not.toContain("<video:duration>");
    expect(overCeiling).toContain("<video:video>"); // entry itself survives
    const fractional = buildVideoSitemapXml([entry({ durationSec: 600.9 })]);
    expect(fractional).toContain("<video:duration>600</video:duration>");
  });

  it("escapes XML and honours allow_embed=no", () => {
    const xml = buildVideoSitemapXml([entry({
      title: 'A <B> & "C"',
      embed: "https://embed.example/watch?a=1&b=2",
      allowEmbed: false,
    })]);
    expect(xml).toContain("<video:title>A &lt;B&gt; &amp; &quot;C&quot;</video:title>");
    expect(xml).toContain('<video:player_loc allow_embed="no">https://embed.example/watch?a=1&amp;b=2</video:player_loc>');
  });

  it("declares a hosted copy via content_loc, with no player_loc needed", () => {
    const xml = buildVideoSitemapXml([entry({
      embed: "",
      content: "https://media.example/videos/AA/AAAAAAAAAAA/source.mp4",
    })]);
    expect(xml).toContain("<video:content_loc>https://media.example/videos/AA/AAAAAAAAAAA/source.mp4</video:content_loc>");
    expect(xml).not.toContain("<video:player_loc");
  });

  it("can declare both locators, and drops an entry with neither", () => {
    const both = buildVideoSitemapXml([entry({
      content: "https://media.example/videos/AA/AAAAAAAAAAA/source.mp4",
    })]);
    expect(both).toContain("<video:content_loc>");
    expect(both).toContain("<video:player_loc");
    const neither = buildVideoSitemapXml([entry({ embed: "", content: "" })]);
    expect(neither).not.toContain("<url>");
  });

  it("renders a valid empty urlset when nothing can be declared", () => {
    const xml = buildVideoSitemapXml([]);
    expect(xml).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.0"');
    expect(xml).not.toContain("<url>");
    expect(xml.trim().endsWith("</urlset>")).toBe(true);
  });
});
