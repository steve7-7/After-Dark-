// Archive sweeper: stores catalogue videos as JSON files, nothing else.
//
//   npm run archive:sweep -- --dir ../videos-data/data/videos
//
// This is the storage half of the method analysed in
// docs/highlights-storage-analysis.md: a scheduled GitHub Action
// (.github/workflows/archive-sweep.yml) runs this script and commits the
// folder to the `videos-data` branch; the folder is the record.
// Stored per listing: id, title, categories, performer tags, quality
// flags, source page and embed URLs — plus the listing's thumbnail image
// itself, mirrored under thumbs/ so the site serves it from its own
// domain instead of the provider CDN. No video file
// is downloaded or hosted. This script's only job is to accumulate the
// archive; the site's design and behaviour are unchanged. (The build does
// read the archive back — listings, directory and profiles — in
// generate-seo.mjs and prerender-shell.mjs.)
//
// Layout under --dir (one JSON file per line for day files, so git diffs
// stay readable; index.json is written last on every flush):
//
//   index.json                  totals, next seq, per-category cube, months,
//                               provider category totals
//   months/YYYY-MM.json         per-day counts for that month
//   month-listings/YYYY-MM.json every stored row of that month, in seq
//                               order (regenerated on flush; the build
//                               reads these to publish an indexed watch
//                               page per stored listing)
//   listings/YYYY/MM/DD.json    one UTC day's listings (provider `added`)
//   listings/undated.json       listings with no usable `added` date
//   thumbs/<id[0..1]>/<id>.<ext>  the listing's thumbnail image bytes,
//                               mirrored from the provider CDN (the row's
//                               `thumbFile` names its copy; the build
//                               stages these into dist/thumbs/)
//   lookup/<shard>.json         listing id -> the day file that holds it
//   state/cells.json            sweep cursor: query/order/page -> last swept
//   performers/directory.json   latest performer directory (top 300:
//                               5 pages of 60) — the payload the static
//                               /performers/ page and the SPA directory
//                               seed are built from
//   performers/profiles/<slug>.json
//                               performer profiles for the whole stored
//                               directory (matched listings + topics); the
//                               build publishes a page per stored profile
//
// Rules (mirroring the reference implementation):
//   - one row per listing id; re-seeing a listing refreshes it in place
//   - `seq` and `discovered_at` never change; a row never moves day files
//   - thumb/url/embed are never overwritten with empty values
//   - hosted-playback fields (mediaFile/mediaKind/mediaBytes/mediaStatus)
//     are ingest-owned: a provider refresh never touches them, and only
//     store.attachMedia sets them (status "hosted" gates build playback)
//   - performer tags and quality refresh only when the provider supplies
//     them (a non-empty tag list / a quality object), never blanked by
//     a response that omitted those fields
//   - nothing is ever deleted from the day files
//   - requests are sequential (the provider asks for one at a time) and
//     every pass is bounded; cells swept recently are skipped so a run's
//     budget rotates through the plan instead of re-reading its head
//   - topic moderation is applied before storing: excluded categories are
//     dropped, and a listing whose categories are all excluded is skipped
//   - a run in which the provider answered nothing writes nothing and
//     exits 1, so the failure is visible instead of silent
//
// Options
//   --dir <path>          the folder to read and write (required)
//   --passes <n>          passes to run at most (default 4, at most 60)
//   --cells-per-pass <n>  provider cells per pass (default 24, at most 200)
//   --pause <ms>          wait between passes (default 4000)
//   --performer-thumbs <n>  directory thumbnails to resolve per pass
//                           (default 48, at most 300; like media warming,
//                           only entries never checked or stale are due)
//   --listing-thumbs <n>    listing thumbnails to mirror into thumbs/ per
//                           pass (default 120, at most 300; newest stored
//                           listings first, so new videos are hosted
//                           immediately and the backfill walks backwards)
//   --profiles <n>          performer profiles planned per pass, from the
//                           stored directory (default 300, the whole
//                           directory; due cells rotate through it)
//   --force               ignore cell intervals (manual/backfill runs)
//   --dry-run             ask the provider and report, but write nothing
//   --report <file>       also write the run report as Markdown
//
// The provider base URL follows the rest of the build:
// AFTERDARK_API overrides https://www.eporner.com/api/v2 (tests use it).

import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FALLBACK_CATEGORIES, filterSafeTopics } from "../src/content.js";
import { PINNED_WATCH_LISTINGS } from "../src/watch-index.js";
import { thumbFilePath } from "./lib/thumb.mjs";
import { mediaFilePath, mediaKindForFile } from "./lib/media.mjs";

const DEFAULT_API = "https://www.eporner.com/api/v2";
export const PAGE_SIZE = 60;
const REQUEST_TIMEOUT_MS = 15000;

// A cell first swept less than this long ago is not due again. Latest pages
// turn over fast (new listings); category pages only need a daily refresh.
export const LATEST_INTERVAL_MS = 50 * 60_000;
export const CELL_INTERVAL_MS = 24 * 60 * 60_000;
export const PINNED_INTERVAL_MS = 30 * 24 * 60 * 60_000;
// Performer thumbnail checks: the directory reader honours a miss for 3 days
// (PERFORMER_MISS_TTL in src/content.js) before asking again; a resolved
// thumbnail is only re-checked monthly.
export const PERFORMER_MISS_TTL_MS = 3 * 24 * 60 * 60_000;
export const PERFORMER_THUMB_TTL_MS = 30 * 24 * 60 * 60_000;
// The stored directory is the top of the provider index: 5 pages of 60.
export const PERFORMER_DIRECTORY_SIZE = 60;
export const PERFORMER_DIRECTORY_PAGES = 5;
// Sweep-cursor entries older than this are forgotten on flush.
const KEEP_CELLS_MS = 40 * 24 * 60 * 60_000;

export const INDEX_PATH = "index.json";
export const CELLS_PATH = "state/cells.json";
export const DIRECTORY_PATH = "performers/directory.json";
export const UNDATED = "undated";

const ID_RE = /^[A-Za-z0-9]{11}$/;
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

/* ── Paths and keys (pure) ─────────────────────────────────────────────── */

export const dayOf = (added) => {
  const day = String(added || "").slice(0, 10);
  return DAY_RE.test(day) ? day : UNDATED;
};
export const monthOf = (day) => (day === UNDATED ? UNDATED : day.slice(0, 7));
export const dayPath = (day) =>
  day === UNDATED ? `listings/${UNDATED}.json` : `listings/${day.slice(0, 4)}/${day.slice(5, 7)}/${day.slice(8, 10)}.json`;
export const monthPath = (month) => `months/${month}.json`;
export const monthListingsPath = (month) => `month-listings/${month}.json`;

/** FNV-1a, 32 bit. Only spreads ids over lookup files; strength is irrelevant. */
function hash(value) {
  let h = 0x811c9dc5;
  for (let i = 0; i < value.length; i += 1) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}
