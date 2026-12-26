import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { URL as NodeURL } from "node:url";
import { promisify } from "node:util";
import {
  PINNED_WATCH_LISTINGS, mergeWatchListing, pinnedWatchListing,
  watchPath, watchTitleSlug, watchSlugSegment, watchIdFromSegment,
} from "./watch-index.js";
import { filterSafeTopics } from "./content.js";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const ID = "x5qpFrPD4CZ";
const SEGMENT = watchSlugSegment(ID, PINNED_WATCH_LISTINGS[0].title);
const URL = `https://afterdark.hyper.co.ke/watch/${SEGMENT}/`;
const categories = [
  { name: "Mature", slug: "mature" },
  { name: "Housewives", slug: "housewives" },
];
let server, port, mode, directories = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new NodeURL(req.url, "http://fixture.test");
    res.setHeader("Content-Type", "application/json");
    if (url.pathname === "/categories/") {
      if (mode === "offline") { res.statusCode = 503; res.end("{}"); return; }
      res.end(JSON.stringify({ categories }));
      return;
    }
    if (url.pathname === "/archive/index.json") {
      res.end(JSON.stringify({ months: { "2026-01": 1 } }));
      return;
    }
    if (url.pathname === "/archive/month-listings/2026-01.json") {
      res.end(JSON.stringify({
        version: 1,
        month: "2026-01",
        listings: [{
          seq: 1, id: "stored00001", title: "Stored Archive Clip",
          keywords: "mature, archive", categories: [{ name: "Mature", slug: "mature" }],
          length_sec: 600, length_min: "10:00", views: 12345, rate: "4.5",
          thumb: "https://img.example/stored.jpg",
          url: "https://provider.example/stored", embed: "https://provider.example/embed/stored",
          added: "2026-01-15T10:00:00",
        }],
      }));
      return;
    }
    if (url.pathname === "/video/search/") {
      const videos = mode === "sparse" ? [{ id: ID, title: "Updated listing", views: 5000000, default_thumb: { src: "" } }] : [];
      res.end(JSON.stringify({ videos, total_count: videos.length }));
      return;
    }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
afterEach(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories = [];
});

async function temp() {
  const dir = await mkdtemp(path.join(tmpdir(), "afterdark-watch-"));
  directories.push(dir);
  return dir;
}

async function generate(state, { archive = false } = {}) {
  mode = state;
  const dist = await temp();
  await run(process.execPath, ["scripts/generate-seo.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      AFTERDARK_DIST: dist,
      AFTERDARK_API: `http://127.0.0.1:${port}`,
      AFTERDARK_MAX_REQUESTS: "2",
      AFTERDARK_REQUIRE_LISTINGS: "0",
      // Fixture builds stay hermetic unless the test opts into the archive.
      AFTERDARK_ARCHIVE_LISTINGS: archive ? "1" : "0",
      ...(archive ? { AFTERDARK_ARCHIVE_URL: `http://127.0.0.1:${port}/archive` } : {}),
    },
  });
  return dist;
}

const read = (dist, file) => readFile(path.join(dist, file), "utf8");
const occurrences = (text, value) => text.split(value).length - 1;

function structuredData(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1]));
}

describe("watch title URLs", () => {
  it("builds /watch/<title-slug>-<id>/ segments and parses them back", () => {
    expect(watchPath("W45kUpHNK3p", "Harbour Lights at Dawn")).toBe("/watch/harbour-lights-at-dawn-W45kUpHNK3p/");
    expect(watchIdFromSegment("harbour-lights-at-dawn-W45kUpHNK3p")).toBe("W45kUpHNK3p");
  });

  it("keeps the bare id when the title yields no slug, and parses legacy URLs", () => {
    expect(watchPath("W45kUpHNK3p", "!!!")).toBe("/watch/W45kUpHNK3p/");
    expect(watchPath("W45kUpHNK3p", "")).toBe("/watch/W45kUpHNK3p/");
    expect(watchIdFromSegment("W45kUpHNK3p")).toBe("W45kUpHNK3p");
    expect(watchIdFromSegment("not-a-watch-segment")).toBeNull();
    expect(watchIdFromSegment("short")).toBeNull();
  });

  it("caps long title slugs at a word boundary", () => {
    const slug = watchTitleSlug(PINNED_WATCH_LISTINGS[0].title);
    expect(slug.length).toBeLessThanOrEqual(80);
    expect(slug.endsWith("-")).toBe(false);
    expect(slug).toContain("mother-in-law");
    expect(watchIdFromSegment(watchSlugSegment(ID, PINNED_WATCH_LISTINGS[0].title))).toBe(ID);
  });
});

