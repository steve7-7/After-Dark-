import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import catalogueHandler from "./api/catalogue.js";
import liveHandler from "./api/live.js";
import { liveConfig } from "./src/chaturbate.js";
import { previewRooms } from "./dev/live/rooms.js";

// Adapt Node's req/res to the same small interface used by the API functions.
function middleware(handler) {
  return async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      req.query = Object.fromEntries(url.searchParams.entries());
      await handler(req, res);
    } catch {
      res.statusCode = 500;
      res.setHeader("Content-Type", "application/json; charset=utf-8");
      res.end(JSON.stringify({ error: "Local API bridge failed." }));
    }
  };
}

function apiPlugin(env, mode) {
  function mount(server, demo) {
    server.middlewares.use("/api/catalogue", middleware(catalogueHandler));
    server.middlewares.use("/api/live", middleware((req, res) => {
      if (demo && !env.CHATURBATE_WM && req.method === "GET") {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.setHeader("Cache-Control", "no-store");
        return res.end(JSON.stringify({ preview: true, rooms: previewRooms }));
      }
      return liveHandler(req, res, env);
    }));
  }
  return {
    name: "afterdark-api",
    configureServer(server) { mount(server, mode !== "live"); },
    configurePreviewServer(server) {
      if (mode === "live") {
        // A sandboxed frame can have an opaque origin. Allow just the public
        // preview bundles to load there, not dev source files or API requests.
        server.middlewares.use("/assets", (req, res, next) => {
          res.setHeader("Access-Control-Allow-Origin", "*");
          next();
        });
      }
      mount(server, false);
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "CHATURBATE_");
  const config = liveConfig(env);
  // Browser mode explicitly publishes the public campaign slug and program.
  // Never serialize the env object or a server-mode campaign into JS.
  const direct = config?.mode === "browser" ? config : null;
  // Bundle the diagnostic in dev/dist, independent of the production build.
  // No dev module graph, hot reload socket or external scripts in the pane.
  const preview = mode === "live";
  return {
    ...(preview && { root: "dev", envDir: "..", publicDir: "../public" }),
    plugins: [react(), apiPlugin(env, mode)],
    define: {
      ...(preview && { "import.meta.env.VITE_DISABLE_ADS": JSON.stringify("1") }),
      "import.meta.env.LIVE_CAMS_CONFIGURED": JSON.stringify(Boolean(config)),
      "import.meta.env.LIVE_CAMS_BROWSER_WM": JSON.stringify(direct?.wm ?? ""),
      "import.meta.env.LIVE_CAMS_BROWSER_PROGRAM": JSON.stringify(direct?.program ?? ""),
    },
    server: { host: "0.0.0.0", port: 5173, allowedHosts: true },
    preview: { host: "0.0.0.0", port: 4173, allowedHosts: true },
  };
});
