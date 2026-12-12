import { BlockList, isIP } from "node:net";
import { liveConfig, readRoomFeed, requestRoomFeed } from "../src/chaturbate.js";

// A local reverse proxy's address cannot establish the viewer's region.
const internal = new BlockList();
for (const [address, prefix] of [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
  ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.168.0.0", 16],
  ["::", 127], ["fc00::", 7], ["fe80::", 10],
]) internal.addSubnet(address, prefix, isIP(address) === 6 ? "ipv6" : "ipv4");

// Only trust the platform's overwritten forwarding header on that platform.
function viewerIp(req, env) {
  const raw = env.VERCEL === "1" ? req.headers?.["x-vercel-forwarded-for"] : req.socket?.remoteAddress;
  const ip = typeof raw === "string" ? raw.replace(/^::ffff:/i, "") : "";
  const family = isIP(ip);
  return family && !internal.check(ip, family === 6 ? "ipv6" : "ipv4") ? ip : "";
}

export default async function handler(req, res, env = process.env) {
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "private, no-store");
  res.setHeader("X-Robots-Tag", "noindex");
  res.setHeader("X-Content-Type-Options", "nosniff");
  function send(status, body) {
    res.statusCode = status;
    res.end(JSON.stringify(body));
  }
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return send(405, { error: "Method not allowed." });
  }
  const config = liveConfig(env);
  if (config?.mode !== "server") return send(503, { error: "not_configured" });
  // Do not forward an IP for a plain link, prefetch or cross-site image.
  // This signals an explicit app request, not independently verified age.
  if (req.headers?.["x-afterdark-adult"] !== "yes") return send(403, { error: "Confirmation required." });
  const ip = viewerIp(req, env);
  if (!ip) return send(503, { error: "Viewer location unavailable." });

  // Never use request_ip in the bridge: it would locate the server, not the viewer.
  try {
    const response = await requestRoomFeed(config.wm, ip, AbortSignal.timeout(9000));
    if (response.status === 429) return send(429, { error: "Try again later." });
    if (!response.ok) throw new Error();
    return send(200, readRoomFeed(await response.json(), config, req.query?.via));
  } catch (error) {
    // Do not reflect the upstream URL, IP, account parameters or error body.
    return send(error.name === "TimeoutError" ? 504 : 502, { error: "Rooms unavailable." });
  }
}
