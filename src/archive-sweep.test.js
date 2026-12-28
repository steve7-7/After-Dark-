import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { URL as NodeURL } from "node:url";
import { promisify } from "node:util";
import {
  buildPlan, buildProfile, createFolderStore, dayOf, dayPath, downloadThumbImage,
  lookupPath, mergeRow, normalizePerformer, normalizePornstars,
  normalizeProviderCategoryTotal, normalizeQuality, normalizeVideo, performerSlug,
  performerThumbDue, pickPerformerThumb, runSweep, thumbExtFor,
} from "../scripts/archive-sweep.mjs";
import { THUMB_FILE_RE, hostedThumbUrl, thumbFilePath } from "../scripts/lib/thumb.mjs";
import { PINNED_WATCH_LISTINGS } from "./watch-index.js";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const A = "AAAAAAAAAAA";
const B = "BBBBBBBBBBB";
const C = "CCCCCCCCCCC"; // only an excluded category: must never be stored
const D = "DDDDDDDDDDD";
// Minimal JPEG-shaped bytes: magic header + EOI marker is all the
// thumbnail sniffer (and these fixtures) ever look at.
const JPEG_BYTES = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01,
  0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

const makeVideo = (overrides = {}) => ({
  id: A,
  title: "Harbour Lights at Dawn",
  keywords: "mature, harbour",
  added: "2026-01-02 03:04:05",
  length_sec: 600,
  length_min: "10:00",
  views: 100,
  rate: "4.0",
  default_thumb: { src: "https://img.example/a.jpg" },
  url: "https://provider.example/watch/a",
  embed: "https://provider.example/embed/a",
  categories: [{ name: "Mature", slug: "mature" }],
  ...overrides,
});

let server, port, mode, directories = [], requests = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new NodeURL(req.url, "http://fixture.test");
    requests.push(`${url.pathname}?${url.searchParams}`);
    res.setHeader("Content-Type", "application/json");
    if (mode === "down") { res.statusCode = 503; res.end("{}"); return; }
    if (url.pathname === "/categories/") {
      res.end(JSON.stringify({
        categories: mode === "search-total"
          ? [{ name: "Mature", slug: "mature" }]
          : [
              { name: "Mature", slug: "mature", videos: 120 },
              { name: "Teen", slug: "teen", videos: 999 },
            ],
      }));
      return;
    }
    if (url.pathname === "/pornstars/" && mode === "pages") {
      const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
      const perPage = Math.max(1, Number(url.searchParams.get("per_page")) || 60);
      const pornstars = Array.from({ length: perPage }, (_, i) => {
        const n = (page - 1) * perPage + i;
        return { id: 1000 + n, name: `Star ${n + 1}`, gender: "female", videos: 10, photos: 1 };
      });
      res.end(JSON.stringify({ pornstars, total_count: 300 }));
      return;
    }
    if (url.pathname === "/pornstars/") {
      res.end(JSON.stringify({
        pornstars: [
          { id: 101, name: "Fixture Star", gender: "female", videos: 42, photos: 7, url: "https://provider.example/star" },
          { id: 102, name: "Second Star", gender: "male", videos: 10, photos: 2, url: "https://provider.example/second" },
        ],
        total_count: 2,
      }));
      return;
    }
    if (url.pathname === "/video/search/") {
      const q = url.searchParams.get("query");
      const order = url.searchParams.get("order");
      const page = url.searchParams.get("page");
      const fields = url.searchParams.get("fields") || "";
      let videos = [];
      if (order === "top-rated") {
        // Thumbnail hunts: one tagged hit, one empty answer.
        videos = q === "Fixture Star"
          ? [makeVideo({ title: "Fixture Star Reel", pornstars: [{ name: "Fixture Star" }], default_thumb: { src: "https://img.example/star.jpg" } })]
          : [];
      } else if (order === "most-popular" && fields.includes("pornstars")) {
        videos = q === "Fixture Star"
          ? [
              makeVideo({ id: D, title: "Fixture Star Showcase", pornstars: [{ name: "Fixture Star" }] }),
              makeVideo({ id: B, title: "Unrelated Clip", pornstars: [{ name: "Someone Else" }] }),
            ]
          : [];
      }
      if (q === "all" && order === "latest" && page === "1") {
        videos = mode === "second"
          ? [
              makeVideo({ views: 999, rate: "4.5", default_thumb: { src: "" }, embed: "" }),
              makeVideo({ id: B, title: "Quiet Harbour Morning", views: 200 }),
            ]
          : [
              makeVideo({
                pornstars: [{ id: 101, name: "Fixture Star", url: "https://provider.example/star" }],
                quality: { max: "1080p", available: ["360p", "720p", "1080p"], hd: true, fps: 30, vr: false },
              }),
              makeVideo({ id: B, title: "Quiet Harbour Morning", views: 200 }),
            ];
      } else if (q === "all" && order === "top-monthly" && page === "1") {
        videos = [makeVideo({
          id: C,
          title: "Excluded Topic Clip",
          categories: [{ name: "Teen", slug: "teen" }],
        })];
      } else if (q === "Mature" && order === "most-popular" && page === "1") {
        videos = [makeVideo({ id: D, title: "Mature Harbour Special", added: "2026-01-03 04:05:06" })];
      }
      const totalCount = mode === "search-total" && q === "Mature" ? 4321 : videos.length;
      res.end(JSON.stringify({ videos, total_count: totalCount }));
      return;
    }
    if (url.pathname === "/thumb.jpg") {
      if (mode === "thumbs-down") { res.statusCode = 503; res.end("nope"); return; }
      res.setHeader("Content-Type", "image/jpeg");
      res.end(JPEG_BYTES);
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
  requests = [];
});

