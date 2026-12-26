import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

// Exercises the real build-time generator against a fixture provider, so hub
// pagination and the request budget are proven rather than assumed. The
// generator normally talks to a provider this sandbox cannot reach;
// AFTERDARK_API/AFTERDARK_DIST/AFTERDARK_MAX_REQUESTS redirect it.
const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");
const PER_PAGE = 60;
const CATS = 6;
const NAMES = ["Amateur", "Anal", "Asian", "BBW", "Babe", "Bikini"];
const totalRequests = { count: 0 };

const video = (n) => ({
  id: String(n).padStart(11, "a"), title: `Listing ${n}`, views: 1000 - n, rate: "4.2",
  length_min: "12:30", length_sec: 750, added: "2026-11-20 10:00:00",
  embed: `https://example.com/e/${n}`, default_thumb: { src: `https://cdn.example.com/${n}.jpg` },
  keywords: "amateur", url: `https://example.com/v/${n}`,
});

let server, port;

async function generate({ budget, cats = CATS }) {
  const dist = await mkdtemp(path.join(tmpdir(), "afterdark-seo-"));
  const { stdout } = await run("node", ["scripts/generate-seo.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      AFTERDARK_API: `http://127.0.0.1:${port}`,
      AFTERDARK_DIST: dist,
      AFTERDARK_MAX_REQUESTS: String(budget),
      AFTERDARK_ARCHIVE_LISTINGS: "0",
      FIXTURE_CATS: String(cats),
    },
  });
  return { dist, stdout };
}

