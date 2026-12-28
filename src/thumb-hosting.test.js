// Hosted listing thumbnails: rows stored with a `thumbFile` (the sweeper's
// mirrored copy on the videos-data branch) are served from our own domain
// when the build stages the thumbs folder into dist/thumbs/. Rows without
// a staged copy keep the provider thumbnail URL.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { MEDIA_FILE_RE, hostedMediaUrl, mediaFilePath, mediaKindForFile } from "../scripts/lib/media.mjs";
import { initialHomeListings } from "./content.js";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const BASE = "https://afterdark.hyper.co.ke";
const HOSTED_ID = "Abc123XYZab";
const HOSTED_FILE = "Ab/Abc123XYZab.jpg";
const HOSTED_URL = `${BASE}/thumbs/${HOSTED_FILE}`;
const PROVIDER_ID = "Bbc123XYZab";
const MEDIA_BASE = "https://media.example/videos";
const HOSTED_MEDIA_FILE = "Ab/Abc123XYZab/source.mp4";
const HOSTED_MEDIA_URL = `${MEDIA_BASE}/${HOSTED_MEDIA_FILE}`;
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0xff, 0xd9,
]);

let server, port, directories = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    res.setHeader("Content-Type", "application/json");
    const url = new URL(req.url, "http://fixture.test");
    if (url.pathname === "/categories/") {
      res.end(JSON.stringify({ categories: [{ name: "Mature", slug: "mature" }] }));
      return;
    }
    if (url.pathname === "/archive/index.json") {
      res.end(JSON.stringify({ months: { "2026-01": 2 } }));
      return;
    }
    if (url.pathname === "/archive/month-listings/2026-01.json") {
      res.end(JSON.stringify({
        version: 1,
        month: "2026-01",
        listings: [
          {
            seq: 1, id: HOSTED_ID, title: "Hosted Thumb Clip",
            keywords: "mature", categories: [{ name: "Mature", slug: "mature" }],
            length_sec: 600, length_min: "10:00", views: 12345, rate: "4.5",
            thumb: "https://img.example/hosted.jpg", thumbFile: HOSTED_FILE,
            mediaFile: HOSTED_MEDIA_FILE, mediaKind: "mp4", mediaBytes: 48211350, mediaStatus: "hosted",
            url: "https://provider.example/hosted", embed: "https://provider.example/embed/hosted",
            added: "2026-01-15T10:00:00",
          },
          {
            seq: 2, id: PROVIDER_ID, title: "Provider Thumb Clip",
            keywords: "mature", categories: [{ name: "Mature", slug: "mature" }],
            length_sec: 300, length_min: "05:00", views: 999, rate: "4.0",
            thumb: "https://img.example/provider.jpg",
            // A mediaFile without mediaStatus "hosted" must never resolve:
            // the status gate is what separates owned playback from junk.
            mediaFile: "Bb/Bbc123XYZab/source.mp4", mediaKind: "mp4", mediaBytes: 10,
            url: "https://provider.example/provider", embed: "https://provider.example/embed/provider",
            added: "2026-01-16T10:00:00",
          },
        ],
      }));
      return;
    }
    if (url.pathname === "/video/search/") {
      res.end(JSON.stringify({ videos: [], total_count: 0 }));
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
});

afterAll(async () => { await new Promise((resolve) => server.close(resolve)); });
afterEach(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories = [];
});

async function temp(prefix) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  directories.push(dir);
  return dir;
}

async function build({ withThumbs = true } = {}) {
  const dist = await temp("afterdark-thumbs-dist-");
  const index = await readFile(path.join(ROOT, "index.html"), "utf8");
  await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));

  const thumbsSource = await temp("afterdark-thumbs-src-");
  await mkdir(path.join(thumbsSource, "Ab"), { recursive: true });
  await writeFile(path.join(thumbsSource, HOSTED_FILE), JPEG_BYTES);

  const env = {
    ...process.env,
    AFTERDARK_DIST: dist,
    AFTERDARK_API: `http://127.0.0.1:${port}`,
    AFTERDARK_ARCHIVE_URL: `http://127.0.0.1:${port}/archive`,
    AFTERDARK_MEDIA_BASE: MEDIA_BASE,
    AFTERDARK_MAX_REQUESTS: "2",
    AFTERDARK_REQUIRE_LISTINGS: "0",
    ...(withThumbs ? { AFTERDARK_THUMBS_DIR: thumbsSource } : {}),
  };
  await run(process.execPath, ["scripts/generate-seo.mjs"], { cwd: ROOT, env });
  await run(process.execPath, ["scripts/prerender-shell.mjs"], { cwd: ROOT, env });
  return dist;
}