describe("persistent watch URLs", () => {
  it("keeps verified fallback data separate from the rotating snapshot", () => {
    const listing = pinnedWatchListing(ID);
    expect(listing).toMatchObject({ id: ID, embed: `https://www.eporner.com/embed/${ID}/`, added: "2025-12-25 13:16:56", length_sec: 7002 });
    expect(listing.default_thumb.src).toMatch(/^https:\/\//);
    expect(filterSafeTopics(listing.categories)).toEqual(listing.categories);
    expect(new Set(PINNED_WATCH_LISTINGS.map((v) => v.id)).size).toBe(PINNED_WATCH_LISTINGS.length);
  });

  it("merges sparse rows without losing the player, thumbnail or date", () => {
    const fallback = pinnedWatchListing(ID);
    const merged = mergeWatchListing(fallback, { id: ID, title: "Updated listing", views: 5000000, default_thumb: { src: "" } });
    expect(merged).toMatchObject({ title: "Updated listing", views: 5000000, embed: fallback.embed, added: fallback.added, default_thumb: fallback.default_thumb });
    expect(mergeWatchListing(fallback, { title: "Untitled listing", views: 0, length_sec: 0 })).toMatchObject({ title: fallback.title, views: fallback.views, length_sec: fallback.length_sec });
  });

  it("publishes the reported URL and sitemap entry when today's feeds omit it", async () => {
    const dist = await generate("empty");
    const html = await read(dist, `watch/${SEGMENT}/index.html`);
    const sitemap = await read(dist, "sitemap.xml");
    expect(html).toContain(`<link rel="canonical" href="${URL}">`);
    expect(html).toContain(`<meta property="og:url" content="${URL}">`);
    // Five core OG tags on the watch document; a video page is video.other.
    expect(html).toContain('<meta property="og:type" content="video.other">');
    expect(html).toContain(`<meta property="og:image" content="${pinnedWatchListing(ID).default_thumb.src}">`);
    expect(html).toContain('<meta property="og:title" content="');
    expect(html).toContain('<meta property="og:description" content="');
    expect(html).toContain('<meta name="robots" content="index,follow">');
    // Own poster, ID only: Play generates the embed into a modal overlay
    // (no iframe or embed URL on the card in the served HTML; the stored
    // embed lives in the page-level player-data block), with the source
    // listing linked below the poster.
    expect(html).toContain('class="watch-poster"');
    expect(html).toContain(`data-video-id="${ID}"`);
    expect(html).not.toContain("data-player-embed");
    expect(html).toContain('class="player-overlay"');
    expect(html).toContain('id="prerender-player-data"');
    expect(html).toContain(`"embed":"https://www.eporner.com/embed/${ID}/"`);
    expect(html).toContain("▶ Play");
    expect(html).toContain(`href="${pinnedWatchListing(ID).url}"`);
    expect(html).toContain("Watch at source instead");
    expect(html).toContain('alt="ADN-639');
    expect(html).not.toContain('alt=""');
    expect(html).not.toContain(`src="https://www.eporner.com/embed/${ID}/"`);
    expect(html).toContain('loading="lazy"');
    expect(html).toContain('href="/category/mature/"');
    expect(html).toContain('href="/category/housewives/"');
    expect(html).toContain(pinnedWatchListing(ID).title);
    const video = structuredData(html).find((item) => item["@type"] === "VideoObject");
    expect(video).toMatchObject({ url: URL, name: pinnedWatchListing(ID).title, thumbnailUrl: [pinnedWatchListing(ID).default_thumb.src], uploadDate: "2025-12-25", duration: "PT1H56M42S" });
    expect(video.embedUrl).toBe(`https://www.eporner.com/embed/${ID}/`);
    // Original watch-page content built only from verified metadata:
    // factual About copy, a details table with source attribution, and the
    // exact figures — with no invented description of the video itself.
    expect(html).toContain(">About this listing<");
    expect(html).toContain("Listing details");
    expect(html).toContain(`href="${pinnedWatchListing(ID).url}"`);
    expect(html).toContain("eporner.com");
    expect(html).toContain("4,487,328");
    expect(html).toContain("25 December 2025");
    expect(html).toContain("1h 56m 42s");
    expect(html).toContain("4.37");
    // This fixture bakes no other genuinely related listing, so the related
    // section is omitted rather than padded with unrelated cards.
    expect(html).not.toContain("Related listings");
    expect(occurrences(sitemap, `<loc>${URL}</loc>`)).toBe(1);
    expect(sitemap).not.toContain(`<loc>https://afterdark.hyper.co.ke/watch/${ID}</loc>`);
    // Option A: sitemap is loc-only (no <lastmod>); the 2025-12-25 publish
    // date above remains in VideoObject uploadDate, where it is truthful.
    expect(sitemap).toContain(`<url><loc>${URL}</loc></url>`);
    expect(sitemap).not.toContain("<lastmod>");
    // The legacy id-only URL redirects to the canonical title URL and
    // stays out of the sitemap.
    const stub = await read(dist, `watch/${ID}/index.html`);
    expect(stub).toContain(`<link rel="canonical" href="${URL}">`);
    expect(stub).toContain(`content="0;url=${URL}"`);
    expect(stub).toContain('name="robots" content="noindex,follow"');
    expect(sitemap).not.toContain(`<loc>https://afterdark.hyper.co.ke/watch/${ID}/</loc>`);
  });

  it("allows every crawler while marking empty category hubs noindex and omitting them from the sitemap", async () => {
    const dist = await generate("empty");
    const robots = await read(dist, "robots.txt");
    expect(robots).toContain("User-agent: *\nAllow: /");
    expect(robots).not.toMatch(/^Disallow:/mi);
    expect(robots).toContain("Sitemap: https://afterdark.hyper.co.ke/sitemap.xml");
    const sitemap = await read(dist, "sitemap.xml");
    const categoryIndex = await read(dist, "category/index.html");
    expect(sitemap).not.toMatch(/<changefreq>|<priority>|xmlns:image|<image:image/);
    for (const category of categories) {
      const html = await read(dist, `category/${category.slug}/index.html`);
      expect(html).toContain('<meta name="rating" content="adult">');
      expect(html).toContain('name="robots" content="noindex,follow"');
      expect(sitemap).not.toContain(`<loc>https://afterdark.hyper.co.ke/category/${category.slug}/</loc>`);
      expect(categoryIndex).not.toContain(`"url":"https://afterdark.hyper.co.ke/category/${category.slug}/"`);
    }
  });

  it("retains richer fallback fields when a live search returns the same ID", async () => {
    const dist = await generate("sparse");
    const updatedSegment = watchSlugSegment(ID, "Updated listing");
    const html = await read(dist, `watch/${updatedSegment}/index.html`);
    const sitemap = await read(dist, "sitemap.xml");
    expect(html).toContain("Updated listing");
    expect(html).not.toContain(`src="https://www.eporner.com/embed/${ID}/"`);
    expect(html).toContain(`href="${pinnedWatchListing(ID).url}"`);
    expect(html).toContain(pinnedWatchListing(ID).default_thumb.src);
    expect(occurrences(sitemap, `<loc>https://afterdark.hyper.co.ke/watch/${updatedSegment}/</loc>`)).toBe(1);
  });

  it("publishes indexed watch pages for stored archive listings the feeds omit", async () => {
    const dist = await generate("empty", { archive: true });
    const storedUrl = "https://afterdark.hyper.co.ke/watch/stored-archive-clip-stored00001/";
    const html = await read(dist, "watch/stored-archive-clip-stored00001/index.html");
    expect(html).toContain(`<link rel="canonical" href="${storedUrl}">`);
    expect(html).toContain("Stored Archive Clip");
    expect(html).toContain('href="https://provider.example/stored"');
    expect(html).toContain("Watch at source instead");
    expect(html).toContain('data-video-id="stored00001"');
    expect(html).toContain('"embed":"https://provider.example/embed/stored"');
    expect(html).not.toContain('src="https://provider.example/embed/stored"');
    const sitemap = await read(dist, "sitemap.xml");
    expect(occurrences(sitemap, `<loc>${storedUrl}</loc>`)).toBe(1);
    // Legacy id-only URL redirects to the title URL, like every watch page.
    const stub = await read(dist, "watch/stored00001/index.html");
    expect(stub).toContain(`content="0;url=${storedUrl}"`);
  });

  it("still builds the pinned page when the category provider is down", async () => {
    const dist = await generate("offline");
    const html = await read(dist, `watch/${SEGMENT}/index.html`);
    expect(html).toContain(`<link rel="canonical" href="${URL}">`);
    expect(html).not.toContain(`src="https://www.eporner.com/embed/${ID}/"`);
    expect(html).toContain(`href="${pinnedWatchListing(ID).url}"`);
    expect(html).toContain('href="/category/mature/"');
    expect(html).not.toContain('href="/category/housewives/"'); // not a generated fallback hub
    expect(await read(dist, "sitemap.xml")).toContain(`<loc>${URL}</loc>`);
  });

  it("keeps the homepage indexable but does not canonicalize unknown URLs to it", async () => {
    const dist = await temp();
    const index = await readFile(path.join(ROOT, "index.html"), "utf8");
    await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
    await writeFile(path.join(dist, "sitemap.xml"), "<urlset></urlset>");
    await run(process.execPath, ["scripts/prerender-shell.mjs"], {
      cwd: ROOT, env: { ...process.env, AFTERDARK_DIST: dist, AFTERDARK_ARCHIVE_LISTINGS: "0" },
    });
    const home = await read(dist, "index.html");
    const fallback = await read(dist, "404.html");
    expect(home).toContain('<link rel="canonical" href="https://afterdark.hyper.co.ke/"');
    expect(home).toContain('name="robots" content="index,follow,max-image-preview:large"');
    expect(home).toContain('<meta name="rating" content="adult" />');
    expect(home).toContain('id="prerender-home-data"');
    expect(home).toContain('type="application/ld+json"');
    expect(fallback).toContain('name="robots" content="index,follow,max-image-preview:large"');
    expect(fallback).toContain('<meta name="rating" content="adult" />');
    expect(fallback).not.toContain('rel="canonical"');
    expect(fallback).not.toContain('property="og:url"');
    expect(fallback).not.toContain('application/ld+json');
    expect(fallback).not.toContain('id="prerender-home-data"');
    expect(fallback).toContain('id="root"');
    expect(fallback).toContain('src="/assets/app.js"');
  });
});