async function tempDir() {
  const dir = await mkdtemp(path.join(tmpdir(), "afterdark-archive-"));
  directories.push(dir);
  return dir;
}

function sweep(dir, { force = false, cellsPerPass = 50, listingThumbs = 0 } = {}) {
  const args = [
    "scripts/archive-sweep.mjs",
    "--dir", dir,
    "--passes", "1",
    "--cells-per-pass", String(cellsPerPass),
    "--listing-thumbs", String(listingThumbs),
    "--pause", "0",
  ];
  if (force) args.push("--force");
  return run(process.execPath, args, {
    cwd: ROOT,
    env: { ...process.env, AFTERDARK_API: `http://127.0.0.1:${port}` },
  });
}

const readJson = async (dir, file) => JSON.parse(await readFile(path.join(dir, file), "utf8"));

describe("archive row normalisation", () => {
  it("files a listing by its provider date, undated when there is none", () => {
    expect(dayOf("2026-01-02 03:04:05")).toBe("2026-01-02");
    expect(dayOf("")).toBe("undated");
    expect(dayPath("2026-01-02")).toBe("listings/2026/01/02.json");
    expect(dayPath("undated")).toBe("listings/undated.json");
  });

  it("rejects bad ids and listings whose categories are all excluded", () => {
    const cell = { query: "all", order: "latest", page: 1 };
    expect(normalizeVideo(makeVideo({ id: "too-short" }), cell)).toBeNull();
    expect(normalizeVideo(makeVideo({ title: "" }), cell)).toBeNull();
    expect(normalizeVideo(makeVideo({
      categories: [{ name: "Teen", slug: "teen" }],
    }), cell)).toBeNull();
    const ok = normalizeVideo(makeVideo(), cell);
    expect(ok.thumb).toBe("https://img.example/a.jpg");
    expect(ok.added).toBe("2026-01-02T03:04:05");
    expect(ok.source).toBe("latest:all:p1");
  });

  it("stores performer tags and quality flags from provider rows", () => {
    const cell = { query: "all", order: "latest", page: 1 };
    const ok = normalizeVideo(makeVideo({
      pornstars: [
        { id: 101, name: " Fixture Star ", url: "https://provider.example/star", gender: "female", videos: "42" },
        { id: 101, name: "Fixture Star Again" },
        "Second Star",
        { name: "" },
      ],
      quality: { max: "1080p", available: ["360p", "720p", "1080p", "1080p"], hd: true, fps: "30", vr: false },
    }), cell);
    expect(ok.pornstars).toEqual([
      { id: 101, name: "Fixture Star", url: "https://provider.example/star", gender: "female", videos: 42 },
      { id: null, name: "Second Star", url: "" },
    ]);
    expect(ok.quality).toEqual({
      max: "1080p", available: ["360p", "720p", "1080p"], hd: true, fps: 30, vr: false,
    });
    expect(normalizeQuality({ available: ["480p", "720p"] })).toEqual({
      max: "720p", available: ["480p", "720p"], hd: true, fps: 0, vr: false,
    });
    expect(normalizeQuality(null)).toBeNull();
    expect(normalizeQuality({})).toBeNull();
    expect(normalizePornstars(undefined)).toEqual([]);
  });

  it("normalises provider category totals from any published count field", () => {
    expect(normalizeProviderCategoryTotal({ name: "Mature", slug: "mature", videos: "120" }))
      .toEqual({ slug: "mature", name: "Mature", total_count: 120, source: "categories" });
    expect(normalizeProviderCategoryTotal({ name: "Housewives", total_count: 77 }, "search-total_count"))
      .toEqual({ slug: "housewives", name: "Housewives", total_count: 77, source: "search-total_count" });
    expect(normalizeProviderCategoryTotal({ name: "Mature", slug: "mature" })).toBeNull();
  });

  it("refreshes mutable fields but never blanks thumb/url/embed or backdates a row", () => {
    const row = {
      seq: 7, id: A, title: "Harbour Lights at Dawn", keywords: "mature",
      categories: [{ name: "Mature", slug: "mature" }],
      length_sec: 600, length_min: "10:00", views: 100, rate: "4.0",
      thumb: "https://img.example/a.jpg", url: "https://provider.example/watch/a",
      embed: "https://provider.example/embed/a", added: "2026-01-02T03:04:05",
      source: "latest:all:p1", discovered_at: "2026-01-02T00:00:00.000Z", seen_at: "2026-01-02",
    };
    const incoming = normalizeVideo(makeVideo({
      views: 999, default_thumb: { src: "" }, embed: "", added: "2026-02-01 00:00:00",
    }), { query: "all", order: "top-monthly", page: 1 });
    mergeRow(row, incoming, "2026-01-05");
    expect(row.views).toBe(999);
    expect(row.thumb).toBe("https://img.example/a.jpg");
    expect(row.embed).toBe("https://provider.example/embed/a");
    expect(row.added).toBe("2026-01-02T03:04:05");
    expect(row.source).toBe("latest:all:p1");
    expect(row.seen_at).toBe("2026-01-05");
  });

  it("refreshes performer tags and quality, without blanking them on thinner responses", () => {
    const cell = { query: "all", order: "latest", page: 1 };
    const row = normalizeVideo(makeVideo({
      pornstars: [{ id: 1, name: "Old Star", url: "https://provider.example/old" }],
      quality: { max: "720p", available: ["720p"], hd: true, fps: 24, vr: false },
    }), cell);
    const richer = normalizeVideo(makeVideo({
      pornstars: [{ id: 101, name: "Fixture Star", url: "https://provider.example/star" }],
      quality: { max: "1080p", available: ["1080p"], hd: true, fps: 60, vr: true },
    }), cell);
    mergeRow(row, richer, "2026-01-05");
    expect(row.pornstars).toEqual([{ id: 101, name: "Fixture Star", url: "https://provider.example/star" }]);
    expect(row.quality).toEqual({ max: "1080p", available: ["1080p"], hd: true, fps: 60, vr: true });

    const thinner = normalizeVideo(makeVideo(), cell);
    mergeRow(row, thinner, "2026-01-06");
    expect(row.pornstars).toEqual([{ id: 101, name: "Fixture Star", url: "https://provider.example/star" }]);
    expect(row.quality.fps).toBe(60);
  });

  it("plans profile cells for the whole stored directory by default", () => {
    const entries = Array.from({ length: 300 }, (_, i) => ({ id: i + 1, name: `Star ${i + 1}` }));
    const profiles = buildPlan([], entries).filter((c) => c.kind === "profile");
    expect(profiles).toHaveLength(300);
    expect(profiles[0].query).toBe("Star 1");
    expect(profiles[299].query).toBe("Star 300");
    expect(buildPlan([], entries, 6).filter((c) => c.kind === "profile")).toHaveLength(6);
  });

  it("normalises performer directory entries and slugs", () => {
    expect(normalizePerformer({ id: 101, name: "Fixture Star", gender: "female", videos: "42", photos: 7 })).toEqual({
      id: 101, name: "Fixture Star", gender: "female", videos: 42, photos: 7, url: "",
    });
    expect(normalizePerformer({ name: "No Id" })).toBeNull();
    expect(normalizePerformer({ id: 1 })).toBeNull();
    expect(performerSlug("Fixture Star!")).toBe("fixture-star");
  });

  it("picks performer thumbnails by tag, then title, then first hit", () => {
    const rows = [
      makeVideo({ id: B, title: "Other Clip", default_thumb: { src: "https://img.example/other.jpg" } }),
      makeVideo({ title: "Fixture Star Reel", pornstars: [{ name: "Fixture Star" }], default_thumb: { src: "https://img.example/star.jpg" } }),
    ];
    expect(pickPerformerThumb("Fixture Star", rows)).toBe("https://img.example/star.jpg");
    expect(pickPerformerThumb("Fixture Star", [])).toBe("");
    const now = 1_800_000_000_000;
    const day = 24 * 60 * 60_000;
    expect(performerThumbDue({ thumb: "", checkedAt: now - day }, now)).toBe(false); // miss honoured 3d
    expect(performerThumbDue({ thumb: "", checkedAt: now - 4 * day }, now)).toBe(true);
    expect(performerThumbDue({ thumb: "x", checkedAt: now - 29 * day }, now)).toBe(false); // thumb held 30d
    expect(performerThumbDue({ thumb: "", checkedAt: 0 }, now)).toBe(true);
  });

  it("builds a profile only from listings tied to that performer", () => {
    const performer = normalizePerformer({ id: 101, name: "Fixture Star", gender: "female", videos: 42, photos: 7 });
    const profile = buildProfile(performer, [
      makeVideo({
        id: D, title: "Fixture Star Showcase", pornstars: [{ name: "Fixture Star" }],
        quality: { max: "720p", available: ["720p"], hd: true, fps: 30, vr: false },
      }),
      makeVideo({ id: B, title: "Unrelated Clip", pornstars: [{ name: "Someone Else" }] }),
    ], 1234);
    expect(profile.slug).toBe("fixture-star");
    expect(profile.generatedAt).toBe(1234);
    expect(profile.listings.map((v) => v.id)).toEqual([D]);
    expect(profile.listings[0].pornstars).toEqual([{ id: null, name: "Fixture Star", url: "" }]);
    expect(profile.listings[0].quality).toEqual({ max: "720p", available: ["720p"], hd: true, fps: 30, vr: false });
    expect(profile.topics).toEqual([{ name: "Mature", count: 1 }]);
    expect(buildProfile(performer, [], 1234)).toBeNull();
  });
});

