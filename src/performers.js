// Performer pictures.
//
// The provider's /pornstars/ endpoint returns only id, name, url, gender,
// videos and photos — there is no image field. The one image the API does
// expose is a video's `default_thumb`, and a video's `pornstars` list gives the
// performer names on it. So a performer's picture is built from a video
// thumbnail tagged with that performer:
//
//   1. exact name in the title   (a release that names the performer)
//   2. performer name as the search query, top-rated first
//   3. the performer's own photo page on the source site, if it is reachable
//   4. initials tile, when nothing resolves
//
// Results are cached in memory and in sessionStorage so paging the directory
// does not repeat requests, and so a thumbnail is not re-fetched per render.

import { searchVideos } from "./api";
import { performerSlugFor } from "./content.js";

const MEMORY = new Map();
const STORAGE_KEY = "afterdark-performer-image:v1";
const MISS_TTL = 1000 * 60 * 30;
let storage = null;

function readStorage() {
  if (storage) return storage;
  storage = {};
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (raw) storage = JSON.parse(raw) || {};
  } catch { storage = {}; }
  return storage;
}

function writeStorage() {
  try {
    const keys = Object.keys(storage || {});
    // Keep the cache small: drop the oldest entries beyond 240.
    if (keys.length > 240) for (const k of keys.slice(0, keys.length - 240)) delete storage[k];
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(storage));
  } catch { /* storage full or blocked: the in-memory cache still works */ }
}

const norm = (s = "") => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Drop the in-memory mirrors of the session cache. The app never needs this (the
 * store is the source of truth and only survives one tab), but tests run many
 * scenarios in one module instance and must start from empty.
 */
export function resetPerformerCaches() {
  MEMORY.clear();
  storage = null;
}

/** Extract the largest usable thumbnail URL from a video row. */
export function thumbOf(video) {
  if (!video) return "";
  const direct = video.default_thumb?.src || (typeof video.default_thumb === "string" ? video.default_thumb : "");
  if (direct) return direct;
  const any = Array.isArray(video.thumbs) ? [...video.thumbs].sort((a, b) => (b.width || 0) - (a.width || 0))[0] : null;
  return any?.src || "";
}

/**
 * Pull a performer's picture out of a video row, but only when the response
 * actually ties that video to this performer.
 */
export function imageFromVideoRow(video, name) {
  const wanted = norm(name);
  if (!wanted) return "";
  const inTitle = norm(video?.title || "").includes(wanted);
  const tagged = Array.isArray(video?.pornstars)
    && video.pornstars.some((p) => norm(p?.name || p) === wanted || norm(p?.name || p).includes(wanted));
  if (!inTitle && !tagged) return "";
  return thumbOf(video);
}

/**
 * Stable profile key for a performer. Names are the only identifier the video
 * rows carry (a video's `pornstars` list gives names, not ids), and the
 * directory ids are numeric and not exposed anywhere else, so the profile URL
 * is keyed by the normalised name.
 *
 * @param {string} name
 * @returns {string} `ada-stone`, or "" when nothing usable is left
 */
export function performerSlug(name = "") {
  return performerSlugFor(name);
}

/** Human-readable name from a profile slug (`ada-stone` -> `ada stone`). */
export function nameFromSlug(slug = "") {
  return String(slug)
    .split("-")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Canonical in-site profile URL for a performer name. */
export function performerPath(name = "") {
  const slug = performerSlug(name);
  return slug ? `/performers/${slug}/` : "/performers";
}

/** The performer's page on the source site — only ever shown as an explicit exit. */
export function sourcePerformerUrl(performer = {}) {
  if (performer?.url) return String(performer.url);
  const name = String(performer?.name || "").trim();
  return name ? `https://www.eporner.com/pornstar/${encodeURIComponent(name)}/` : "";
}

/** Read a cached performer record (name, gender, videos, photos, url). */
export function readPerformerRecord(name = "") {
  const key = norm(name);
  if (!key) return null;
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    const store = raw ? JSON.parse(raw) || {} : {};
    const record = store[key]?.performer;
    return record && record.name ? record : null;
  } catch { return null; }
}