export const lookupPath = (id) => `lookup/${(hash(String(id)) & 0xff).toString(16).padStart(2, "0")}.json`;

export const cellKey = (cell) => `${cell.order}:${cell.query}:p${cell.page}`;

/** Newest first: `added` descending (undated last), then insertion order. */
export function newestFirst(a, b) {
  const addedA = a.added || null;
  const addedB = b.added || null;
  if (addedA !== addedB) {
    if (addedA === null) return 1;
    if (addedB === null) return -1;
    return addedA < addedB ? 1 : -1;
  }
  return b.seq - a.seq;
}

export const emptyIndex = () => ({
  version: 1,
  updatedAt: null,
  nextSeq: 1,
  listings: 0,
  oldestAt: null,
  newestAt: null,
  lastSweepAt: null,
  sweptCells: 0,
  cube: {},
  providerCategories: {},
  months: {},
});

/* ── Normalising provider listings into archive rows ───────────────────── */

const slugify = (name) =>
  String(name || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

const text = (value, max) => {
  const s = String(value ?? "").trim();
  return max ? s.slice(0, max) : s;
};

const normaliseAdded = (value) => {
  const s = String(value || "").trim().slice(0, 19);
  return /^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}:\d{2})?$/.test(s) ? s.replace(" ", "T") : "";
};

function normaliseCategories(raw) {
  const rows = (Array.isArray(raw) ? raw : []).map((c) => {
    if (typeof c === "string") return { name: c, slug: slugify(c) };
    if (c && typeof c === "object") {
      const name = text(c.name);
      return { name, slug: text(c.slug) || slugify(name) };
    }
    return { name: "", slug: "" };
  }).filter((c) => c.name && c.slug);
  // Same moderation the site build applies to hubs, applied before storing:
  // excluded categories never enter the permanent archive.
  return filterSafeTopics(rows);
}

const providerCountOf = (raw) => {
  for (const key of ["videos", "count", "total_count", "total_videos"]) {
    const value = raw?.[key];
    if (value !== undefined && value !== null && value !== "") {
      const n = Number(value);
      return Number.isFinite(n) ? Math.max(0, Math.trunc(n)) : null;
    }
  }
  return null;
};

/**
 * One provider category total -> the shape stored in index.json under
 * `providerCategories[slug]`, or null when the provider published no
 * usable count. Counts may come from a count field on /categories/ or
 * from a category search's `total_count` (see runSweep).
 */
export function normalizeProviderCategoryTotal(raw, source = "categories") {
  const name = text(raw?.name, 120);
  const slug = text(raw?.slug) || slugify(name);
  const total = providerCountOf(raw);
  if (!name || !slug || total === null) return null;
  return { slug, name, total_count: total, source };
}

/**
 * Provider performer tags on a listing -> stored `pornstars` rows. The
 * search endpoint returns `{ id, name, url }`; any extra directory-style
 * fields the provider sends (gender / videos / photos) are kept when
 * present. Tags are deduped by id, falling back to the normalised name.
 */
export function normalizePornstars(raw) {
  const seen = new Set();
  const out = [];
  for (const tag of Array.isArray(raw) ? raw : []) {
    const name = text(typeof tag === "string" ? tag : tag?.name, 120);
    if (!name) continue;
    const id = tag && typeof tag === "object"
      && (typeof tag.id === "number" || (typeof tag.id === "string" && tag.id.trim()))
      ? tag.id
      : null;
    const entry = { id, name, url: text(typeof tag === "object" ? tag?.url : "", 500) };
    if (tag && typeof tag === "object") {
      if (tag.gender !== undefined) entry.gender = text(tag.gender, 40);
      if (tag.videos !== undefined) entry.videos = Number(tag.videos) || 0;
      if (tag.photos !== undefined) entry.photos = Number(tag.photos) || 0;
    }
    const key = String(id ?? "").trim()
      || name.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(entry);
    if (out.length >= 32) break;
  }
  return out;
}

/**
 * Provider quality block (`{ max, available, hd, fps, vr }`) -> the stored
 * `quality` shape, or null when the response carried no quality data.
 * `hd` keeps the provider's own flag when sent and is otherwise derived
 * from the resolutions offered.
 */
export function normalizeQuality(raw) {
  const source = typeof raw === "string" ? { max: raw } : raw;
  if (!source || typeof source !== "object") return null;
  if (!["max", "available", "hd", "fps", "vr"].some((k) => Object.hasOwn(source, k))) return null;
  const available = [...new Set(
    (Array.isArray(source.available) ? source.available : [])
      .map((v) => text(v, 16))
      .filter(Boolean),
  )].slice(0, 12);
  let max = text(source.max, 16);
  if (!max && available.length) max = available[available.length - 1];
  const pixels = (value) => {
    const match = String(value).match(/^(\d{3,4})p$/i);
    if (match) return Number(match[1]);
    return /^4k$/i.test(String(value)) ? 2160 : 0;
  };
  const maxPixels = Math.max(pixels(max), ...available.map(pixels));
  const bool = (v) => v === true || v === 1 || v === "true";
  const hd = typeof source.hd === "boolean" ? source.hd
    : source.hd !== undefined ? bool(source.hd)
    : maxPixels >= 720;
  return {
    max,
    available,
    hd,
    fps: Math.max(0, Math.trunc(Number(source.fps) || 0)),
    vr: bool(source.vr),
  };
}

/**
 * One provider listing -> the fields an archive row carries (before `seq`
 * and the discovered/seen stamps are added), or null when the listing must
 * not be stored: bad id, no title, or categories that are all excluded.
 * Accepts both the search payload shape and the pinned-listing shape.
 */
export function normalizeVideo(raw, cell) {
  const id = String(raw?.id || "").trim();
  if (!ID_RE.test(id)) return null;
  const title = text(raw.title, 160);
  if (!title) return null;
  const rawCategories = Array.isArray(raw.categories) ? raw.categories : [];
  const categories = normaliseCategories(rawCategories);
  if (rawCategories.length && !categories.length) return null;
  return {
    id,
    title,
    keywords: text(raw.keywords, 400),
    categories,
    pornstars: normalizePornstars(raw.pornstars),
    quality: normalizeQuality(raw.quality),
    length_sec: Number(raw.length_sec) || 0,
    length_min: text(raw.length_min),
    views: Number(raw.views) || 0,
    rate: text(raw.rate),
    thumb: text(raw.thumb || raw.thumbnail || raw.default_thumb?.src),
    url: text(raw.url),
    embed: text(raw.embed),
    added: normaliseAdded(raw.added),
    source: cell?.kind === "pinned" ? "pinned" : `${cell.order}:${cell.query}:p${cell.page}`,
  };
}

/**
 * Refresh a stored row from a re-seen listing. Returns what changed.
 * `thumb`/`url`/`embed` are never overwritten with empty, `added` and
 * `source` keep their first values (a row never moves day files), and
 * categories are only filled in when the row had none.
 */