beforeAll(async () => {
  server = createServer((req, res) => {
    const u = new URL(req.url, "http://x");
    res.setHeader("content-type", "application/json");
    if (u.pathname === "/video/search/") {
      totalRequests.count += 1;
      const page = Number(u.searchParams.get("page") || 1);
      const per = Number(u.searchParams.get("per_page") || PER_PAGE);
      const start = (page - 1) * per;
      res.end(JSON.stringify({
        videos: Array.from({ length: per }, (_, i) => video(start + i + 1)),
        total_count: 500, page, total_pages: 21, per_page: per,
      }));
      return;
    }
    if (u.pathname === "/categories/") {
      // The generator passes FIXTURE_CATS through the child env, which this
      // process does not share, so the count rides on the request instead.
      const n = Number(u.searchParams.get("cats") || process.env.FIXTURE_CATS || CATS);
      res.end(JSON.stringify({
        categories: Array.from({ length: n }, (_, i) => ({
          id: i + 1, name: NAMES[i % NAMES.length], slug: NAMES[i % NAMES.length].toLowerCase(), total_videos: 500,
        })),
      }));
      return;
    }
    res.statusCode = 404; res.end("{}");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
}, 60_000);

afterAll(async () => {
  await new Promise((r) => server.close(r));
});

const read = (dist, rel) => readFile(path.join(dist, rel), "utf8");
// Watch hrefs are /watch/<title-slug>-<id>/ now; capture the trailing id.
const cards = (html) => new Set([...html.matchAll(/\/watch\/(?:[a-z0-9-]+-)?([A-Za-z0-9]{11})\//g)].map((m) => m[1]));

describe("hub pagination", () => {
  let dist;
  beforeAll(async () => { ({ dist } = await generate({ budget: 400, cats: 1 })); }, 120_000);

  it("writes a continuation page when a hub has more listings than fit", async () => {
    const page2 = await read(dist, "category/amateur/page/2/index.html");
    expect(page2).toContain("<title>Amateur Videos — Page 2 — AfterDark</title>");
  });

  it("keeps each page self-canonical so page 2 is not a duplicate of page 1", async () => {
    const p1 = await read(dist, "category/amateur/index.html");
    const p2 = await read(dist, "category/amateur/page/2/index.html");
    expect(p1).toMatch(/rel="canonical" href="https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/"/);
    expect(p2).toMatch(/rel="canonical" href="https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/page\/2\/"/);
  });

  it("puts different listings on each page", async () => {
    const p1 = cards(await read(dist, "category/amateur/index.html"));
    const p2 = cards(await read(dist, "category/amateur/page/2/index.html"));
    expect(p1.size).toBe(PER_PAGE);
    expect(p2.size).toBe(PER_PAGE);
    expect([...p1].filter((id) => p2.has(id))).toHaveLength(0);
  });

  it("links the pages to each other with a crawlable pager", async () => {
    const p2 = await read(dist, "category/amateur/page/2/index.html");
    expect(p2).toContain('href="/category/amateur/"');
    expect(p2).toContain('aria-current="page">2');
  });

  it("stops at the depth this hub earned, even when more listings exist", async () => {
    // The fixture always reports 500 more listings, so only the per-hub depth
    // ends this. One category is the head of the ranked list, so it earns the
    // deepest tier.
    const last = await read(dist, "category/amateur/page/8/index.html");
    expect(last).toContain("Page 8");
    await expect(read(dist, "category/amateur/page/9/index.html")).rejects.toThrow();
  });

  it("lists every page that holds listings in the sitemap, and page 1 once", async () => {
    const sitemap = await read(dist, "sitemap.xml");
    expect(sitemap).toContain("/category/amateur/page/2/");
    expect(sitemap).toContain("/category/amateur/page/8/");
    expect(sitemap).not.toContain("/category/amateur/page/9/");
    expect(sitemap.match(/<loc>https:\/\/afterdark\.hyper\.co\.ke\/category\/amateur\/<\/loc>/g)).toHaveLength(1);
  });

  it("gives continuation pages their own prose instead of repeating page 1", async () => {
    const p1 = await read(dist, "category/amateur/index.html");
    const p2 = await read(dist, "category/amateur/page/2/index.html");
    expect(p2).toContain("This is page 2 of 8");
    expect(p1).not.toContain("This is page 1 of");
    expect(p2).toContain("500 listings for this topic");
  });
});

describe("listing-request budget", () => {
  it("never exceeds the budget", async () => {
    const before = totalRequests.count;
    await generate({ budget: 7, cats: CATS });
    expect(totalRequests.count - before).toBeLessThanOrEqual(7);
  });

  it("gives every hub its first page before any hub gets a second", async () => {
    const { dist, stdout } = await generate({ budget: 9, cats: CATS });
    // 6 hubs: 6 requests for page 1, so every hub has a real page...
    const pageOne = await Promise.all(["amateur", "anal", "asian", "bbw", "babe", "bikini"]
      .map((slug) => read(dist, `category/${slug}/index.html`)));
    expect(pageOne.every((html) => html.includes("listings"))).toBe(true);
    expect(pageOne.every((html) => html.includes('content="index,follow"'))).toBe(true);
    // ...and the 3 left over deepen the head of the ranked list instead of
    // being spread one page each across it.
    await expect(read(dist, "category/amateur/page/2/index.html")).resolves.toContain("Page 2");
    await expect(read(dist, "category/amateur/page/4/index.html")).resolves.toContain("Page 4");
    await expect(read(dist, "category/bikini/page/2/index.html")).rejects.toThrow();
    // the cut-off is reported, not silent
    expect(stdout).toContain("request budget of 9 reached");
  });
});

describe("request budget configuration", () => {
  const runWith = async (value) => {
    const dist = await mkdtemp(path.join(tmpdir(), "afterdark-budget-"));
    return run("node", ["scripts/generate-seo.mjs"], {
      cwd: ROOT,
      env: {
        ...process.env,
        AFTERDARK_API: `http://127.0.0.1:${port}`,
        AFTERDARK_DIST: dist,
        AFTERDARK_MAX_REQUESTS: value,
        AFTERDARK_ARCHIVE_LISTINGS: "0",
        FIXTURE_CATS: "3",
      },
    });
  };

  it("falls back to the default instead of running unbounded when the value is malformed", async () => {
    const { stdout, stderr } = await runWith("abc");
    // NaN would make every cap comparison false, so the build would never stop.
    expect(stderr).toContain('AFTERDARK_MAX_REQUESTS="abc" is not a positive number');
    expect(stdout).toMatch(/SEO: \d+ listing requests/);
    expect(stdout).not.toMatch(/budget of NaN/);
  });

  it("refuses zero and negative values the same way", async () => {
    for (const value of ["0", "-5"]) {
      const { stderr } = await runWith(value);
      expect(stderr).toContain("is not a positive number");
    }
  });

  it("honours an explicit budget", async () => {
    const { stdout } = await runWith("3");
    // Three hubs, three requests: phase 1 exactly, then a reported stop.
    expect(stdout).toContain("request budget of 3 reached");
  });
});