const read = (dist, file) => readFile(path.join(dist, file), "utf8");

describe("hosted listing thumbnails", () => {
  it("stages mirrored thumbnails into dist/thumbs/ and serves them from our domain", async () => {
    const dist = await build();

    const staged = await readFile(path.join(dist, "thumbs", HOSTED_FILE));
    expect(staged.equals(JPEG_BYTES)).toBe(true);

    const watch = await read(dist, "watch/hosted-thumb-clip-Abc123XYZab/index.html");
    // VideoObject thumbnailUrl, og:image and the poster <img> all point at
    // our own copy, never the provider CDN.
    expect(watch).toContain(`"thumbnailUrl":["${HOSTED_URL}"]`);
    expect(watch).toContain(`src="${HOSTED_URL}"`);
    expect(watch).not.toContain("https://img.example/hosted.jpg");

    // Owned playback: the VideoObject declares our file as contentUrl
    // (no provider embedUrl), and the click-to-play data carries the
    // media URL for the <video> element.
    expect(watch).toContain(`"contentUrl":"${HOSTED_MEDIA_URL}"`);
    expect(watch).not.toContain('"embedUrl":"https://provider.example/embed/hosted"');
    expect(watch).toContain(`"mediaUrl":"${HOSTED_MEDIA_URL}"`);

    // The homepage grid (and its baked payload) use the same hosted URL,
    // and the baked listing carries the resolved mediaUrl for the SPA.
    const home = await read(dist, "index.html");
    expect(home).toContain(HOSTED_URL);
    expect(home).toContain(`"mediaUrl":"${HOSTED_MEDIA_URL}"`);

    // The video sitemap declares the same watch URL as a video, with the
    // hosted thumbnail and the provider embed as its playable locator.
    const videoSitemap = await read(dist, "video-sitemap.xml");
    expect(videoSitemap).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.0"');
    expect(videoSitemap).toContain(`<loc>${BASE}/watch/hosted-thumb-clip-Abc123XYZab/</loc>`);
    expect(videoSitemap).toContain(`<video:thumbnail_loc>${HOSTED_URL}</video:thumbnail_loc>`);
    // Hosted playback declares content_loc (our file); the provider
    // embed no longer appears as this listing's playable locator.
    expect(videoSitemap).toContain(`<video:content_loc>${HOSTED_MEDIA_URL}</video:content_loc>`);
    expect(videoSitemap).not.toContain("https://provider.example/embed/hosted");
    expect(videoSitemap).toContain("<video:duration>600</video:duration>");
    expect(videoSitemap).toContain("<video:publication_date>2026-01-15T10:00:00Z</video:publication_date>");

    // robots.txt advertises both sitemaps and the RSS feed for discovery.
    const robots = await read(dist, "robots.txt");
    expect(robots).toContain(`Sitemap: ${BASE}/sitemap.xml`);
    expect(robots).toContain(`Sitemap: ${BASE}/video-sitemap.xml`);
    expect(robots).toContain(`Feed: ${BASE}/feed.xml`);
  });

  it("keeps the provider thumbnail URL for rows with no hosted copy", async () => {
    const dist = await build();
    const watch = await read(dist, "watch/provider-thumb-clip-Bbc123XYZab/index.html");
    expect(watch).toContain('"thumbnailUrl":["https://img.example/provider.jpg"]');
    expect(watch).not.toContain("/thumbs/Bb/");
    // mediaFile without mediaStatus "hosted" never resolves: this listing
    // declares the provider embed, in JSON-LD and in the video sitemap.
    expect(watch).toContain('"embedUrl":"https://provider.example/embed/provider"');
    expect(watch).not.toContain('"contentUrl"');
    const sitemapForProvider = await read(dist, "video-sitemap.xml");
    expect(sitemapForProvider).toContain('<video:player_loc allow_embed="yes">https://provider.example/embed/provider</video:player_loc>');
    expect(sitemapForProvider).not.toContain(`${MEDIA_BASE}/Bb/`);

    // Unmirrored rows are still declared as videos, with the provider
    // thumbnail as thumbnail_loc until their hosted copy exists.
    const videoSitemap = await read(dist, "video-sitemap.xml");
    expect(videoSitemap).toContain("<video:thumbnail_loc>https://img.example/provider.jpg</video:thumbnail_loc>");
    expect(videoSitemap).toContain("<video:duration>300</video:duration>");
  });

  it("falls back to provider URLs when no thumbs folder is staged", async () => {
    const dist = await build({ withThumbs: false });
    await expect(access(path.join(dist, "thumbs"))).rejects.toThrow();
    const watch = await read(dist, "watch/hosted-thumb-clip-Abc123XYZab/index.html");
    expect(watch).toContain('"thumbnailUrl":["https://img.example/hosted.jpg"]');
    const videoSitemap = await read(dist, "video-sitemap.xml");
    expect(videoSitemap).toContain("<video:thumbnail_loc>https://img.example/hosted.jpg</video:thumbnail_loc>");
    // Hosted playback does not depend on thumbnail staging.
    expect(watch).toContain(`"contentUrl":"${HOSTED_MEDIA_URL}"`);
    expect(videoSitemap).toContain(`<video:content_loc>${HOSTED_MEDIA_URL}</video:content_loc>`);
  });
});

