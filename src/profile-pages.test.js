import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { createServer } from "node:http";

// The performer profile is the one page where "see videos and photos without
// leaving the site" has to hold with JavaScript off too. This exercises the real
// prerenderer against a temporary dist/ and a fixture stored archive (there is
// no snapshot bundle anymore), so the static document is proven rather than
// assumed.

const run = promisify(execFile);
const ROOT = path.resolve(__dirname, "..");

const listing = (n, extra = {}) => ({
  id: `profilevid${n}`,
  title: `Ada Stone scene ${n}`,
  views: 5000 - n * 10,
  rate: "4.5",
  length_min: "12:30",
  added: "2026-11-20 10:00:00",
  // Stored archive rows carry the raw thumbnail URL as `thumb`; the
  // prerenderer turns it into the card shape.
  thumb: `https://cdn.example.com/profile/${n}.jpg`,
  ...extra,
});

const profile = {
  id: 7,
  name: "Ada Stone",
  slug: "ada-stone",
  gender: "female",
  videos: 128,
  photos: 14,
  url: "https://www.eporner.com/pornstar/Ada-Stone/",
  topics: [{ name: "BBW", count: 3 }, { name: "Amateur", count: 1 }],
  listings: [listing(1), listing(2), listing(3)],
  generatedAt: Date.now(),
};

/** Fixture stored archive: directory, profiles and month listings by route. */
function archiveHandler({ directory = [], profiles = {}, months = null, monthRows = {} } = {}) {
  return (req, res) => {
    res.setHeader("Content-Type", "application/json");
    const json = (body) => res.end(JSON.stringify(body));
    if (req.url === "/index.json" && months) return json({ months });
    if (monthRows[req.url]) return json(monthRows[req.url]);
    if (req.url === "/performers/directory.json" && directory.length) {
      return json({ version: 1, performers: directory });
    }
    const match = req.url?.match(/^\/performers\/profiles\/([a-z0-9-]+)\.json$/);
    if (match && profiles[match[1]]) return json(profiles[match[1]]);
    res.statusCode = 404;
    return res.end("{}");
  };
}

