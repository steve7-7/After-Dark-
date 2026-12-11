import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import catalogueHandler from "./api/catalogue.js";
import liveHandler, { liveConfigured } from "./api/live.js";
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

function apiPlugin(env) {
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
    configureServer(server) { mount(server, true); },
    configurePreviewServer(server) { mount(server, false); },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "CHATURBATE_");
  return {
    plugins: [react(), apiPlugin(env)],
    // Only this boolean is compiled into the app, never the server settings.
    define: { "import.meta.env.LIVE_CAMS_CONFIGURED": JSON.stringify(liveConfigured(env)) },
    server: { host: "0.0.0.0", port: 5173, allowedHosts: true },
    preview: { host: "0.0.0.0", port: 4173, allowedHosts: true },
  };
});
