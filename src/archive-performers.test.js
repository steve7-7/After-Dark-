// @vitest-environment jsdom
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { URL as NodeURL } from "node:url";
import { promisify } from "node:util";
import {
  archiveSlug, fetchArchivePerformers, normalizeArchiveDirectory, normalizeArchiveProfile,
} from "../scripts/fetch-content.mjs";

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");

const STAR = { id: 101, name: "Fixture Star", gender: "female", videos: 42, photos: 7, url: "https://provider.example/star" };
const SECOND = { id: 102, name: "Second Star", gender: "male", videos: 10, photos: 2, url: "https://provider.example/second" };

let server, port, mode, directories = [], requests = [];

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new NodeURL(req.url, "http://fixture.test");
    requests.push(`${url.pathname}?${url.searchParams}`);
    res.setHeader("Content-Type", "application/json");
    const json = (body) => res.end(JSON.stringify(body));

    // Stored-videos archive (AFTERDARK_ARCHIVE_URL points here in tests).
    if (url.pathname.startsWith("/archive/")) {
      if (mode === "archive-down") { res.statusCode = 404; return res.end("{}"); }
      if (url.pathname === "/archive/performers/directory.json") {
        return json({
          version: 1,
          performers: [
            { ...STAR, thumb: "https://img.example/star.jpg", miss: false, checkedAt: 111, firstSeenAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z" },
            { ...SECOND, thumb: "", miss: true, checkedAt: 222, firstSeenAt: "2026-01-01T00:00:00.000Z", lastSeenAt: "2026-01-02T00:00:00.000Z" },
          ],
        });
      }
      if (url.pathname === "/archive/performers/profiles/fixture-star.json") {
        return json({
          ...STAR, slug: "fixture-star", generatedAt: 4242,
          listings: [{
            id: "AAAAAAAAAAA", title: "Fixture Star Showcase", keywords: "mature",
            views: 500, rate: "4.5", length_min: "10:00", length_sec: 600,
            added: "2026-01-02T03:04:05", thumb: "https://img.example/a.jpg",
            url: "https://provider.example/watch/a", embed: "https://provider.example/embed/a",
            categories: [{ name: "Mature", slug: "mature" }],
          }],
          topics: [{ name: "Mature", count: 1 }],
        });
      }
      res.statusCode = 404;
      return res.end("{}");
    }

    // Live provider fixture (AFTERDARK_API points here).
    if (url.pathname === "/eporner/pornstars/") {
      return json({ pornstars: [{ id: 999, name: "Live Only Star", gender: "female", videos: 3, photos: 1, url: "https://provider.example/live" }], total_count: 1, total_pages: 1 });
    }
    if (url.pathname === "/eporner/video/search/") {
      const q = url.searchParams.get("query");
      const order = url.searchParams.get("order");
      const fields = url.searchParams.get("fields") || "";
      if (order === "top-rated" && fields.includes("pornstars")) {
        return json({ videos: [{ id: "AAAAAAAAAAA", title: "Live Only Star Reel", pornstars: [{ name: "Live Only Star" }], default_thumb: { src: "https://img.example/live.jpg" } }] });
      }
      if (order === "most-popular" && fields.includes("pornstars") && q === "Live Only Star") {
        return json({ videos: [{ id: "BBBBBBBBBBB", title: "Live Only Star Feature", pornstars: [{ name: "Live Only Star" }], default_thumb: { src: "https://img.example/live2.jpg" }, categories: [{ name: "Mature", slug: "mature" }] }] });
      }
      return json({ videos: [], total_count: 0 });
    }
    if (url.pathname === "/eporner/categories/") return json({ categories: [] });
    res.statusCode = 404;
    return res.end("{}");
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

async function tempOut() {
  const dir = await mkdtemp(path.join(tmpdir(), "afterdark-snapshot-"));
  directories.push(dir);
  return path.join(dir, "snapshot.js");
}

async function runSnapshot(out) {
  return run(process.execPath, ["scripts/fetch-content.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      AFTERDARK_API: `http://127.0.0.1:${port}/eporner`,
      AFTERDARK_ARCHIVE_URL: `http://127.0.0.1:${port}/archive`,
      AFTERDARK_SNAPSHOT_OUT: out,
    },
  });
}

