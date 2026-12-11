import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { LIVE_DIRECTORY, LIVE_ROOM } from "./live.js";

const run = promisify(execFile);
const root = path.resolve(__dirname, "..");

it.each(["", "TestCampaign"])('ships directly loadable live shells without snapshotting rooms (wm: "%s")', async wm => {
  const dist = await mkdtemp(path.join(tmpdir(), "afterdark-live-"));
  try {
    const index = await readFile(path.join(root, "index.html"), "utf8");
    await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
    await writeFile(path.join(dist, "sitemap.xml"), "<urlset></urlset>");
    await run(process.execPath, ["scripts/prerender-shell.mjs"], {
      cwd: root,
      env: { ...process.env, AFTERDARK_DIST: dist, AFTERDARK_API: "data:text/plain,offline",
        CHATURBATE_WM: wm, CHATURBATE_PROGRAM: "revshare" },
    });
    for (const { path: route, title } of [LIVE_DIRECTORY, LIVE_ROOM]) {
      const html = await readFile(path.join(dist, route, "index.html"), "utf8");
      expect(html).toContain(`<h1>${title}</h1>`);
      expect(html).toContain(`rel="canonical" href="https://afterdark.hyper.co.ke${route}"`);
      expect(html).toContain('name="robots" content="noindex,follow"');
      expect(html).toContain('id="root"');
      expect(html).toContain('src="/assets/app.js"');
      expect(html).not.toMatch(/TestCampaign|chaturbate\.com|<iframe|<img|mira_fm|Popular topics/);
    }
    const home = await readFile(path.join(dist, "index.html"), "utf8");
    expect(home.includes('href="/live/"')).toBe(Boolean(wm));
    expect(await readFile(path.join(dist, "sitemap.xml"), "utf8")).not.toContain("/live/");
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});