async function startArchive(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

let dist;

beforeEach(async () => {
  dist = await mkdtemp(path.join(tmpdir(), "afterdark-profile-"));
  // The prerenderer reads the built shell, so stand one in.
  await writeFile(path.join(dist, "index.html"), `<!doctype html><html><head><title>AfterDark</title></head><body><div id="root"></div><script type="module" src="/src/main.jsx"></script></body></html>`);
  await mkdir(path.join(dist, "category"), { recursive: true });
  await writeFile(path.join(dist, "sitemap.xml"), `<?xml version="1.0"?><urlset></urlset>`);
});

afterEach(async () => {
  await rm(dist, { recursive: true, force: true });
});

function runPrerender(base) {
  return run("node", ["scripts/prerender-shell.mjs"], {
    cwd: ROOT,
    env: {
      ...process.env,
      AFTERDARK_DIST: dist,
      AFTERDARK_ARCHIVE_LISTINGS: "1",
      AFTERDARK_ARCHIVE_URL: base,
    },
  });
}

describe("prerendered performer profile", () => {
  it("writes a real /performers/<slug>/ page with the videos, pictures and copy", async () => {
    const { server, base } = await startArchive(archiveHandler({
      directory: [{ id: 7, name: "Ada Stone", thumb: "https://cdn.example.com/profile/1.jpg", miss: false, checkedAt: Date.now() }],
      profiles: { "ada-stone": profile },
    }));
    try {
      await runPrerender(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    const html = await readFile(path.join(dist, "performers", "ada-stone", "index.html"), "utf8");

    // Identity and counts, written into the document rather than only in JS.
    expect(html).toContain("<h1>Ada Stone</h1>");
    expect(html).toContain("128 listings");
    expect(html).toContain("14 photo sets");

    // Every listing opens on this site, not at the source.
    expect(html).toContain('href="/watch/ada-stone-scene-1-profilevid1/"');
    expect(html).toContain('href="/watch/ada-stone-scene-2-profilevid2/"');
    expect(html).toContain("Ada Stone scene 3");

    // Pictures come from the provider's own URLs, shown, not rehosted.
    expect(html).toContain("https://cdn.example.com/profile/1.jpg");

    // The embedded profile data is what the SPA profile hydrates from.
    expect(html).toContain('id="prerender-profile-data"');
    expect(html).toContain('"slug":"ada-stone"');

    // The directory card points at the profile; the exit is the source page.
    const directory = await readFile(path.join(dist, "performers", "index.html"), "utf8");
    expect(directory).toContain('href="/performers/ada-stone/"');
    // ...and the SPA directory seeds from the embedded stored directory.
    expect(directory).toContain('id="prerender-performers-data"');
    expect(directory).toContain('"name":"Ada Stone"');

    // Machine-readable copy of the same facts (JSON.stringify output is compact).
    expect(html).toContain('"@type":"ProfilePage"');
    expect(html).toContain('"@type":"ItemList"');
    expect(html).toContain('"@type":"Person","name":"Ada Stone"');
  });

  it("gives homepage listing images descriptive alt text in the prerendered document", async () => {
    const { server, base } = await startArchive(archiveHandler({
      months: { "2026-01": { listings: 2 } },
      monthRows: {
        "/month-listings/2026-01.json": { version: 1, month: "2026-01", listings: [listing(1), listing(2)] },
      },
    }));
    try {
      await runPrerender(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    const home = await readFile(path.join(dist, "index.html"), "utf8");
    expect(home).toContain('alt="Ada Stone scene 1"');
    expect(home).toContain('alt="Ada Stone scene 2"');
    expect(home).not.toContain('alt=""');
  });

  it("builds the homepage and its JSON-LD from the stored archive", async () => {
    const rows = Array.from({ length: 30 }, (_, i) => {
      const n = i + 1;
      return {
        id: `arch${String(n).padStart(7, "0")}`,
        title: `Archive Scene ${n}`,
        keywords: "amateur archive",
        categories: [{ name: "Amateur", slug: "amateur" }],
        added: "2026-01-15 10:00:00",
        length_min: "10:00", length_sec: 600,
        views: 10000 - n * 10, rate: "4.5",
        thumb: `https://cdn.example.com/archive/${n}.jpg`,
        url: `https://provider.example/video-arch${String(n).padStart(7, "0")}`,
        pornstars: [{ id: 7, name: "Ada Stone", url: "https://provider.example/pornstar/Ada-Stone/" }],
      };
    });
    const { server, base } = await startArchive(archiveHandler({
      months: { "2026-01": { listings: rows.length } },
      monthRows: { "/month-listings/2026-01.json": { version: 1, month: "2026-01", listings: rows } },
    }));
    try {
      await runPrerender(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    const home = await readFile(path.join(dist, "index.html"), "utf8");
    // Visible grid + JSON-LD both list the top 24 by views across the
    // whole stored archive (fixture), with performer-aware alt text.
    expect(home).toContain('alt="Archive Scene 1 — featuring Ada Stone"');
    expect(home).toContain('"@id":"https://afterdark.hyper.co.ke/#popular-listings"');
    expect(home).toContain('"numberOfItems":24');
    expect(home).toContain('"title":"Archive Scene 1"');
    expect(home).toContain('href="/category/amateur/"');
    expect(home).not.toContain("Archive Scene 25");
    expect(home).not.toContain('alt=""');
  });

  it("writes pages and sitemap entries for every stored archive profile", async () => {
    const storedProfile = {
      id: 9, name: "Stored Star", slug: "stored-star", gender: "female",
      videos: 42, photos: 3, url: "https://www.eporner.com/pornstar/Stored-Star/",
      topics: [{ name: "Mature", count: 1 }],
      listings: [{
        id: "storedvid01", title: "Stored Star Archive Scene", views: 777, rate: "4.5",
        length_min: "09:15", length_sec: 555, added: "2026-01-10T10:00:00",
        thumb: "https://cdn.example.com/stored/1.jpg",
        url: "https://provider.example/storedvid01", embed: "https://provider.example/embed/storedvid01",
        categories: [{ name: "Mature", slug: "mature" }],
      }],
      generatedAt: Date.now(),
    };
    const { server, base } = await startArchive(archiveHandler({
      directory: [
        { id: 7, name: "Ada Stone", thumb: "https://cdn.example.com/profile/1.jpg", miss: false, checkedAt: Date.now() },
        { id: 9, name: "Stored Star", thumb: "", miss: true, checkedAt: 0 },
      ],
      profiles: { "ada-stone": profile, "stored-star": storedProfile },
    }));
    try {
      await runPrerender(base);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
    const html = await readFile(path.join(dist, "performers", "stored-star", "index.html"), "utf8");
    expect(html).toContain("<h1>Stored Star</h1>");
    expect(html).toContain('href="/watch/stored-star-archive-scene-storedvid01/"');
    expect(html).toContain("https://cdn.example.com/stored/1.jpg");
    const ada = await readFile(path.join(dist, "performers", "ada-stone", "index.html"), "utf8");
    expect(ada).toContain("<h1>Ada Stone</h1>");
    const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
    expect(sitemap).toContain("<loc>https://afterdark.hyper.co.ke/performers/stored-star/</loc>");
    expect(sitemap).toContain("<loc>https://afterdark.hyper.co.ke/performers/ada-stone/</loc>");
    expect(sitemap).toContain("<loc>https://afterdark.hyper.co.ke/performers/</loc>");
  });
});