describe("archive sweep against a fixture provider", () => {
  it("stores listings cumulatively in day/month/index/lookup files", async () => {
    mode = "first";
    const dir = await tempDir();
    const { stdout } = await sweep(dir);
    expect(stdout).toContain("pass 1: ok");

    const index = await readJson(dir, "index.json");
    // pinned listing + A + B + D; C (excluded category only) is skipped.
    expect(index.listings).toBe(4);
    expect(index.sweptCells).toBeGreaterThan(0);
    expect(index.months).toEqual({ "2025-12": 1, "2026-01": 3 });
    expect(index.cube.mature).toBe(4);
    // The /categories/ total is stored; the excluded Teen total never is.
    expect(index.providerCategories).toEqual({
      mature: { name: "Mature", total_count: 120, source: "categories", checkedAt: expect.any(String) },
    });

    const month = await readJson(dir, "months/2026-01.json");
    expect(month.days["2026-01-02"].n).toBe(2);
    expect(month.days["2026-01-03"].n).toBe(1);

    const day = await readJson(dir, "listings/2026/01/02.json");
    expect(day.rows.map((r) => r.id)).toEqual([B, A]); // newest first, seq breaks ties
    const a = day.rows.find((r) => r.id === A);
    expect(a.thumb).toBe("https://img.example/a.jpg");
    expect(a.embed).toBe("https://provider.example/embed/a");
    expect(a.source).toBe("latest:all:p1");
    expect(a.pornstars).toEqual([{ id: 101, name: "Fixture Star", url: "https://provider.example/star" }]);
    expect(a.quality).toEqual({ max: "1080p", available: ["360p", "720p", "1080p"], hd: true, fps: 30, vr: false });
    expect(a.discovered_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(a.seen_at).toBe(new Date().toISOString().slice(0, 10));

    const pinnedDay = await readJson(dir, dayPath(dayOf(PINNED_WATCH_LISTINGS[0].added)));
    expect(pinnedDay.rows.map((r) => r.id)).toContain(PINNED_WATCH_LISTINGS[0].id);

    const lookup = await readJson(dir, lookupPath(A));
    expect(lookup[A]).toEqual(["listings/2026/01/02.json"]);

    // The performers snapshot the /performers page is built from: directory
    // stored, thumbnails warmed for due entries only (one hit, one miss).
    const directory = await readJson(dir, "performers/directory.json");
    expect(directory.performers.map((p) => p.name)).toEqual(["Fixture Star", "Second Star"]);
    const [star, second] = directory.performers;
    expect(star.thumb).toBe("https://img.example/star.jpg");
    expect(star.miss).toBe(false);
    expect(star.checkedAt).toBeGreaterThan(0);
    expect(star.firstSeenAt).toBe(star.lastSeenAt);
    expect(second.thumb).toBe("");
    expect(second.miss).toBe(true);
    // Month-listings files mirror the day files for build-time readers:
    // every stored row of the month, in seq order.
    const monthListings = await readJson(dir, "month-listings/2026-01.json");
    expect(monthListings.month).toBe("2026-01");
    expect(monthListings.listings.map((r) => r.id)).toEqual([A, B, D]);
    const pinnedMonth = await readJson(dir, "month-listings/2025-12.json");
    expect(pinnedMonth.listings.map((r) => r.id)).toEqual([PINNED_WATCH_LISTINGS[0].id]);

    // Profiles are planned from the stored directory, so they land next run.
    await expect(access(path.join(dir, "performers/profiles/fixture-star.json"))).rejects.toThrow();

    const cells = await readJson(dir, "state/cells.json");
    expect(cells.cells["latest:all:p1"].rows).toBe(2);
    // Page 2 was never asked for: page 1 did not come back full.
    expect(cells.cells["most-popular:Mature:p2"]).toBeUndefined();
    expect(requests.some((r) => r.includes("query=Mature") && r.includes("page=2"))).toBe(false);
    // Ordinary sweeps ask the provider for tags and quality as well as categories.
    expect(requests.some((r) => decodeURIComponent(r).includes("fields=categories,pornstars,quality"))).toBe(true);
    // The excluded category never became a search query.
    expect(requests.some((r) => r.includes("query=Teen"))).toBe(false);
    // A short directory page ends the walk: page 2 was never asked for.
    const directoryPages = requests.filter((r) => r.startsWith("/pornstars/"));
    expect(directoryPages).toHaveLength(1);
    expect(directoryPages[0]).toContain("page=1");
  });

  it("stores provider category totals from search total_count when the endpoint publishes none", async () => {
    mode = "search-total";
    const dir = await tempDir();
    await sweep(dir);
    const index = await readJson(dir, "index.json");
    expect(index.providerCategories.mature).toMatchObject({
      name: "Mature", total_count: 4321, source: "search-total_count",
    });
    expect(index.providerCategories.mature.checkedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("stores the top 300 performers across five directory pages", async () => {
    mode = "pages";
    const dir = await tempDir();
    await sweep(dir);

    const directory = await readJson(dir, "performers/directory.json");
    expect(directory.performers).toHaveLength(300);
    expect(directory.performers[0].name).toBe("Star 1");
    expect(directory.performers[299].name).toBe("Star 300");
    // Pages 1-5 were read, in order, and page 6 never was.
    const pages = requests
      .filter((r) => r.startsWith("/pornstars/"))
      .map((r) => new NodeURL(`http://fixture.test${r}`).searchParams.get("page"));
    expect(pages).toEqual(["1", "2", "3", "4", "5"]);
    // Thumbnail budget (48 per pass) warmed the head of the directory;
    // the rest are stored unchecked for later passes.
    expect(directory.performers[47].checkedAt).toBeGreaterThan(0);
    expect(directory.performers[47].miss).toBe(true);
    expect(directory.performers[48].checkedAt).toBe(0);
  });

  it("backfills a missing month-listings file on the next flush", async () => {
    mode = "first";
    const dir = await tempDir();
    await sweep(dir);
    await rm(path.join(dir, "month-listings/2026-01.json"));
    await sweep(dir, { force: true });
    const restored = await readJson(dir, "month-listings/2026-01.json");
    expect(restored.listings.map((r) => r.id)).toEqual([A, B, D]);
  });

  it("re-seeing a listing refreshes it without duplicating or blanking media", async () => {
    mode = "first";
    const dir = await tempDir();
    await sweep(dir);
    const before = (await readJson(dir, "listings/2026/01/02.json")).rows.find((r) => r.id === A);

    mode = "second";
    requests = [];
    const { stdout } = await sweep(dir, { force: true });
    expect(stdout).toContain("pass 1: ok");

    const index = await readJson(dir, "index.json");
    expect(index.listings).toBe(4);
    const day = await readJson(dir, "listings/2026/01/02.json");
    expect(new Set(day.rows.map((r) => r.id)).size).toBe(day.rows.length);
    const a = day.rows.find((r) => r.id === A);
    expect(a.views).toBe(999);
    expect(a.rate).toBe("4.5");
    expect(a.thumb).toBe(before.thumb);
    expect(a.embed).toBe(before.embed);
    expect(a.seq).toBe(before.seq);
    expect(a.discovered_at).toBe(before.discovered_at);
  });

  it("writes nothing and exits 1 when the provider answers nothing", async () => {
    mode = "down";
    const dir = await tempDir();
    let error = null;
    try {
      await sweep(dir, { cellsPerPass: 3 });
    } catch (err) {
      error = err;
    }
    expect(error).not.toBeNull();
    expect(error.code).toBe(1);
    await expect(access(path.join(dir, "index.json"))).rejects.toThrow();
  });

  it("mirrors listing thumbnails into thumbs/ and records thumbFile on the row", async () => {
    const dir = await tempDir();
    const downloads = [];
    const fetchThumbImage = async (url) => {
      downloads.push(url);
      return { bytes: JPEG_BYTES, ext: "jpg" };
    };
    const runOnce = async (store) => runSweep({
      store,
      categories: [],
      fetchPage: async () => [makeVideo({
        default_thumb: { src: `http://127.0.0.1:${port}/thumb.jpg` },
      })],
      fetchThumbImage,
      thumbMirrorLimit: 10,
      force: true,
      maxCells: 50,
    });

    const store = createFolderStore(dir);
    const stats = await runOnce(store);
    expect(stats.ok).toBe(true);
    // The fixture listing and the pinned listing both get mirrored.
    expect(stats.thumbsMirrored).toBe(2);
    expect(stats.thumbMirrorFailures).toBe(0);
    await store.flush(Date.now());

    const month = await readJson(dir, "month-listings/2026-01.json");
    const a = month.listings.find((r) => r.id === A);
    expect(a.thumbFile).toBe("AA/AAAAAAAAAAA.jpg");
    expect(THUMB_FILE_RE.test(a.thumbFile)).toBe(true);
    // The provider URL stays on the row as the fallback; thumbFile names
    // the hosted copy alongside it.
    expect(a.thumb).toContain("/thumb.jpg");

    const stored = await readFile(path.join(dir, "thumbs/AA/AAAAAAAAAAA.jpg"));
    expect(stored.equals(JPEG_BYTES)).toBe(true);

    // A later pass does not re-download rows that already have a copy.
    downloads.length = 0;
    const again = await runOnce(createFolderStore(dir));
    expect(again.thumbsMirrored).toBe(0);
    expect(downloads).toHaveLength(0);
  });

  it("mirrors nothing when the budget is zero", async () => {
    const dir = await tempDir();
    const downloads = [];
    const stats = await runSweep({
      store: createFolderStore(dir),
      categories: [],
      fetchPage: async () => [makeVideo()],
      fetchThumbImage: async (url) => { downloads.push(url); return { bytes: JPEG_BYTES, ext: "jpg" }; },
      thumbMirrorLimit: 0,
      force: true,
      maxCells: 50,
    });
    expect(stats.thumbsMirrored).toBe(0);
    expect(downloads).toHaveLength(0);
  });

  it("keeps the sweep alive and the provider URL when thumbnail downloads fail", async () => {
    const dir = await tempDir();
    const store = createFolderStore(dir);
    const stats = await runSweep({
      store,
      categories: [],
      fetchPage: async () => [makeVideo({
        default_thumb: { src: `http://127.0.0.1:${port}/thumb.jpg` },
      })],
      fetchThumbImage: async () => { throw new Error("CDN down"); },
      thumbMirrorLimit: 10,
      force: true,
      maxCells: 50,
    });
    expect(stats.ok).toBe(true);
    expect(stats.thumbsMirrored).toBe(0);
    expect(stats.thumbMirrorFailures).toBe(2); // fixture listing + pinned
    await store.flush(Date.now());
    const month = await readJson(dir, "month-listings/2026-01.json");
    const a = month.listings.find((r) => r.id === A);
    expect(a.thumbFile).toBeUndefined();
    expect(a.thumb).toContain("/thumb.jpg");
    await expect(access(path.join(dir, "thumbs"))).rejects.toThrow();
  });

  it("downloads and sniffs a real thumbnail from the provider CDN shape", async () => {
    mode = "thumbs";
    const image = await downloadThumbImage(`http://127.0.0.1:${port}/thumb.jpg`);
    expect(image.ext).toBe("jpg");
    expect(image.bytes.equals(JPEG_BYTES)).toBe(true);
    mode = "thumbs-down";
    await expect(downloadThumbImage(`http://127.0.0.1:${port}/thumb.jpg`)).rejects.toThrow(/HTTP 503/);
    await expect(downloadThumbImage("not a url")).rejects.toThrow(/not a URL/);
  });
});

describe("hosted thumbnail paths", () => {
  it("builds sharded, id-named paths and rejects anything else", () => {
    expect(thumbFilePath("Abc123XYZab", "jpeg")).toBe("Ab/Abc123XYZab.jpg");
    expect(thumbFilePath("Abc123XYZab", ".PNG")).toBe("Ab/Abc123XYZab.png");
    expect(thumbFilePath("short", "jpg")).toBe("");
    expect(thumbFilePath("Abc123XYZab", "exe")).toBe("");
    expect(THUMB_FILE_RE.test("../Abc123XYZab.jpg")).toBe(false);
    expect(THUMB_FILE_RE.test("Ab/Abc123XYZab.jpg")).toBe(true);
  });

  it("resolves an own-domain URL only for staged files", () => {
    const staged = new Set(["Ab/Abc123XYZab.jpg"]);
    const base = "https://afterdark.hyper.co.ke";
    expect(hostedThumbUrl({ thumbFile: "Ab/Abc123XYZab.jpg" }, staged, base))
      .toBe("https://afterdark.hyper.co.ke/thumbs/Ab/Abc123XYZab.jpg");
    expect(hostedThumbUrl({ thumbFile: "Cd/Cdef123XYZab.jpg" }, staged, base)).toBe("");
    expect(hostedThumbUrl({ thumb: "https://cdn.example/x.jpg" }, staged, base)).toBe("");
    expect(hostedThumbUrl({ thumbFile: "../../etc/passwd" }, staged, base)).toBe("");
  });

  it("sniffs image formats from magic bytes before content-type or URL", () => {
    expect(thumbExtFor(JPEG_BYTES)).toBe("jpg");
    expect(thumbExtFor(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]))).toBe("png");
    expect(thumbExtFor(Buffer.from("GIF89a"))).toBe("gif");
    expect(thumbExtFor(Buffer.from("RIFFxxxxWEBP"))).toBe("webp");
    expect(thumbExtFor(Buffer.from("xxxxftypavif"), "image/png")).toBe("avif");
    expect(thumbExtFor(Buffer.from("????"), "image/webp")).toBe("webp");
    expect(thumbExtFor(Buffer.from("????"), "", "https://cdn.example/x.jpeg")).toBe("jpg");
    expect(thumbExtFor(Buffer.from("????"))).toBe("");
  });
});

describe("hosted media fields on stored rows", () => {
  const cell = { query: "all", order: "latest", page: 1 };

  it("attachMedia records the hosted pointer and candidates clear once set", async () => {
    const dir = await tempDir();
    const store = createFolderStore(dir);
    const ts = Date.now();
    await store.upsert(normalizeVideo(makeVideo(), cell), ts);

    const before = await store.hostedMediaCandidates(10);
    expect(before.map((c) => c.row.id)).toEqual([A]);

    const found = await store.findRow(A);
    expect(found).toBeTruthy();
    expect(store.attachMedia(found.row, found.file, { file: "source.MP4", bytes: 48.9 }))
      .toBe("AA/AAAAAAAAAAA/source.mp4");
    expect(found.row).toMatchObject({
      mediaFile: "AA/AAAAAAAAAAA/source.mp4",
      mediaKind: "mp4",
      mediaBytes: 48,
      mediaStatus: "hosted",
    });
    await store.flush(ts);

    const month = await readJson(dir, "month-listings/2026-01.json");
    expect(month.listings.find((r) => r.id === A)).toMatchObject({
      mediaFile: "AA/AAAAAAAAAAA/source.mp4",
      mediaKind: "mp4",
      mediaBytes: 48,
      mediaStatus: "hosted",
    });

    const after = await createFolderStore(dir).hostedMediaCandidates(10);
    expect(after).toEqual([]);

    // Unsafe file names and ids are rejected without touching the row.
    expect(store.attachMedia(found.row, found.file, { file: "../evil.mp4" })).toBe("");
    expect(store.attachMedia({ id: "short" }, found.file, { file: "source.mp4" })).toBe("");
    expect(found.row.mediaFile).toBe("AA/AAAAAAAAAAA/source.mp4");
  });

  it("orders ingest candidates most-viewed first", async () => {
    const dir = await tempDir();
    const store = createFolderStore(dir);
    const ts = Date.now();
    await store.upsert(normalizeVideo(makeVideo({ views: 50 }), cell), ts);
    await store.upsert(normalizeVideo(makeVideo({ id: B, title: "Quiet Harbour Morning", views: 500 }), cell), ts);
    const candidates = await store.hostedMediaCandidates(10);
    expect(candidates.map((c) => c.row.id)).toEqual([B, A]);
  });

  it("provider refreshes never blank hosted media fields", () => {
    const row = {
      ...normalizeVideo(makeVideo(), cell),
      mediaFile: "AA/AAAAAAAAAAA/source.mp4",
      mediaKind: "mp4",
      mediaBytes: 12345,
      mediaStatus: "hosted",
    };
    mergeRow(row, normalizeVideo(makeVideo({ views: 999 }), cell), "2026-01-03");
    expect(row.views).toBe(999);
    expect(row).toMatchObject({
      mediaFile: "AA/AAAAAAAAAAA/source.mp4",
      mediaKind: "mp4",
      mediaBytes: 12345,
      mediaStatus: "hosted",
    });
  });
});
