import { afterEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { collectSeoViolations } from "../scripts/lib/seo-checks.mjs";

const BASE = "https://afterdark.hyper.co.ke";
const directories = [];

afterEach(async () => {
  await Promise.all(directories.map((dir) => rm(dir, { recursive: true, force: true })));
  directories.length = 0;
});

async function fixtureDist(files) {
  const dir = await mkdtemp(path.join(tmpdir(), "afterdark-seo-check-"));
  directories.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const full = path.join(dir, rel);
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, content);
  }
  return dir;
}

const sitemap = (locs) =>
  `<?xml version="1.0"?><urlset>${locs.map((l) => `<url><loc>${l}</loc></url>`).join("")}</urlset>`;

const page = ({ canonicals = [], robots = null, refresh = false } = {}) =>
  `<html><head>` +
  canonicals.map((c) => `<link rel="canonical" href="${c}">`).join("") +
  (robots ? `<meta name="robots" content="${robots}">` : "") +
  (refresh ? `<meta http-equiv="refresh" content="0;url=${BASE}/watch/clip-AAAAAAAAAAA/">` : "") +
  `<title>T</title></head><body>content</body></html>`;

const audit = async (files) =>
  collectSeoViolations({ distDir: await fixtureDist(files), baseUrl: BASE });

const WATCH = `${BASE}/watch/clip-AAAAAAAAAAA/`;
const HUB = `${BASE}/category/amateur/`;

describe("collectSeoViolations", () => {
  it("passes a clean dist, including a legitimate noindex refresh stub", async () => {
    const { violations, stats } = await audit({
      "sitemap.xml": sitemap([`${BASE}/`, HUB, WATCH]),
      "index.html": page({ canonicals: [`${BASE}/`] }),
      "category/amateur/index.html": page({ canonicals: [HUB] }),
      "watch/clip-AAAAAAAAAAA/index.html": page({ canonicals: [WATCH] }),
      // Bare-id stub: noindex + refresh to the canonical page is by design.
      "watch/AAAAAAAAAAA/index.html": page({ canonicals: [WATCH], robots: "noindex,follow", refresh: true }),
    });
    expect(violations).toEqual([]);
    expect(stats).toEqual({ sitemapUrls: 3, watchPages: 2, categoryPages: 1 });
  });

  it("fails when a sitemap URL is marked noindex", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([WATCH]),
      "watch/clip-AAAAAAAAAAA/index.html": page({ canonicals: [WATCH], robots: "noindex,follow" }),
    });
    expect(violations.join("\n")).toMatch(/sitemap URL is marked noindex/);
  });

  it("fails when a canonical video page contains noindex even outside the sitemap", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([`${BASE}/`]),
      "index.html": page({ canonicals: [`${BASE}/`] }),
      "watch/clip-AAAAAAAAAAA/index.html": page({ canonicals: [WATCH], robots: "noindex,follow" }),
    });
    expect(violations.join("\n")).toMatch(/canonical video page contains noindex/);
  });

  it("fails when a page has multiple canonical tags", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([WATCH]),
      "watch/clip-AAAAAAAAAAA/index.html": page({ canonicals: [WATCH, WATCH] }),
    });
    expect(violations.join("\n")).toMatch(/multiple canonical tags/);
  });

  it("fails when a category page canonicalizes to the homepage", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([HUB]),
      "category/amateur/index.html": page({ canonicals: [`${BASE}/`] }),
    });
    expect(violations.join("\n")).toMatch(/category page canonicalizes to the homepage/);
  });

  it("fails when an indexable sitemap URL is missing its canonical", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([WATCH]),
      "watch/clip-AAAAAAAAAAA/index.html": page({}),
    });
    expect(violations.join("\n")).toMatch(/missing its canonical/);
  });

  it("fails when a sitemap URL has no generated file", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([WATCH]),
    });
    expect(violations.join("\n")).toMatch(/no generated file/);
  });

  it("fails when a video-sitemap duration leaves Google's 1..28800 range", async () => {
    const { violations } = await audit({
      "sitemap.xml": sitemap([WATCH]),
      "watch/clip-AAAAAAAAAAA/index.html": page({ canonicals: [WATCH] }),
      "video-sitemap.xml": `<urlset><url><loc>${WATCH}</loc><video:video><video:duration>41799</video:duration></video:video></url></urlset>`,
    });
    expect(violations.join("\n")).toMatch(/duration out of range \(1\.\.28800\): 41799/);
  });
});