export function mergeRow(row, incoming, seenAt) {
  const changed = { fields: false, categoriesFilled: false };
  const set = (key, value) => {
    if (value !== row[key]) { row[key] = value; changed.fields = true; }
  };
  const sameJson = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  if (incoming.title && !/^(untitled(?: listing)?|video)$/i.test(incoming.title)) set("title", incoming.title);
  if (incoming.keywords) set("keywords", incoming.keywords);
  if (!row.categories?.length && incoming.categories?.length) {
    row.categories = incoming.categories;
    changed.fields = true;
    changed.categoriesFilled = true;
  }
  if (incoming.pornstars?.length && !sameJson(incoming.pornstars, row.pornstars || [])) {
    row.pornstars = incoming.pornstars;
    changed.fields = true;
  }
  if (incoming.quality && !sameJson(incoming.quality, row.quality || null)) {
    row.quality = incoming.quality;
    changed.fields = true;
  }
  if (incoming.length_sec > 0) set("length_sec", incoming.length_sec);
  if (incoming.length_min) set("length_min", incoming.length_min);
  if (incoming.views > 0) set("views", incoming.views);
  if (incoming.rate) set("rate", incoming.rate);
  if (incoming.thumb) set("thumb", incoming.thumb);
  if (incoming.url) set("url", incoming.url);
  if (incoming.embed) set("embed", incoming.embed);
  set("seen_at", seenAt);
  return changed;
}

/* ── Performer rows (the stored directory the /performers page is built from) ── */

const normName = (value = "") => String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

export const performerSlug = (name = "") => slugify(name).slice(0, 80).replace(/-+$/, "");

/** One provider directory entry, or null when it cannot be keyed/named. */
export function normalizePerformer(raw) {
  if (!raw || typeof raw !== "object") return null;
  const id = raw.id;
  const name = text(raw.name);
  if (!name || id === undefined || id === null || String(id).trim() === "") return null;
  return {
    id,
    name,
    gender: text(raw.gender),
    videos: Number(raw.videos) || 0,
    photos: Number(raw.photos) || 0,
    url: text(raw.url),
  };
}

/** True when a stored directory entry's thumbnail should be (re)checked. */
export function performerThumbDue(entry, atMs = Date.now()) {
  if (!entry?.checkedAt) return true;
  const age = atMs - entry.checkedAt;
  return entry.thumb ? age >= PERFORMER_THUMB_TTL_MS : age >= PERFORMER_MISS_TTL_MS;
}

/**
 * Pick a representative listing thumbnail for a performer: a listing the
 *{
  if (!entry?.checkedAt) return true;
  const age = atMs - entry.checkedAt;
  return entry.thumb ? age >= PERFORMER_THUMB_TTL_MS : age >= PERFORMER_MISS_TTL_MS;
}

/**
 * Pick a representative listing thumbnail for a performer: a listing the
 * provider ties to them, or whose title names
 * them, else the first listing returned. "" when nothing usable came back.
 */
export function pickPerformerThumb(name, rawListings = []) {
  const wanted = normName(name);
  const rows = Array.isArray(rawListings) ? rawListings.filter((v) => v && typeof v === "object") : [];
  const thumbOf = (v) => text(v?.thumb || v?.thumbnail || v?.default_thumb?.src);
  if (!wanted || !rows.length) return "";
  const row = rows.find((v) => {
    const tagged = Array.isArray(v.pornstars)
      && v.pornstars.some((t) => normName(t?.name || t).includes(wanted));
    return tagged || normName(v.title).includes(wanted);
  }) || rows[0];
  return thumbOf(row);
}

/**
 * A stored performer profile from the directory entry plus raw search
 * listings, matched strictly: listings the provider tags
 * with the performer (exact name) or whose title names them. Returns null
 * when nothing matched, so no empty profile file is written.
 */
export function buildProfile(performer, rawListings = [], atMs = Date.now()) {
  const wanted = normName(performer?.name);
  if (!wanted || !Array.isArray(rawListings)) return null;
  const matched = rawListings.filter((v) => {
    if (!v || typeof v !== "object") return false;
    const tagged = Array.isArray(v.pornstars)
      && v.pornstars.some((t) => normName(t?.name || t) === wanted);
    return tagged || normName(v.title).includes(wanted);
  });
  const listings = matched
    .map((v) => normalizeVideo(v, { query: performer.name, order: "profile", page: 1 }))
    .filter(Boolean)
    .sort((a, b) => b.views - a.views)
    .slice(0, 12);
  if (!listings.length) return null;
  const topicCounts = new Map();
  for (const listing of listings) {
    for (const c of listing.categories) topicCounts.set(c.slug, { name: c.name, count: (topicCounts.get(c.slug)?.count || 0) + 1 });
  }
  return {
    id: performer.id ?? null,
    name: performer.name,
    slug: performerSlug(performer.name),
    gender: performer.gender || "",
    videos: Number(performer.videos) || 0,
    photos: Number(performer.photos) || 0,
    url: performer.url || `https://www.eporner.com/pornstar/${encodeURIComponent(performer.name)}/`,
    listings,
    topics: [...topicCounts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 8),
    generatedAt: atMs,
  };
}

/* ── The folder store: reads lazily, writes on flush, index last ───────── */