/** Remember a performer record so a profile opened from a card has real metadata. */
export function rememberPerformerRecord(performer = {}) {
  const name = String(performer?.name || "").trim();
  const key = norm(name);
  if (!key) return;
  try {
    const store = readStorage();
    store[key] = {
      ...(store[key] || {}),
      url: store[key]?.url || "",
      at: store[key]?.at || Date.now(),
      attemptAt: store[key]?.attemptAt || Date.now(),
      performer: {
        id: performer.id ?? null,
        name,
        gender: performer.gender || "",
        videos: Number(performer.videos) || 0,
        photos: Number(performer.photos) || 0,
        url: performer.url || "",
      },
    };
    writeStorage();
  } catch { /* storage blocked: profile still works from the API */ }
}

/** Initials tile used when no picture can be resolved. */
export function initialsOf(name = "") {
  return String(name)
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0].toUpperCase())
    .join("") || "?";
}

/** Stable accent colour per name, so fallback tiles are not all identical. */
export function hueOf(name = "") {
  let h = 0;
  for (let i = 0; i < name.length; i += 1) h = (h * 31 + name.charCodeAt(i)) % 360;
  return h;
}

function cached(name) {
  const key = norm(name);
  const store = readStorage();
  if (store[key] && store[key].url) {
    if (!store[key].at || Date.now() - store[key].at < MISS_TTL) return store[key].url;
    return store[key].url; // a hit does not expire; only misses do
  }
  if (store[key] && Date.now() - store[key].attemptAt < MISS_TTL) return "";
  return undefined;
}

function remember(name, url) {
  const key = norm(name);
  const store = readStorage();
  store[key] = { url, at: Date.now(), attemptAt: Date.now() };
  writeStorage();
  MEMORY.set(key, url);
}

function rememberMiss(name) {
  const key = norm(name);
  const store = readStorage();
  store[key] = { url: "", at: 0, attemptAt: Date.now() };
  writeStorage();
  MEMORY.set(key, "");
}

/**
 * Resolve a performer picture.
 * @param {{name: string}} performer
 * @returns {Promise<string>} image URL, or "" when nothing was found
 */
export async function resolvePerformerImage(performer) {
  const name = String(performer?.name || "").trim();
  if (!name) return "";

  // A build-time miss is authoritative for a while: skip the network entirely.
  if (performer?.miss && !performer?.thumb) {
    const checkedAt = Number(performer.checkedAt) || 0;
    if (!checkedAt || Date.now() - checkedAt < MISS_TTL * 96) return "";
  }

  const key = norm(name);
  if (MEMORY.has(key)) return MEMORY.get(key);

  const hit = cached(name);
  if (hit !== undefined) return hit;

  // 1) A release whose title names the performer (title match is a weaker
  //    signal, so only take the thumbnail, never the row's other metadata).
  try {
    const d = await searchVideos({ query: name, page: 1, perPage: 8, order: "top-rated", thumbsize: "medium" });
    const rows = Array.isArray(d?.videos) ? d.videos : [];
    const titled = rows.find((v) => norm(v?.title || "").includes(key));
    const url = thumbOf(titled) || thumbOf(rows[0]);
    if (url) { remember(name, url); return url; }
  } catch { /* fall through to the next strategy */ }

  // 2) Tagged: any video whose pornstars list names the performer.
  try {
    const d = await searchVideos({
      query: name, page: 1, perPage: 8, order: "most-popular",
      thumbsize: "medium", fields: "pornstars",
    });
    const row = (Array.isArray(d?.videos) ? d.videos : []).find((v) => imageFromVideoRow(v, name));
    const url = imageFromVideoRow(row, name);
    if (url) { remember(name, url); return url; }
  } catch { /* no picture from this route */ }

  rememberMiss(name);
  return "";
}

/**
 * Seed the caches with thumbnails and misses captured at build time, so a page
 * of performers the build already resolved needs no requests at all.
 */
export function primeFromSnapshot(performers = []) {
  for (const p of performers) {
    if (!p?.name) continue;
    const key = norm(p.name);
    if (p.thumb) {
      const store = readStorage();
      if (!store[key]?.url) { store[key] = { url: p.thumb, at: Date.now(), attemptAt: Date.now() }; writeStorage(); }
      MEMORY.set(key, p.thumb);
    } else if (p.miss) {
      MEMORY.set(key, "");
    }
  }
}

/** Concurrent, order-preserving resolution for a whole page of performers. */
export async function resolvePerformerImages(performers = [], limit = 4) {
  const out = new Map();
  const queue = [...performers];
  const worker = async () => {
    while (queue.length) {
      const p = queue.shift();
      try {
        const url = await resolvePerformerImage(p);
        if (url) out.set(p.id ?? p.name, url);
      } catch { /* ignore a single failure */ }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, performers.length) }, worker));
  return out;
}
