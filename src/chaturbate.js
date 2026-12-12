// Chaturbate Users Online v2: keep the same safety and attribution checks in
// a static browser build and in the optional server handler. No Node imports.
import { placement, ROOM_NAME } from "./live.js";
import { isExcludedTopic } from "./moderation.js";

const FEED = "https://chaturbate.com/api/public/affiliates/onlinerooms/";
const LIMIT = 200;
const code = /^[a-z0-9_-]{3,64}$/i;

// Existing deployments default to server mode: never publish a previously
// server-only setting just because someone rebuilds the site.
export function liveConfig(env) {
  const mode = env.CHATURBATE_MODE || "server";
  const wm = env.CHATURBATE_WM;
  const program = env.CHATURBATE_PROGRAM || "revshare";
  if (!["browser", "server"].includes(mode) || typeof wm !== "string" || !code.test(wm) ||
      !["revshare", "signup"].includes(program)) return null;
  return { mode, wm, program };
}

// Keep the preview's manual one-result comparison identical to its fetch.
export function roomFeedUrl(wm, clientIp, limit = LIMIT) {
  const query = new URLSearchParams({ wm, client_ip: clientIp, format: "json", limit: String(limit) });
  return `${FEED}?${query}`;
}

// Do not send cookies, referrers, search terms or the bridge's custom header
// to the provider. A browser must receive a CORS-readable JSON response.
export function requestRoomFeed(wm, clientIp, signal, limit) {
  return fetch(roomFeedUrl(wm, clientIp, limit), {
    headers: { Accept: "application/json" }, mode: "cors", credentials: "omit",
    redirect: "error", cache: "no-store", referrerPolicy: "no-referrer", signal,
  });
}

export function readRoomFeed(data, { wm, program }, via) {
  if (!Array.isArray(data?.results)) throw new Error("Invalid room feed.");
  // The provider's count includes matches we won't display (e.g. private rooms).
  return { program, rooms: publicRooms(data.results, wm, program, placement(via)) };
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