async function readSnapshot(out) {
  const { readFile } = await import("node:fs/promises");
  const text = await readFile(out, "utf8");
  const match = text.match(/export default ([\s\S]*);\s*$/);
  if (!match) throw new Error(`snapshot file has no default export: ${out}`);
  return JSON.parse(match[1]);
}

describe("archive performers reader", () => {
  it("normalises stored directory/profile payloads into snapshot shapes", () => {
    expect(normalizeArchiveDirectory({
      performers: [
        { id: 101, name: "Fixture Star", thumb: "https://img.example/star.jpg", checkedAt: 111, firstSeenAt: "x" },
        { id: 102, name: "Second Star", thumb: "", checkedAt: 222 },
        { id: 103 },
      ],
    })).toEqual([
      { id: 101, name: "Fixture Star", thumb: "https://img.example/star.jpg", miss: false, checkedAt: 111 },
      { id: 102, name: "Second Star", thumb: "", miss: true, checkedAt: 222 },
    ]);
    expect(normalizeArchiveDirectory(null)).toEqual([]);
    expect(archiveSlug("Fixture Star!")).toBe("fixture-star");

    const profile = normalizeArchiveProfile({
      name: "Fixture Star",
      listings: [
        { id: "AAAAAAAAAAA", title: "Kept", thumb: "https://img.example/a.jpg", categories: [{ name: "Mature", slug: "mature" }] },
        { id: "short", title: "Dropped" },
      ],
      topics: [{ name: "Mature", count: 1 }],
    });
    expect(profile.listings).toHaveLength(1);
    expect(profile.listings[0].thumb).toBe("https://img.example/a.jpg");
    expect(profile.listings[0].categories).toBeUndefined();
    expect(normalizeArchiveProfile({ name: "Nobody", listings: [] })).toBeNull();
  });

  it("returns null when the archive has no usable directory", async () => {
    const notFound = async () => ({ ok: false, json: async () => ({}) });
    await expect(fetchArchivePerformers({ archiveBase: "http://fixture.test/archive", fetchImpl: notFound })).resolves.toBeNull();
    const throwing = async () => { throw new Error("network down"); };
    await expect(fetchArchivePerformers({ archiveBase: "http://fixture.test/archive", fetchImpl: throwing })).resolves.toBeNull();
  });
});

describe("snapshot build performers source", () => {
  it("seeds performers and profiles from the stored archive, skipping live fetches", async () => {
    mode = "archive-up";
    const out = await tempOut();
    const { stdout } = await runSnapshot(out);
    expect(stdout).toContain("from stored archive");

    const snapshot = await readSnapshot(out);
    expect(snapshot.performers.map((p) => p.name)).toEqual(["Fixture Star", "Second Star"]);
    expect(snapshot.performers[0].thumb).toBe("https://img.example/star.jpg");
    expect(snapshot.performers[1]).toMatchObject({ thumb: "", miss: true, checkedAt: 222 });
    expect(snapshot.performerProfiles).toHaveLength(1);
    expect(snapshot.performerProfiles[0].slug).toBe("fixture-star");
    expect(snapshot.performerProfiles[0].listings[0].thumb).toBe("https://img.example/a.jpg");
    // The live directory endpoint was not needed at all.
    expect(requests.some((r) => r.startsWith("/eporner/pornstars/"))).toBe(false);
  });

  it("falls back to the live provider when the archive is unavailable", async () => {
    mode = "archive-down";
    const out = await tempOut();
    const { stdout } = await runSnapshot(out);
    expect(stdout).toContain("performer thumbnails resolved");

    const snapshot = await readSnapshot(out);
    expect(snapshot.performers).toEqual([
      { id: 999, name: "Live Only Star", thumb: "https://img.example/live.jpg", miss: false, checkedAt: expect.any(Number) },
    ]);
    expect(snapshot.performerProfiles).toHaveLength(1);
    expect(snapshot.performerProfiles[0].name).toBe("Live Only Star");
    expect(requests.some((r) => r.startsWith("/eporner/pornstars/"))).toBe(true);
  });
});