export function createFolderStore(dir, now = () => Date.now()) {
  const held = new Map(); // path -> parsed JSON (or null when absent)
  const dirty = new Set();
  const binaryHeld = new Map(); // thumbFile path -> image bytes awaiting flush
  let indexPromise = null;
  let cellsPromise = null;

  async function json(file) {
    if (held.has(file)) return held.get(file);
    let value = null;
    try {
      value = JSON.parse(await readFile(path.join(dir, file), "utf8"));
    } catch (err) {
      // A missing file is an empty one. Anything else must stop the run:
      // carrying on could overwrite a good file with an empty one.
      if (err.code !== "ENOENT") throw new Error(`${file}: ${(err.message || "").split("\n")[0]}`);
    }
    held.set(file, value);
    return value;
  }

  async function open(file, create) {
    const existing = await json(file);
    if (existing && typeof existing === "object") return existing;
    const created = create();
    held.set(file, created);
    return created;
  }

  const index = () => (indexPromise ??= open(INDEX_PATH, emptyIndex));
  const cellsFile = () => (cellsPromise ??= open(CELLS_PATH, () => ({ cells: {} })));

  async function dayFile(day) {
    const file = dayPath(day);
    const data = await open(file, () => ({ rows: [] }));
    if (!Array.isArray(data.rows)) data.rows = [];
    return { file, data };
  }

  async function monthFile(month) {
    const file = monthPath(month);
    const data = await open(file, () => ({ days: {} }));
    if (!data.days || typeof data.days !== "object") data.days = {};
    return { file, data };
  }

  async function bumpMonth(day, categories) {
    const { file, data } = await monthFile(monthOf(day));
    const entry = (data.days[day] ??= { n: 0, cube: {} });
    entry.n += 1;
    entry.cube ??= {};
    for (const slug of new Set(categories.map((c) => c.slug))) {
      entry.cube[slug] = (entry.cube[slug] || 0) + 1;
    }
    dirty.add(file);
  }

  /** The day files holding one month's rows, in day order. */
  async function monthDayPaths(month) {
    if (month === UNDATED) return [`listings/${UNDATED}.json`];
    const files = [];
    const folder = path.join(dir, "listings", month.slice(0, 4), month.slice(5, 7));
    const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith(".json")) {
        files.push(`listings/${month.slice(0, 4)}/${month.slice(5, 7)}/${entry.name}`);
      }
    }
    return files.sort();
  }

  /** All stored rows of one month (from its day files on disk), seq order. */
  async function readMonthRows(month) {
    const rows = [];
    for (const file of await monthDayPaths(month)) {
      const data = await json(file);
      if (Array.isArray(data?.rows)) rows.push(...data.rows);
    }
    rows.sort((a, b) => (a.seq || 0) - (b.seq || 0));
    return rows;
  }

  /**
   * Stored rows still missing a hosted thumbnail copy, newest first, so a
   * per-pass budget always covers the freshest listings and the backfill
   * of the existing archive walks backwards at a gentle pace. Each entry
   * carries the day file the row lives in (needed to mark it dirty).
   */
  /**
   * Every day file holding stored rows: those on disk for recorded months
   * plus any held in memory but not yet flushed (rows upserted earlier in
   * this same run must be visible to the candidate scans below).
   */
  async function listingFiles() {
    const idx = await index();
    const files = new Set();
    for (const month of Object.keys(idx.months || {})) {
      for (const file of await monthDayPaths(month)) files.add(file);
    }
    for (const [file, data] of held) {
      if (file.startsWith("listings/") && file.endsWith(".json") && Array.isArray(data?.rows)) {
        files.add(file);
      }
    }
    return files;
  }

  async function thumbBackfillCandidates(limit) {
    const missing = [];
    for (const file of await listingFiles()) {
      const data = held.get(file) ?? (await json(file));
      for (const row of Array.isArray(data?.rows) ? data.rows : []) {
        if (row?.id && row.thumb && !row.thumbFile) missing.push({ row, file });
      }
    }
    missing.sort((a, b) => (b.row.seq || 0) - (a.row.seq || 0));
    return missing.slice(0, Math.max(0, limit));
  }

  /**
   * Attach a downloaded thumbnail to its row: records `thumbFile` on the
   * row (marking its day file dirty) and holds the bytes for flush. The
   * bytes land under --dir/thumbs/ at flush time, at the thumbFile path
   * (see the flush loop).
   */
  function attachThumb(row, file, bytes, ext) {
    const thumbFile = thumbFilePath(row?.id, ext);
    if (!thumbFile || !bytes?.length || !row) return "";
    row.thumbFile = thumbFile;
    binaryHeld.set(thumbFile, Buffer.from(bytes));
    dirty.add(file);
    return thumbFile;
  }

  /**
   * Record a hosted media copy on a row (the ingest half of owned
   * playback). Unlike attachThumb no bytes are held here: video files
   * live in object storage/CDN, outside this git branch, and the row only
   * carries the pointer — `mediaFile` (key relative to the media base),
   * `mediaKind`, `mediaBytes` and `mediaStatus: "hosted"`, which is the
   * exact gate the build's resolver checks before serving our copy
   * instead of the provider embed. Marks the row's day file dirty.
   */
  function attachMedia(row, file, media = {}) {
    const mediaFile = mediaFilePath(row?.id, media.file || media.filename || "");
    if (!row || !mediaFile) return "";
    row.mediaFile = mediaFile;
    row.mediaKind = mediaKindForFile(mediaFile);
    row.mediaBytes = Number(media.bytes) > 0 ? Math.trunc(Number(media.bytes)) : 0;
    row.mediaStatus = "hosted";
    dirty.add(file);
    return mediaFile;
  }

  /**
   * Stored rows with no hosted media copy yet, most-viewed first (then
   * newest): the order a future ingest pilot should work through when
   * sourcing files for the listings most likely to earn video indexing.
   * Each entry carries the day file the row lives in.
   */
  async function hostedMediaCandidates(limit) {
    const missing = [];
    for (const file of await listingFiles()) {
      const data = held.get(file) ?? (await json(file));
      for (const row of Array.isArray(data?.rows) ? data.rows : []) {
        if (row?.id && row.mediaStatus !== "hosted") missing.push({ row, file });
      }
    }
    missing.sort((a, b) => (Number(b.row.views) || 0) - (Number(a.row.views) || 0)
      || (b.row.seq || 0) - (a.row.seq || 0));
    return missing.slice(0, Math.max(0, limit));
  }

  async function findRow(id) {
    const shard = await json(lookupPath(id));
    const paths = Array.isArray(shard?.[id]) ? shard[id] : [];
    for (const file of paths) {
      const data = await open(file, () => ({ rows: [] }));
      const row = (data.rows || []).find((r) => r.id === id);
      if (row) return { row, file };
    }
    return null;
  }

  const cellInterval = (cell) =>
    cell.kind === "pinned" ? PINNED_INTERVAL_MS
    : cell.order === "latest" && cell.query === "all" ? LATEST_INTERVAL_MS
    : CELL_INTERVAL_MS;

  async function cellDue(cell, atMs, force) {
    const { cells } = await cellsFile();
    const state = cells[cellKey(cell)];
    if (!force && state?.at) {
      if (atMs - Date.parse(state.at) < cellInterval(cell)) return false;
    }
    if (cell.page > 1) {
      // A second page only exists to read when the first came back full.
      const parent = cells[cellKey({ ...cell, page: 1 })];
      if (!parent || (parent.rows || 0) < PAGE_SIZE) return false;
    }
    return true;
  }

  async function markCell(cell, rows, atMs) {
    const { cells } = await cellsFile();
    cells[cellKey(cell)] = { at: new Date(atMs).toISOString(), rows };
    dirty.add(CELLS_PATH);
    const idx = await index();
    idx.sweptCells = (idx.sweptCells || 0) + 1;
  }

  async function directoryFile() {
    const data = await open(DIRECTORY_PATH, () => ({ version: 1, updatedAt: null, performers: [] }));
    if (!Array.isArray(data.performers)) data.performers = [];
    return data;
  }

  /** The currently stored directory entries (for planning profile cells). */
  async function loadDirectoryEntries() {
    return (await directoryFile()).performers;
  }

  /**
   * Replace the stored directory with the latest provider page, preserving
   * each entry's thumbnail check and first-seen stamp. Returns the stored
   * entries (the same objects the file holds, so warming can update them).
   */
  async function saveDirectory(rawEntries, atMs) {
    const incoming = [];
    const seenIds = new Set();
    for (const raw of rawEntries || []) {
      const entry = normalizePerformer(raw);
      if (!entry || seenIds.has(String(entry.id))) continue;
      seenIds.add(String(entry.id));
      incoming.push(entry);
    }
    const data = await directoryFile();
    const previous = new Map(data.performers.map((p) => [String(p.id), p]));
    const iso = new Date(atMs).toISOString();
    data.performers = incoming.map((entry) => {
      const old = previous.get(String(entry.id));
      const thumb = old?.thumb || "";
      return {
        id: entry.id,
        name: entry.name,
        gender: entry.gender,
        videos: entry.videos,
        photos: entry.photos,
        url: entry.url,
        thumb,
        miss: !thumb,
        checkedAt: Number(old?.checkedAt) || 0,
        firstSeenAt: old?.firstSeenAt || iso,
        lastSeenAt: iso,
      };
    });
    data.updatedAt = iso;
    dirty.add(DIRECTORY_PATH);
    return data.performers;
  }

  /** Record one thumbnail check against a stored directory entry. */
  async function warmPerformerThumb(entry, thumb, atMs) {
    entry.thumb = thumb || "";
    entry.miss = !entry.thumb;
    entry.checkedAt = atMs;
    dirty.add(DIRECTORY_PATH);
  }

  /** Store one performer profile at performers/profiles/<slug>.json. */
  async function saveProfile(profile) {
    const file = `performers/profiles/${profile.slug}.json`;
    held.set(file, profile);
    dirty.add(file);
    return file;
  }

  /**
   * Record provider category totals in the index. Only safe (moderated)
   * topics are stored. A total published by /categories/ itself wins over
   * one derived from a category search, so a search snapshot never
   * replaces the endpoint's own figure within the same archive.
   */
  async function saveProviderCategoryTotals(rows, atMs, source = "categories") {
    const idx = await index();
    idx.providerCategories ??= {};
    let saved = 0;
    for (const raw of rows || []) {
      const total = normalizeProviderCategoryTotal(raw, source);
      if (!total || !filterSafeTopics([total]).length) continue;
      const existing = idx.providerCategories[total.slug];
      if (source !== "categories" && existing?.source === "categories") continue;
      idx.providerCategories[total.slug] = {
        name: total.name,
        total_count: total.total_count,
        source,
        checkedAt: new Date(atMs).toISOString(),
      };
      saved += 1;
    }
    if (saved) dirty.add(INDEX_PATH);
    return saved;
  }

  /** Insert or refresh one normalised listing. Returns "new" | "seen". */
  async function upsert(incoming, atMs) {
    const seenAt = new Date(atMs).toISOString().slice(0, 10);
    const found = await findRow(incoming.id);
    if (found) {
      const changed = mergeRow(found.row, incoming, seenAt);
      if (changed.fields) dirty.add(found.file);
      if (changed.categoriesFilled) {
        const idx = await index();
        for (const slug of new Set(found.row.categories.map((c) => c.slug))) {
          idx.cube[slug] = (idx.cube[slug] || 0) + 1;
        }
        dirty.add(found.file);
        // The month cube gains the same categories the index does.
        const day = dayOf(found.row.added);
        const { file, data } = await monthFile(monthOf(day));
        const entry = (data.days[day] ??= { n: 0, cube: {} });
        entry.cube ??= {};
        for (const slug of new Set(found.row.categories.map((c) => c.slug))) {
          entry.cube[slug] = (entry.cube[slug] || 0) + 1;
        }
        dirty.add(file);
      }
      return "seen";
    }

    const day = dayOf(incoming.added);
    const row = {
      seq: 0, // assigned below, keeps the key order stable
      id: incoming.id,
      title: incoming.title,
      keywords: incoming.keywords,
      categories: incoming.categories,
      pornstars: incoming.pornstars || [],
      quality: incoming.quality || null,
      length_sec: incoming.length_sec,
      length_min: incoming.length_min,
      views: incoming.views,
      rate: incoming.rate,
      thumb: incoming.thumb,
      url: incoming.url,
      embed: incoming.embed,
      added: incoming.added,
      source: incoming.source,
      discovered_at: new Date(atMs).toISOString(),
      seen_at: seenAt,
    };
    const idx = await index();
    row.seq = idx.nextSeq;
    idx.nextSeq += 1;
    idx.listings += 1;
    const month = monthOf(day);
    idx.months[month] = (idx.months[month] || 0) + 1;
    for (const slug of new Set(row.categories.map((c) => c.slug))) {
      idx.cube[slug] = (idx.cube[slug] || 0) + 1;
    }
    if (row.added) {
      if (!idx.oldestAt || row.added < idx.oldestAt) idx.oldestAt = row.added;
      if (!idx.newestAt || row.added > idx.newestAt) idx.newestAt = row.added;
    }

    const { file, data } = await dayFile(day);
    data.rows.push(row);
    dirty.add(file);
    await bumpMonth(day, row.categories);

    const shardFile = lookupPath(row.id);
    const shard = await open(shardFile, () => ({}));
    const paths = (shard[row.id] ??= []);
    if (!paths.includes(file)) paths.push(file);
    dirty.add(shardFile);
    return "new";
  }

  async function writeAtomic(file, text) {
    const target = path.join(dir, file);
    await mkdir(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    await writeFile(tmp, text);
    await rename(tmp, target);
  }

  const pretty = (value) => `${JSON.stringify(value, null, 1)}\n`;

  async function flush(atMs) {
    const written = [];
    // Forget stale cursor entries before writing the cursor back.
    const { cells } = await cellsFile();
    for (const [key, state] of Object.entries(cells)) {
      if (state?.at && atMs - Date.parse(state.at) > KEEP_CELLS_MS) delete cells[key];
    }
    const ordered = [...dirty].filter((f) => f !== INDEX_PATH);
    // Day files first (one listing per line), then everything else,
    // index.json last so totals never publish ahead of their files.
    ordered.sort((a, b) => (a.startsWith("listings/") ? 0 : 1) - (b.startsWith("listings/") ? 0 : 1));
    for (const file of ordered) {
      const data = held.get(file);
      if (file.startsWith("listings/")) {
        const rows = [...(data?.rows || [])].sort(newestFirst);
        if (data) data.rows = rows;
        const body = rows.length
          ? `{"rows":[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]}\n`
          : `{"rows":[]}\n`;
        await writeAtomic(file, body);
      } else {
        await writeAtomic(file, pretty(data));
      }
      written.push(file);
    }
    // Month-listings files for build-time readers: regenerated from the
    // day files just written (plus untouched days read back from disk),
    // before the index so totals never publish ahead of their files.
    const touchedMonths = new Set();
    for (const file of dirty) {
      if (!file.startsWith("listings/")) continue;
      if (file === `listings/${UNDATED}.json`) {
        touchedMonths.add(UNDATED);
      } else {
        const [, year, month] = file.split("/");
        touchedMonths.add(`${year}-${month}`);
      }
    }
    for (const month of touchedMonths) {
      const file = monthListingsPath(month);
      const listings = await readMonthRows(month);
      await writeAtomic(file, pretty({ version: 1, month, listings }));
      written.push(file);
    }
    // Backfill any recorded month whose derived file is missing (months
    // stored before month-listings existed): the first flush after the
    // reader shipped regenerates the full set, then this existence
    // check is the only cost on later sweeps.
    const idxForMonths = await index();
    for (const month of Object.keys(idxForMonths.months || {})) {
      if (touchedMonths.has(month)) continue;
      const file = monthListingsPath(month);
      if (await json(file)) continue;
      const listings = await readMonthRows(month);
      await writeAtomic(file, pretty({ version: 1, month, listings }));
      written.push(file);
    }
    // Hosted thumbnail bytes mirrored this run. binaryHeld is keyed by
    // thumbFile (relative to the thumbs/ folder itself, matching the
    // served /thumbs/ URL), so the bytes land under thumbs/ on disk.
    // Written before the index like every other file.
    for (const [file, bytes] of binaryHeld) {
      await writeAtomic(`thumbs/${file}`, bytes);
      written.push(`thumbs/${file}`);
    }
    binaryHeld.clear();
    const idx = await index();
    idx.updatedAt = new Date(atMs).toISOString();
    idx.lastSweepAt = idx.updatedAt;
    await writeAtomic(INDEX_PATH, pretty(idx));
    written.push(INDEX_PATH);
    dirty.clear();
    return written;
  }

  async function summary() {
    const idx = await index();
    return { listings: idx.listings || 0, nextSeq: idx.nextSeq || 1, months: idx.months || {} };
  }

  return {
    dir, index, summary, upsert, findRow, cellDue, markCell, flush,
    loadDirectoryEntries, saveDirectory, warmPerformerThumb, saveProfile,
    saveProviderCategoryTotals, thumbBackfillCandidates, attachThumb,
    attachMedia, hostedMediaCandidates,
  };
}

