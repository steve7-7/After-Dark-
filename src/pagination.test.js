import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// Exercises the real build-time generator against a fixture provider, so hub
// pagination is proven rather than assumed. The generator is normally limited
// by a provider that the sandbox cannot reach; AFTERDARK_API/AFTERDARK_DIST
// point it at a local stand-in and a throwaway output directory.
const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const PER_PAGE = 24;
const TOTAL = 500;

const video = (n) => ({
  id: String(n).padStart(11, "a"), title: `Listing ${n}`, views: 1000 - n, rate: "4.2",
  length_min: "12:30", length_sec: 750, added: "2026-11-20 10:00:00",
  embed: `https://example.com/e/${n}`, default_thumb: { src: `https://cdn.example.com/${n}.jpg` },
  keywords: "amateur", url: `https://example.com/v/${n}`,
});

let server, dist, port;

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    res.setHeader("content-type", "application/json");
    if (u.pathname === "/video/search/") {
      const page = Number(u.searchParams.get("page") || 1);
      const per = Number(u.searchParams.get("per_page") || PER_PAGE);
      const start = (page - 1) * per;
      res.end(JSON.stringify({
        videos: Array.from({ length: per }, (_, i) => video(start + i + 1)),
        total_count: TOTAL, page, total_pages: 21, per_page: per,
      }));
      return;
    }
    if (u.pathname === "/categories/") {
      res.end(JSON.stringify({ categories: [{ id: 1, name: "Amateur", slug: "amateur", total_videos: TOTAL }] }));
      return;
    }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
  dist = await mkdtemp(path.join(tmpdir(), "afterdark-seo-"));
  await run("node", ["scripts/generate-seo.mjs"], {
    cwd: ROOT,
    env: { ...process.env, AFTERDARK_API: `http://127.0.0.1:${port}`, AFTERDARK_DIST: dist },
  });
}, 120_000);

afterAll(async () => {
  await new Promise((r) => server.close(r));
  await rm(dist, { recursive: true, force: true });
});

const read = (rel) => readFile(path.join(dist, rel), "utf8");
const cards = (html) => new Set([...html.matchAll(/\/watch\/([a-z0-9]{11})\//g)].map((m) => m[1]));

describe("hub pagination in the SEO generator", () => {
  it("writes a continuation page when a hub has more listings than fit", async () => {
    const page2 = await read("category/amateur/page/2/index.html");
    expect(page2).toContain("<title>Amateur Videos — Page 2 — AfterDark</title>");
  });

  it("keeps each page self-canonical so page 2 is not a duplicate of page 1", async () => {
    const p1 = await read("category/amateur/index.html");
    const p2 = await read("category/amateur/page/2/index.html");
    expect(p1).toMatch(/rel="canonical" href="https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/"/);
    expect(p2).toMatch(/rel="canonical" href="https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/page\/2\/"/);
  });

  it("puts different listings on each page", async () => {
    const p1 = cards(await read("category/amateur/index.html"));
    const p2 = cards(await read("category/amateur/page/2/index.html"));
    expect(p1.size).toBe(PER_PAGE);
    expect(p2.size).toBe(PER_PAGE);
    expect([...p1].filter((id) => p2.has(id))).toHaveLength(0);
  });

  it("links the pages to each other with a crawlable pager", async () => {
    const p2 = await read("category/amateur/page/2/index.html");
    expect(p2).toContain('href="/category/amateur/"');
    expect(p2).toContain('aria-current="page">2');
  });

  it("only lists pages that hold listings in the sitemap", async () => {
    const sitemap = await read("sitemap.xml");
    expect(sitemap).toContain("/category/amateur/page/2/");
    expect(sitemap).not.toContain("/category/amateur/page/3/");
    // page 1 is advertised exactly once
    expect(sitemap.match(/<loc>https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/<\/loc>/g)).toHaveLength(1);
  });

  it("gives the continuation page its own prose instead of repeating page 1", async () => {
    const p1 = await read("category/amateur/index.html");
    const p2 = await read("category/amateur/page/2/index.html");
    expect(p2).toContain("This is page 2 of 2");
    expect(p1).not.toContain("This is page 1 of 2");
    expect(p2).toContain("500 listings for this topic");
  });
});