describe("hosted media resolution", () => {
  const hostedRow = { mediaFile: HOSTED_MEDIA_FILE, mediaKind: "mp4", mediaBytes: 10, mediaStatus: "hosted" };

  it("resolves only rows marked hosted, with a media base", () => {
    expect(hostedMediaUrl(hostedRow, MEDIA_BASE)).toBe(HOSTED_MEDIA_URL);
    expect(hostedMediaUrl(hostedRow, `${MEDIA_BASE}/`)).toBe(HOSTED_MEDIA_URL);
    expect(hostedMediaUrl(hostedRow, "")).toBe("");
    expect(hostedMediaUrl({ ...hostedRow, mediaStatus: "" }, MEDIA_BASE)).toBe("");
    expect(hostedMediaUrl({ ...hostedRow, mediaStatus: "pending" }, MEDIA_BASE)).toBe("");
    expect(hostedMediaUrl({ mediaFile: HOSTED_MEDIA_FILE }, MEDIA_BASE)).toBe("");
    expect(hostedMediaUrl({ ...hostedRow, mediaFile: "../Ab/Abc123XYZab/source.mp4" }, MEDIA_BASE)).toBe("");
    expect(hostedMediaUrl(null, MEDIA_BASE)).toBe("");
  });

  it("builds sharded media paths and derives kinds", () => {
    expect(mediaFilePath(HOSTED_ID, "source.mp4")).toBe(HOSTED_MEDIA_FILE);
    expect(mediaFilePath(HOSTED_ID, "720p.WEBM")).toBe("Ab/Abc123XYZab/720p.webm");
    expect(mediaFilePath(HOSTED_ID, "master.m3u8")).toBe("Ab/Abc123XYZab/master.m3u8");
    expect(mediaFilePath(HOSTED_ID, "../source.mp4")).toBe("");
    expect(mediaFilePath(HOSTED_ID, "source.exe")).toBe("");
    expect(mediaFilePath("short", "source.mp4")).toBe("");
    expect(mediaKindForFile(HOSTED_MEDIA_FILE)).toBe("mp4");
    expect(mediaKindForFile("Ab/Abc123XYZab/master.m3u8")).toBe("hls");
    expect(MEDIA_FILE_RE.test(HOSTED_MEDIA_FILE)).toBe(true);
    expect(MEDIA_FILE_RE.test("Ab/Abc123XYZab/source.exe")).toBe(false);
  });

  it("keeps a baked mediaUrl through homepage normalisation only when http(s)", () => {
    const [ok] = initialHomeListings({
      listings: [{ id: HOSTED_ID, title: "Hosted", mediaUrl: HOSTED_MEDIA_URL }],
    });
    expect(ok.mediaUrl).toBe(HOSTED_MEDIA_URL);
    const [bad] = initialHomeListings({
      listings: [{ id: HOSTED_ID, title: "Hosted", mediaUrl: "javascript:alert(1)" }],
    });
    expect(bad.mediaUrl).toBe("");
    const [none] = initialHomeListings({
      listings: [{ id: HOSTED_ID, title: "Hosted" }],
    });
    expect(none.mediaUrl).toBe("");
  });
});