/* ── Sweep plan ────────────────────────────────────────────────────────── */

const countOf = (c) => providerCountOf(c) || 0;

/**
 * The cells a run may walk, freshest/most-often-changing first. Directory
 * and profile cells sit ahead of the long category tail so they are not
 * starved by it; profile cells are planned from the directory stored by
 * earlier runs (a first run stores the directory, profiles follow).
 */
export function buildPlan(categories = [], directoryEntries = [], profileLimit = 300) {
  const cells = [{ kind: "pinned", query: "__pinned__", order: "pinned", page: 1 }];
  for (let page = 1; page <= 3; page += 1) cells.push({ query: "all", order: "latest", page });
  cells.push({ query: "all", order: "top-monthly", page: 1 });
  cells.push({ query: "all", order: "most-popular", page: 1 });
  cells.push({ kind: "directory", query: "__performers__", order: "directory", page: 1 });
  for (const performer of (directoryEntries || []).slice(0, Math.max(0, profileLimit))) {
    if (performer?.name) cells.push({ kind: "profile", query: performer.name, order: "profile", page: 1, performer });
  }
  const ranked = [...categories].sort(
    (a, b) => countOf(b) - countOf(a) || String(a.name).localeCompare(String(b.name)),
  );
  for (const cat of ranked) {
    cells.push({ kind: "category", query: cat.name, order: "most-popular", page: 1, category: cat });
    cells.push({ kind: "category", query: cat.name, order: "most-popular", page: 2, category: cat });
  }
  return cells;
}

