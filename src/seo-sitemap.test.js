import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  ADULT_RATING_TAG, appendSitemapUrls, buildSitemapXml, ensureAdultRating,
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
              title: "Undated Listing",
              added: "",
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
    AFTERDARK_REQUIRE_SNAPSHOT: "0",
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
      .toBe('<head><meta name="robots" content="noindex,follow"></head>');
  });

  it("builds clean Sitemaps 0.9 XML without changefreq, priority, or cross-domain image tags", () => {
    const xml = buildSitemapXml([
      { loc: `${BASE}/`, lastmod: "2026-12-24" }, // root lastmod stripped
      { loc: `${BASE}/watch/aaaaaaaaaaa/`, lastmod: "2025-11-10" },
      { loc: `${BASE}/watch/bbbbbbbbbbb/`, lastmod: "" },
      { loc: `${BASE}/live/room/` },
    ], { rootLoc: `${BASE}/` });
    expect(xml).not.toMatch(/<changefreq>|<priority>|xmlns:image|<image:image/);
    expect(xml).toContain(`<loc>${BASE}/</loc></url>`);
    expect(xml).not.toMatch(new RegExp(`<loc>${BASE}/</loc><lastmod>`));
    expect(xml).toContain(`<loc>${BASE}/watch/aaaaaaaaaaa/</loc><lastmod>2025-11-10</lastmod></url>`);
    expect(xml).toContain(`<loc>${BASE}/watch/bbbbbbbbbbb/</loc></url>`);

    const updated = removeSitemapUrls(appendSitemapUrls(xml, [{ loc: `${BASE}/live/` }]), [`${BASE}/live/room/`]);
    expect(updated).toContain(`<loc>${BASE}/live/</loc>`);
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

  it("fixes all 5 sitemap & SEO issues in the generated dist/ output", async () => {
    const dist = await runFullBuild();
    const sitemap = await read(dist, "sitemap.xml");

    // Fix 2 & Fix 4: no cross-domain image sitemap tags, no changefreq, no priority.
    expect(sitemap).not.toMatch(/xmlns:image|<image:image|<image:loc|static\.example\/cdn/);
    expect(sitemap).not.toMatch(/<changefreq>|<priority>/);

    // Fix 1: honest <lastmod> only on /watch/<id>/ with valid publish date; never today on static/hubs/undated watch.
    expect(sitemap).toContain(`<url><loc>${BASE}/watch/aaaaaaaaaaa/</loc><lastmod>2025-11-10</lastmod></url>`);
    expect(sitemap).toContain(`<url><loc>${BASE}/watch/bbbbbbbbbbb/</loc></url>`);
    expect(sitemap).not.toContain(`<loc>${BASE}/watch/bbbbbbbbbbb/</loc><lastmod>`);
    expect(sitemap).not.toMatch(new RegExp(`<loc>${BASE}/</loc><lastmod>`));
    expect(sitemap).not.toMatch(new RegExp(`<loc>${BASE}/category/amateur/</loc><lastmod>`));
    expect(sitemap).not.toMatch(new RegExp(`<loc>${BASE}/live/</loc><lastmod>`));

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
      env: { ...process.env, AFTERDARK_DIST: dist, AFTERDARK_API: "data:text/plain,offline" },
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
        AFTERDARK_REQUIRE_SNAPSHOT: "0",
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
      expect(colHtml).toContain('href="/watch/11111111111/"');
      expect(colHtml).toContain('href="/watch/33333333333/"');
      expect(colHtml).toContain('href="/watch/44444444444/"');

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
