import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { URL as NodeURL } from "node:url";
import { promisify } from "node:util";
import {
  dayOf, dayPath, lookupPath, mergeRow, normalizeVideo,
} from "../scripts/archive-sweep.mjs";
import { PINNED_WATCH_LISTINGS } from "./watch-index.js";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const A = "AAAAAAAAAAA";
const B = "BBBBBBBBBBB";
const C = "CCCCCCCCCCC"; // only an excluded category: must never be stored
const D = "DDDDDDDDDDD";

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
        categories: [
          { name: "Mature", slug: "mature", videos: 120 },
          { name: "Teen", slug: "teen", videos: 999 },
        ],
      }));
      return;
    }
    if (url.pathname === "/video/search/") {
      const q = url.searchParams.get("query");
      const order = url.searchParams.get("order");
      const page = url.searchParams.get("page");
      let videos = [];
      if (q === "all" && order === "latest" && page === "1") {
        videos = mode === "second"
          ? [
              makeVideo({ views: 999, rate: "4.5", default_thumb: { src: "" }, embed: "" }),
              makeVideo({ id: B, title: "Quiet Harbour Morning", views: 200 }),
            ]
          : [
              makeVideo(),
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
      res.end(JSON.stringify({ videos, total_count: videos.length }));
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

function sweep(dir, { force = false, cellsPerPass = 50 } = {}) {
  const args = [
    "scripts/archive-sweep.mjs",
    "--dir", dir,
    "--passes", "1",
    "--cells-per-pass", String(cellsPerPass),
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

    const month = await readJson(dir, "months/2026-01.json");
    expect(month.days["2026-01-02"].n).toBe(2);
    expect(month.days["2026-01-03"].n).toBe(1);

    const day = await readJson(dir, "listings/2026/01/02.json");
    expect(day.rows.map((r) => r.id)).toEqual([B, A]); // newest first, seq breaks ties
    const a = day.rows.find((r) => r.id === A);
    expect(a.thumb).toBe("https://img.example/a.jpg");
    expect(a.embed).toBe("https://provider.example/embed/a");
    expect(a.source).toBe("latest:all:p1");
    expect(a.discovered_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(a.seen_at).toBe(new Date().toISOString().slice(0, 10));

    const pinnedDay = await readJson(dir, dayPath(dayOf(PINNED_WATCH_LISTINGS[0].added)));
    expect(pinnedDay.rows.map((r) => r.id)).toContain(PINNED_WATCH_LISTINGS[0].id);

    const lookup = await readJson(dir, lookupPath(A));
    expect(lookup[A]).toEqual(["listings/2026/01/02.json"]);

    const cells = await readJson(dir, "state/cells.json");
    expect(cells.cells["latest:all:p1"].rows).toBe(2);
    // Page 2 was never asked for: page 1 did not come back full.
    expect(cells.cells["most-popular:Mature:p2"]).toBeUndefined();
    expect(requests.some((r) => r.includes("query=Mature") && r.includes("page=2"))).toBe(false);
    // The excluded category never became a search query.
    expect(requests.some((r) => r.includes("query=Teen"))).toBe(false);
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
});