/**
 * One bounded pass over the plan. `fetchPage(cell)` resolves to the raw
 * provider listings for a search cell (pinned cell excepted, which is
 * local); `fetchDirectory`/`fetchThumbSearch`/`fetchProfileSearch` serve
 * the performer cells. All fetchers are injectable for tests.
 */
export async function runSweep({
  store, categories, fetchPage, fetchDirectory = null, fetchThumbSearch = null,
  fetchProfileSearch = null, fetchThumbImage = null, performerThumbLimit = 48,
  profileLimit = 300, thumbMirrorLimit = 0,
  now = () => Date.now(), force = false, maxCells = 24,
}) {
  const stats = {
    ok: true, reason: null, cells: 0, requests: 0, answered: 0,
    newListings: 0, refreshedListings: 0, skippedListings: 0, truncated: false,
    performersStored: 0, thumbsChecked: 0, profilesStored: 0, providerCategoryTotals: 0,
    thumbsMirrored: 0, thumbMirrorFailures: 0,
  };
  const priorDirectory = store.loadDirectoryEntries ? await store.loadDirectoryEntries() : [];
  const plan = buildPlan(categories, priorDirectory, profileLimit);
  let fetched = 0;

  // One provider request, counted. Resolves null when the provider failed
  // (the cell then stays unswept and a later run retries it).
  const ask = async (label, fn) => {
    fetched += 1;
    stats.requests += 1;
    try {
      const rows = await fn();
      stats.answered += 1;
      return Array.isArray(rows) ? rows : [];
    } catch (err) {
      console.warn(`archive: fetch failed for ${label}: ${err.message}`);
      return null;
    }
  };

  for (const cell of plan) {
    const atMs = now();
    if (!(await store.cellDue(cell, atMs, force))) continue;
    const isPinned = cell.kind === "pinned";
    if (!isPinned && fetched >= maxCells) { stats.truncated = true; break; }

    if (cell.kind === "directory") {
      if (!fetchDirectory) continue;
      const rawEntries = await ask(cellKey(cell), fetchDirectory);
      if (rawEntries === null) continue;
      const saved = await store.saveDirectory(rawEntries, atMs);
      stats.performersStored = saved.length;
      // Warm thumbnails for due entries only, bounded per pass. The
      // directory endpoint has no picture field, so each check is one
      // search — the trade the profile matching rules make.
      if (fetchThumbSearch) {
        const due = saved
          .filter((e) => performerThumbDue(e, atMs))
          // Never-checked entries first (checkedAt 0), then the stalest:
          // with a 300-wide directory the budget works down the list
          // instead of re-checking early misses.
          .sort((a, b) => (Number(a.checkedAt) || 0) - (Number(b.checkedAt) || 0))
          .slice(0, Math.max(0, performerThumbLimit));
        for (const entry of due) {
          const rows = await ask(`performer-thumb:${entry.name}`, () => fetchThumbSearch(entry.name));
          if (rows === null) continue;
          await store.warmPerformerThumb(entry, pickPerformerThumb(entry.name, rows), atMs);
          stats.thumbsChecked += 1;
        }
      }
      await store.markCell(cell, rawEntries.length, atMs);
      stats.cells += 1;
      continue;
    }

    if (cell.kind === "profile") {
      if (!fetchProfileSearch) continue;
      const rawRows = await ask(cellKey(cell), () => fetchProfileSearch(cell.performer.name));
      if (rawRows === null) continue;
      const profile = buildProfile(cell.performer, rawRows, atMs);
      if (profile) {
        await store.saveProfile(profile);
        stats.profilesStored += 1;
      }
      await store.markCell(cell, rawRows.length, atMs);
      stats.cells += 1;
      continue;
    }

    let rawRows;
    if (isPinned) {
      rawRows = PINNED_WATCH_LISTINGS;
    } else {
      rawRows = await ask(cellKey(cell), () => fetchPage(cell));
      if (rawRows === null) continue;
    }

    if (cell.kind === "category" && store.saveProviderCategoryTotals
      && cell.category && rawRows.totalCount !== undefined && rawRows.totalCount !== null) {
      stats.providerCategoryTotals += await store.saveProviderCategoryTotals(
        [{ ...cell.category, total_count: rawRows.totalCount }], atMs, "search-total_count",
      );
    }

    for (const raw of rawRows) {
      const incoming = normalizeVideo(raw, cell);
      if (!incoming) { stats.skippedListings += 1; continue; }
      const outcome = await store.upsert(incoming, atMs);
      if (outcome === "new") stats.newListings += 1;
      else stats.refreshedListings += 1;
    }
    await store.markCell(cell, rawRows.length, atMs);
    stats.cells += 1;
  }

  // Mirror listing thumbnails into thumbs/ (bounded per pass, newest
  // first). This runs after the cells so rows stored moments ago are
  // candidates too, and it never fails the sweep: a thumbnail CDN outage
  // just leaves the provider URL in place for a later pass. Skipped when
  // the provider answered nothing, since that run writes nothing anyway.
  if (fetchThumbImage && thumbMirrorLimit > 0 && stats.answered > 0
    && store.thumbBackfillCandidates && store.attachThumb) {
    const candidates = await store.thumbBackfillCandidates(thumbMirrorLimit);
    for (const { row, file } of candidates) {
      try {
        const image = await fetchThumbImage(row.thumb);
        if (!image?.bytes?.length) throw new Error("empty thumbnail download");
        if (store.attachThumb(row, file, image.bytes, image.ext)) stats.thumbsMirrored += 1;
        else stats.thumbMirrorFailures += 1;
      } catch (err) {
        stats.thumbMirrorFailures += 1;
        console.warn(`archive: thumbnail download failed for ${row.id} (${row.thumb}): ${err.message}`);
      }
    }
  }

  if (stats.requests > 0 && stats.answered === 0) {
    stats.ok = false;
    stats.reason = "provider-unavailable";
  }
  return stats;
}

