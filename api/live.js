import { BlockList, isIP } from "node:net";
import { placement, ROOM_NAME } from "../src/live.js";
import { isExcludedTopic } from "../src/moderation.js";

const FEED = "https://chaturbate.com/api/public/affiliates/onlinerooms/";
const LIMIT = 200;
const DEFAULT_PROGRAM = "revshare";
const code = /^[a-z0-9_-]{3,64}$/i;

export function liveConfigured(env) {
  return Boolean(env.CHATURBATE_WM && code.test(env.CHATURBATE_WM)) &&
    ["revshare", "signup"].includes(env.CHATURBATE_PROGRAM || DEFAULT_PROGRAM);
}

// Retain only provider-issued links to this specific room and campaign. Never
// guess a tour, fall back to a different program, or pass through a redirect.
function affiliateLink(raw, username, wm, track) {
  if (typeof raw !== "string") return "";
  try {
    const url = new URL(raw.replace(/&amp;/gi, "&"));
    const params = url.searchParams;
    const tour = params.get("tour");
    if (!["https://chaturbate.com", "https://www.chaturbate.com"].includes(url.origin) ||
        url.username || url.password || !/^\/(?:affiliates\/)?in\/?$/.test(url.pathname) ||
        ["tour", "campaign", "room"].some(name => params.getAll(name).length !== 1) ||
        !tour || !code.test(tour) || params.get("campaign") !== wm ||
        params.get("room")?.toLowerCase() !== username) return "";
    const query = new URLSearchParams({ tour, campaign: wm, track: `afterdark_${track}`, room: username });
    // Preserve the provider's player theme without copying arbitrary URL options.
    const color = params.get("bgcolor");
    if (track === "player" && ["white", "black"].includes(color)) query.set("bgcolor", color);
    return `${url.origin}${url.pathname}?${query}`;
  } catch {
    return "";
  }
}

// A thumbnail loads automatically. Only allow the room's own image on a
// provider CDN, never an /in/ link (which must require a deliberate click).
function thumbnail(value, username) {
  if (typeof value !== "string") return "";
  try {
    const url = new URL(value);
    if (["https://thumb.live.mmcdn.com", "https://roomimg.stream.highwebmedia.com"].includes(url.origin) &&
        !url.username && !url.password && url.pathname.toLowerCase() === `/ri/${username}.jpg`) return url.href;
  } catch { /* A missing or invalid image gets the local fallback. */ }
  return "";
}

// spoken_languages is a free-text string, e.g. "English / Spanish". Display
// short language labels only, not URLs, social handles or markup.
function languageLabels(value) {
  if (typeof value !== "string" || value.length > 80) return "";
  const labels = value.split(/[,/]/).map(label => label.trim());
  return labels.every(label => /^[\p{L}][\p{L}\p{M} '’-]*$/u.test(label)) ? labels.join(", ") : "";
}

const count = (n) => Number.isSafeInteger(Number(n)) && Number(n) >= 0 ? Number(n) : 0;

function publicRooms(rows, wm, program, via) {
  // The unsuffixed link and iframe are pay-per-registration, NOT generic
  // fallbacks for a missing revenue-share field. Select both as a pair.
  const suffix = program === "signup" ? "" : "_revshare";
  const rooms = new Map();
  for (const row of rows.slice(0, LIMIT)) {
    if (typeof row?.username !== "string" || !ROOM_NAME.test(row.username) ||
        row.current_show !== "public" || row.recorded || row.is_online === false ||
        row.is_age_verified === false || row.is_password_protected) continue;
    const age = Number(row.age);
    const username = row.username.toLowerCase();
    if (!Number.isInteger(age) || age < 18 || age > 120 || rooms.has(username)) continue;
    const subject = row.room_subject ?? "";
    if (typeof subject !== "string" || [...subject].length > 200) continue;
    const tags = Array.isArray(row.tags) ? row.tags.filter(t => typeof t === "string") : [];
    const languages = languageLabels(row.spoken_languages);
    if (isExcludedTopic([username, row.display_name, subject, languages, ...tags].join(" "))) continue;

    const url = affiliateLink(row[`chat_room_url${suffix}`], username, wm, via);
    if (!url) continue;
    // A valid room can have just "</iframe>" for the selected program. Keep
    // its referral, but never substitute the other program's iframe or use
    // raw HTML. Only accept a quoted src validated like the click-through.
    const embed = row[`iframe_embed${suffix}`];
    const src = typeof embed === "string" && embed.match(/^\s*<iframe\b[^>]*?\ssrc\s*=\s*(["'])([^"']+)\1/i)?.[2];
    rooms.set(username, {
      username,
      group: ["f", "m", "c", "t"].includes(row.gender) ? row.gender : "",
      tags: [...new Set(tags.filter(t => /^[a-z0-9_-]{1,50}$/i.test(t)))].slice(0, 5),
      languages,
      isNew: row.is_new === true,
      viewers: count(row.num_users),
      followers: count(row.num_followers),
      seconds: count(row.seconds_online),
      hd: row.is_hd === true,
      image: thumbnail(row.image_url_360x270, username) || thumbnail(row.image_url, username),
      url,
      player: affiliateLink(src, username, wm, "player"),
    });
  }
  return [...rooms.values()];
}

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
  if (!liveConfigured(env)) return send(503, { error: "not_configured" });
  // Do not forward an IP for a plain link, prefetch or cross-site image.
  // This signals an explicit app request, not independently verified age.
  if (req.headers?.["x-afterdark-adult"] !== "yes") return send(403, { error: "Confirmation required." });
  const ip = viewerIp(req, env);
  if (!ip) return send(503, { error: "Viewer location unavailable." });

  // request_ip is only for a direct client; here it would locate the server.
  const wm = env.CHATURBATE_WM;
  const program = env.CHATURBATE_PROGRAM || DEFAULT_PROGRAM;
  const query = new URLSearchParams({ wm, client_ip: ip, format: "json", limit: String(LIMIT) });
  try {
    const response = await fetch(`${FEED}?${query}`, {
      headers: { Accept: "application/json" }, redirect: "error", cache: "no-store",
      signal: AbortSignal.timeout(9000),
    });
    if (response.status === 429) return send(429, { error: "Try again later." });
    if (!response.ok) throw new Error();
    const data = await response.json();
    if (!Array.isArray(data?.results)) throw new Error();
    // The provider count can include private/group/away rooms. Only count eligible results in the UI.
    return send(200, { program, rooms: publicRooms(data.results, wm, program, placement(req.query?.via)) });
  } catch (error) {
    // Do not reflect the upstream URL, IP, account parameters or error body.
    return send(error.name === "TimeoutError" ? 504 : 502, { error: "Rooms unavailable." });
  }
}
