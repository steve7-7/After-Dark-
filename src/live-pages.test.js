import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { execFile } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { expect, it, vi } from "vitest";
import viteConfig from "../vite.config.js";
import { LIVE_DIRECTORY, LIVE_ROOM } from "./live.js";

const run = promisify(execFile);
const root = path.resolve(__dirname, "..");

it("only publishes the selected campaign and program for explicit, valid browser builds", () => {
  const defines = () => viteConfig({ mode: "test" }).define;
  try {
    vi.stubEnv("CHATURBATE_WM", "TestPublicCode");
    vi.stubEnv("CHATURBATE_PROGRAM", "signup");
    vi.stubEnv("CHATURBATE_PRIVATE", "DoNotExpose");
    for (const mode of ["", "server", "invalid"]) {
      vi.stubEnv("CHATURBATE_MODE", mode);
      expect(JSON.stringify(defines())).not.toMatch(/TestPublicCode|signup|DoNotExpose/);
    }
    vi.stubEnv("CHATURBATE_MODE", "browser");
    const config = defines();
    expect(JSON.parse(config["import.meta.env.LIVE_CAMS_BROWSER_WM"])).toBe("TestPublicCode");
    expect(JSON.parse(config["import.meta.env.LIVE_CAMS_BROWSER_PROGRAM"])).toBe("signup");
    expect(JSON.stringify(config)).not.toContain("DoNotExpose");
    vi.stubEnv("CHATURBATE_PROGRAM", "unknown");
    expect(JSON.stringify(defines())).not.toContain("TestPublicCode");
  } finally {
    vi.unstubAllEnvs();
  }
});

it("opens the live preview at the browser check and never substitutes demos for missing configuration", async () => {
  vi.stubEnv("CHATURBATE_WM", "");
  vi.stubEnv("CHATURBATE_MODE", "browser");
  try {
    const use = vi.fn();
    const plugin = viteConfig({ mode: "live" }).plugins.find(p => p.name === "afterdark-api");
    plugin.configurePreviewServer({ middlewares: { use } });
    const [, assets] = use.mock.calls.find(([route]) => route === "/assets");
    const [, api] = use.mock.calls.find(([route]) => route === "/api/live");
    const res = { writeHead: vi.fn(), end: vi.fn(), setHeader: vi.fn() };
    const next = vi.fn();
    assets({}, res, next);
    expect(res.setHeader).toHaveBeenCalledWith("Access-Control-Allow-Origin", "*");
    expect(next).toHaveBeenCalledTimes(1);
    const shell = await readFile(path.join(root, "dev/index.html"), "utf8");
    expect(shell).toContain('history.replaceState(null, "", "/live/?check=1")');
    expect(shell).toContain('id="startup"');
    await api({ method: "GET", url: "/?via=live" }, res);
    expect(res.statusCode).toBe(503);
    expect(JSON.parse(res.end.mock.lastCall[0])).toEqual({ error: "not_configured" });
  } finally {
    vi.unstubAllEnvs();
  }
});

it.each([
  ["", "browser", false],
  ["TestCampaign", "", true],
  ["TestCampaign", "browser", true],
  ["TestCampaign", "invalid", false],
])('ships live shells without snapshotting rooms (wm: "%s", mode: "%s")', async (wm, mode, enabled) => {
  const dist = await mkdtemp(path.join(tmpdir(), "afterdark-live-"));
  try {
    const index = await readFile(path.join(root, "index.html"), "utf8");
    await writeFile(path.join(dist, "index.html"), index.replace("/src/main.jsx", "/assets/app.js"));
    await writeFile(path.join(dist, "sitemap.xml"), "<urlset></urlset>");
    await run(process.execPath, ["scripts/prerender-shell.mjs"], {
      cwd: root,
      env: { ...process.env, AFTERDARK_DIST: dist, AFTERDARK_API: "data:text/plain,offline",
        CHATURBATE_WM: wm, CHATURBATE_PROGRAM: "revshare", CHATURBATE_MODE: mode },
    });
    for (const { path: route, title } of [LIVE_DIRECTORY, LIVE_ROOM]) {
      const html = await readFile(path.join(dist, route, "index.html"), "utf8");
      expect(html).toContain(`<h1>${title}</h1>`);
      expect(html).toContain(`rel="canonical" href="https://afterdark.hyper.co.ke${route}"`);
      // Live pages are indexable like every other page.
      expect(html).toContain('name="robots" content="index,follow,max-image-preview:large"');
      expect(html).not.toContain("noindex");
      expect(html).toContain('id="root"');
      expect(html).toContain('src="/assets/app.js"');
      expect(html).not.toMatch(/TestCampaign|chaturbate\.com|<iframe|<img|mira_fm|Popular topics/);
    }
    const home = await readFile(path.join(dist, "index.html"), "utf8");
    expect(home.includes('href="/live/"')).toBe(enabled);
    // The sitemap advertises the live pages only when this build configures
    // the directory; an unconfigured build ships an "unavailable" state there.
    const sitemap = await readFile(path.join(dist, "sitemap.xml"), "utf8");
    expect(sitemap.includes("/live/")).toBe(enabled);
    expect(sitemap.includes("/live/room/")).toBe(enabled);
  } finally {
    await rm(dist, { recursive: true, force: true });
  }
});