/* ── Provider access ───────────────────────────────────────────────────── */

const API = (process.env.AFTERDARK_API || DEFAULT_API).replace(/\/+$/, "");

async function api(pathname, params = {}) {
  const qs = new URLSearchParams({ format: "json", ...params });
  const res = await fetch(`${API}${pathname}?${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`API ${pathname} -> HTTP ${res.status}`);
  return res.json();
}

async function fetchPage(cell) {
  const data = await api("/video/search/", {
    query: cell.query,
    page: String(cell.page),
    per_page: String(PAGE_SIZE),
    order: cell.order,
    thumbsize: "big",
    thumbs: "default",
    fields: "categories,pornstars,quality",
  });
  const videos = data?.videos || [];
  videos.totalCount = Number.isFinite(Number(data?.total_count)) ? Number(data.total_count) : null;
  return videos;
}

async function fetchCategories() {
  const data = await api("/categories/");
  const seen = new Set();
  return filterSafeTopics(data?.categories || [])
    .filter((c) => (seen.has(c.slug) ? false : (seen.add(c.slug), true)));
}

/**
 * The top of the performer directory (5 pages of 60) as stored for the
 * build. A short page ends the walk; a failed later
 * page keeps what was already read, only a failed first page fails the cell.
 */
async function fetchDirectory() {
  const all = [];
  for (let page = 1; page <= PERFORMER_DIRECTORY_PAGES; page += 1) {
    let rows;
    try {
      const data = await api("/pornstars/", { page: String(page), per_page: String(PERFORMER_DIRECTORY_SIZE) });
      rows = data?.pornstars || [];
    } catch (err) {
      if (page === 1) throw err;
      console.warn(`archive: performer directory page ${page} failed (${err.message}); keeping ${all.length} read so far`);
      break;
    }
    all.push(...rows);
    if (rows.length < PERFORMER_DIRECTORY_SIZE) break;
  }
  return all;
}

/** One thumbnail-hunting search for a performer (no picture field exists). */
async function fetchThumbSearch(name) {
  const data = await api("/video/search/", {
    query: name, page: "1", per_page: "6", order: "top-rated",
    thumbsize: "medium", thumbs: "default", fields: "pornstars",
  });
  return data?.videos || [];
}

/** Thumbnails are small preview images; anything bigger is not one. */
export const MAX_THUMB_BYTES = 1_000_000;

const ascii = (bytes, start, text) =>
  bytes.length >= start + text.length
  && text.split("").every((ch, i) => bytes[start + i] === ch.charCodeAt(0));

/**
 * The image format of downloaded bytes, by magic bytes first (the CDN has
 * served the same URL in different formats before), then content-type,
 * then the URL's own extension. Returns "" when nothing recognises it.
 */
export function thumbExtFor(bytes, contentType = "", url = "") {
  const b = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
  if (b[0] === 0xff && b[1] === 0xd8) return "jpg";
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "png";
  if (ascii(b, 0, "GIF8")) return "gif";
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return "webp";
  if (ascii(b, 4, "ftyp") && (ascii(b, 8, "avif") || ascii(b, 8, "avis"))) return "avif";
  const byType = {
    "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp",
    "image/gif": "gif", "image/avif": "avif",
  }[String(contentType || "").toLowerCase().split(";")[0].trim()];
  if (byType) return byType;
  const fromUrl = String(url || "").toLowerCase().match(/\.([a-z0-9]+)(?:[?#]|$)/)?.[1];
  return ["jpg", "jpeg", "png", "webp", "gif", "avif"].includes(fromUrl || "")
    ? (fromUrl === "jpeg" ? "jpg" : fromUrl)
    : "";
}

/**
 * One listing thumbnail from the provider CDN -> { bytes, ext } for
 * store.attachThumb. Throws on anything that is not a plausibly-sized
 * image; the caller counts it and leaves the provider URL on the row.
 */
export async function downloadThumbImage(url) {
  const target = String(url || "").trim();
  let parsed;
  try {
    parsed = new URL(target);
  } catch {
    throw new Error("thumbnail URL is not a URL");
  }
  if (!/^https?:$/.test(parsed.protocol)) throw new Error("thumbnail URL is not http(s)");
  const res = await fetch(parsed, {
    headers: {
      Accept: "image/*",
      "User-Agent": "AfterDark-Archive/1.0 (+https://afterdark.hyper.co.ke/)",
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`thumbnail -> HTTP ${res.status}`);
  const type = res.headers.get("content-type") || "";
  if (!type.toLowerCase().startsWith("image/")) {
    throw new Error(`thumbnail content-type is ${type || "(none)"}`);
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  if (!bytes.length) throw new Error("empty thumbnail download");
  if (bytes.length > MAX_THUMB_BYTES) {
    throw new Error(`thumbnail too large (${bytes.length} bytes)`);
  }
  const ext = thumbExtFor(bytes, type, target);
  if (!ext) throw new Error("thumbnail format not recognised");
  return { bytes, ext };
}

/** The listings a performer profile is built from. */
async function fetchProfileSearch(name) {
  const data = await api("/video/search/", {
    query: name, page: "1", per_page: "12", order: "most-popular",
    thumbsize: "medium", thumbs: "default", fields: "categories,pornstars,quality",
  });
  return data?.videos || [];
}

/* ── CLI ───────────────────────────────────────────────────────────────── */

function parseArgs(argv) {
  const options = { dir: "", passes: 4, cellsPerPass: 24, pause: 4000, performerThumbs: 48, profiles: 300, listingThumbs: 120, force: false, dryRun: false, report: null };
  const number = (name, value, min, max) => {
    const n = Number(value);
    if (!Number.isFinite(n)) throw new Error(`${name} needs a number`);
    return Math.max(min, Math.min(max, Math.trunc(n)));
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = () => argv[++i];
    if (arg === "--dir") options.dir = value() ?? "";
    else if (arg === "--passes") options.passes = number(arg, value(), 1, 60);
    else if (arg === "--cells-per-pass") options.cellsPerPass = number(arg, value(), 1, 200);
    else if (arg === "--pause") options.pause = number(arg, value(), 0, 60_000);
    else if (arg === "--performer-thumbs") options.performerThumbs = number(arg, value(), 0, 300);
    else if (arg === "--listing-thumbs") options.listingThumbs = number(arg, value(), 0, 300);
    else if (arg === "--profiles") options.profiles = number(arg, value(), 0, 300);
    else if (arg === "--report") options.report = value() ?? null;
    else if (arg === "--force") options.force = true;
    else if (arg === "--dry-run") options.dryRun = true;
    else throw new Error(`Unknown option: ${arg}`);
  }
  if (!options.dir) throw new Error("--dir <folder> is required");
  options.dir = path.resolve(options.dir);
  return options;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const store = createFolderStore(options.dir);
  const before = (await store.summary()).listings;

  let categories;
  let providerCategoryTotals = 0;
  try {
    categories = await fetchCategories();
    if (!categories.length) throw new Error("provider returned no categories");
    providerCategoryTotals = await store.saveProviderCategoryTotals(categories, Date.now(), "categories");
    if (providerCategoryTotals) {
      console.log(`archive: stored ${providerCategoryTotals} provider category totals from /categories/`);
    }
  } catch (err) {
    console.warn(`archive: category fetch failed (${err.message}); using offline topics`);
    categories = FALLBACK_CATEGORIES;
  }

  const passes = [];
  for (let pass = 0; pass < options.passes; pass += 1) {
    if (pass > 0) await wait(options.pause);
    const result = await runSweep({
      store, categories, fetchPage, fetchDirectory, fetchThumbSearch, fetchProfileSearch,
      fetchThumbImage: downloadThumbImage,
      performerThumbLimit: options.performerThumbs, profileLimit: options.profiles,
      thumbMirrorLimit: options.listingThumbs,
      force: options.force, maxCells: options.cellsPerPass,
    });
    passes.push(result);
    console.log(
      `pass ${pass + 1}: ${result.ok ? "ok" : `not run (${result.reason ?? "unknown"})`}` +
      ` · ${result.cells} cells · ${result.requests} requests` +
      ` · ${result.newListings} new · ${result.refreshedListings} refreshed` +
      ` · ${result.skippedListings} skipped · ${result.thumbsMirrored} thumbnails mirrored${result.thumbMirrorFailures ? ` (${result.thumbMirrorFailures} failed)` : ""} · ${result.performersStored} performers · ${result.profilesStored} profiles · ${result.providerCategoryTotals} category totals${result.truncated ? " · more waiting" : ""}`,
    );
    if (!result.ok) break;
    // Nothing was due and nothing remains: every cell is inside its interval.
    if (!result.truncated && result.cells === 0) break;
    if (!result.truncated && result.requests === 0) break;
  }

  const ran = passes.filter((p) => p.ok);
  const total = (key) => ran.reduce((sum, p) => sum + p[key], 0);
  const failed = ran.length === 0 || (passes.some((p) => !p.ok) && total("answered") === 0);

  let written = [];
  if (!options.dryRun && !failed) {
    written = await store.flush(Date.now());
    // Read the folder back from disk and check it adds up before anyone
    // commits it: index totals must equal the sum of the month files.
    const check = createFolderStore(options.dir);
    const idx = await check.index();
    const monthTotal = Object.values(idx.months || {}).reduce((sum, n) => sum + n, 0);
    if (idx.listings !== monthTotal) {
      throw new Error(`the folder does not add up after writing: index ${idx.listings}, months ${monthTotal}`);
    }
  } else if (failed) {
    console.warn("archive: provider answered nothing, so nothing was written");
  }

  const after = failed || options.dryRun ? before : (await store.summary()).listings;
  const report = [
    `### Video archive sweep${options.dryRun ? " (dry run, nothing written)" : ""}`,
    "",
    failed
      ? "**Provider answered nothing, so nothing was written.**"
      : `**${after - before} new listings** · ${after.toLocaleString("en")} stored · ${total("refreshedListings")} refreshed · ${total("skippedListings")} skipped`,
    "",
    `- Passes: ${ran.length} of ${options.passes} allowed${ran.at(-1)?.truncated ? " (more cells are waiting for the next run)" : ""}`,
    `- Cells swept: ${total("cells")} · requests to provider: ${total("requests")}`,
    `- Performers: ${ran.at(-1)?.performersStored || 0} in directory · ${total("thumbsChecked")} thumbnail checks · ${total("profilesStored")} profiles stored`,
    `- Provider category totals: ${providerCategoryTotals + total("providerCategoryTotals")} stored in index.json`,
    `- Listing thumbnails mirrored: ${total("thumbsMirrored")} stored under thumbs/ (${total("thumbMirrorFailures")} failed)`,
    `- Files written: ${options.dryRun || failed ? "none" : written.length}`,
    "",
  ].join("\n");
  console.log(`\n${report}`);
  if (options.report) await writeFile(options.report, report, "utf8");
  return failed ? 1 : 0;
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().then(
    (status) => { process.exitCode = status; },
    (error) => {
      console.error(`archive: failed (${error.message})`);
      process.exitCode = 1;
    },
  );
}

