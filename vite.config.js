import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import catalogueHandler from "./api/catalogue.js";

// Adapts Node's req/res to the small interface the Vercel-style handler
// in api/catalogue.js expects (req.method, req.query, res.statusCode,
// res.setHeader, res.end), so the same function runs in dev, preview and Vercel.
function catalogueApiMiddleware(req, res) {
  try {
    const url = new URL(req.url, "http://localhost");
    req.query = Object.fromEntries(url.searchParams.entries());
    return catalogueHandler(req, res);
  } catch (error) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify({ error: "Local API bridge failed." }));
  }
}

function catalogueApiPlugin() {
  return {
    name: "catalogue-api",
    configureServer(server) {
      server.middlewares.use("/api/catalogue", catalogueApiMiddleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use("/api/catalogue", catalogueApiMiddleware);
    },
  };
}

export default defineConfig({
  plugins: [react(), catalogueApiPlugin()],
  server: { host: "0.0.0.0", port: 5173, allowedHosts: true },
  preview: { host: "0.0.0.0", port: 4173, allowedHosts: true },
});
