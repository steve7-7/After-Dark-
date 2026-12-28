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

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const BASE = "https://afterdark.hyper.co.ke";
const HOSTED_ID = "Abc123XYZab";
const HOSTED_FILE = "Ab/Abc123XYZab.jpg";
const HOSTED_URL = `${BASE}/thumbs/${HOSTED_FILE}`;
const PROVIDER_ID = "Bbc123XYZab";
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
            url: "https://provider.example/hosted", embed: "https://provider.example/embed/hosted",
            added: "2026-01-15T10:00:00",
          },
          {
            seq: 2, id: PROVIDER_ID, title: "Provider Thumb Clip",
            keywords: "mature", categories: [{ name: "Mature", slug: "mature" }],
            length_sec: 300, length_min: "05:00", views: 999, rate: "4.0",
            thumb: "https://img.example/provider.jpg",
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

    // The homepage grid (and its baked payload) use the same hosted URL.
    const home = await read(dist, "index.html");
    expect(home).toContain(HOSTED_URL);

    // The video sitemap declares the same watch URL as a video, with the
    // hosted thumbnail and the provider embed as its playable locator.
    const videoSitemap = await read(dist, "video-sitemap.xml");
    expect(videoSitemap).toContain('xmlns:video="http://www.google.com/schemas/sitemap-video/1.0"');
    expect(videoSitemap).toContain(`<loc>${BASE}/watch/hosted-thumb-clip-Abc123XYZab/</loc>`);
    expect(videoSitemap).toContain(`<video:thumbnail_loc>${HOSTED_URL}</video:thumbnail_loc>`);
    expect(videoSitemap).toContain('<video:player_loc allow_embed="yes">https://provider.example/embed/hosted</video:player_loc>');
    expect(videoSitemap).toContain("<video:duration>600</video:duration>");
    expect(videoSitemap).toContain("<video:publication_date>2026-01-15T10:00:00Z</video:publication_date>");

    // robots.txt advertises both sitemaps for crawler discovery.
    const robots = await read(dist, "robots.txt");
    expect(robots).toContain(`Sitemap: ${BASE}/sitemap.xml`);
    expect(robots).toContain(`Sitemap: ${BASE}/video-sitemap.xml`);
  });

  it("keeps the provider thumbnail URL for rows with no hosted copy", async () => {
    const dist = await build();
    const watch = await read(dist, "watch/provider-thumb-clip-Bbc123XYZab/index.html");
    expect(watch).toContain('"thumbnailUrl":["https://img.example/provider.jpg"]');
    expect(watch).not.toContain("/thumbs/Bb/");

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
  });
});
