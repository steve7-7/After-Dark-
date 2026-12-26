// Archive sweeper: stores catalogue videos as JSON files, nothing else.
//
//   npm run archive:sweep -- --dir ../videos-data/data/videos
//
// This is the storage half of the method analysed in
// docs/highlights-storage-analysis.md: a scheduled GitHub Action
// (.github/workflows/archive-sweep.yml) runs this script and commits the
// folder to the `videos-data` branch; the folder is the record. Only
// metadata is stored — id, title, thumbnail, source page and embed URLs —
// exactly the fields the build-time snapshot already keeps. No video file
// is downloaded or hosted, and nothing here is read by the site yet: this
// script's only job is to accumulate the archive. The site, its design and
// its behaviour are unchanged.
//
// Layout under --dir (one JSON file per line for day files, so git diffs
// stay readable; index.json is written last on every flush):
//
//   index.json                  totals, next seq, per-category cube, months
//   months/YYYY-MM.json         per-day counts for that month
//   listings/YYYY/MM/DD.json    one UTC day's listings (provider `added`)
//   listings/undated.json       listings with no usable `added` date
//   lookup/<shard>.json         listing id -> the day file that holds it
//   state/cells.json            sweep cursor: query/order/page -> last swept
//
// Rules (mirroring the reference implementation):
//   - one row per listing id; re-seeing a listing refreshes it in place
//   - `seq` and `discovered_at` never change; a row never moves day files
//   - thumb/url/embed are never overwritten with empty values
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
//   --force               ignore cell intervals (manual/backfill runs)
//   --dry-run             ask the provider and report, but write nothing
//   --report <file>       also write the run report as Markdown
//
// The provider base URL follows the rest of the build:
// AFTERDARK_API overrides https://www.eporner.com/api/v2 (tests use it).

import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { FALLBACK_CATEGORIES, filterSafeTopics } from "../src/content.js";
import { PINNED_WATCH_LISTINGS } from "../src/watch-index.js";

const DEFAULT_API = "https://www.eporner.com/api/v2";
export const PAGE_SIZE = 60;
const REQUEST_TIMEOUT_MS = 15000;

// A cell first swept less than this long ago is not due again. Latest pages
// turn over fast (new listings); category pages only need a daily refresh.
export const LATEST_INTERVAL_MS = 50 * 60_000;
export const CELL_INTERVAL_MS = 24 * 60 * 60_000;
export const PINNED_INTERVAL_MS = 30 * 24 * 60 * 60_000;
// Sweep-cursor entries older than this are forgotten on flush.
const KEEP_CELLS_MS = 40 * 24 * 60 * 60_000;

export const INDEX_PATH = "index.json";
export const CELLS_PATH = "state/cells.json";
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
  if (incoming.title && !/^(untitled(?: listing)?|video)$/i.test(incoming.title)) set("title", incoming.title);
  if (incoming.keywords) set("keywords", incoming.keywords);
  if (!row.categories?.length && incoming.categories?.length) {
    row.categories = incoming.categories;
    changed.fields = true;
    changed.categoriesFilled = true;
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

/* ── The folder store: reads lazily, writes on flush, index last ───────── */

export function createFolderStore(dir, now = () => Date.now()) {
  const held = new Map(); // path -> parsed JSON (or null when absent)
  const dirty = new Set();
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

  return { dir, index, summary, upsert, findRow, cellDue, markCell, flush };
}

/* ── Sweep plan ────────────────────────────────────────────────────────── */

const countOf = (c) => Number(c?.videos ?? c?.count ?? c?.total_count ?? 0) || 0;

/** The cells a run may walk, freshest/most-often-changing first. */
export function buildPlan(categories = []) {
  const cells = [{ kind: "pinned", query: "__pinned__", order: "pinned", page: 1 }];
  for (let page = 1; page <= 3; page += 1) cells.push({ query: "all", order: "latest", page });
  cells.push({ query: "all", order: "top-monthly", page: 1 });
  cells.push({ query: "all", order: "most-popular", page: 1 });
  const ranked = [...categories].sort(
    (a, b) => countOf(b) - countOf(a) || String(a.name).localeCompare(String(b.name)),
  );
  for (const cat of ranked) {
    cells.push({ query: cat.name, order: "most-popular", page: 1 });
    cells.push({ query: cat.name, order: "most-popular", page: 2 });
  }
  return cells;
}

/**
 * One bounded pass over the plan. `fetchPage(cell)` resolves to the raw
 * provider listings for a cell (pinned cell excepted, which is local).
 */
export async function runSweep({ store, categories, fetchPage, now = () => Date.now(), force = false, maxCells = 24 }) {
  const stats = {
    ok: true, reason: null, cells: 0, requests: 0, answered: 0,
    newListings: 0, refreshedListings: 0, skippedListings: 0, truncated: false,
  };
  const plan = buildPlan(categories);
  let fetched = 0;

  for (const cell of plan) {
    const atMs = now();
    if (!(await store.cellDue(cell, atMs, force))) continue;
    const isPinned = cell.kind === "pinned";
    if (!isPinned && fetched >= maxCells) { stats.truncated = true; break; }

    let rawRows;
    if (isPinned) {
      rawRows = PINNED_WATCH_LISTINGS;
    } else {
      fetched += 1;
      stats.requests += 1;
      try {
        rawRows = await fetchPage(cell);
        stats.answered += 1;
      } catch (err) {
        console.warn(`archive: fetch failed for ${cellKey(cell)}: ${err.message}`);
        continue; // cell stays unswept; a later run retries it
      }
    }
    if (!Array.isArray(rawRows)) rawRows = [];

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
    fields: "categories",
  });
  return data?.videos || [];
}

async function fetchCategories() {
  const data = await api("/categories/");
  const seen = new Set();
  return filterSafeTopics(data?.categories || [])
    .filter((c) => (seen.has(c.slug) ? false : (seen.add(c.slug), true)));
}

/* ── CLI ───────────────────────────────────────────────────────────────── */

function parseArgs(argv) {
  const options = { dir: "", passes: 4, cellsPerPass: 24, pause: 4000, force: false, dryRun: false, report: null };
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
  try {
    categories = await fetchCategories();
    if (!categories.length) throw new Error("provider returned no categories");
  } catch (err) {
    console.warn(`archive: category fetch failed (${err.message}); using offline topics`);
    categories = FALLBACK_CATEGORIES;
  }

  const passes = [];
  for (let pass = 0; pass < options.passes; pass += 1) {
    if (pass > 0) await wait(options.pause);
    const result = await runSweep({
      store, categories, fetchPage,
      force: options.force, maxCells: options.cellsPerPass,
    });
    passes.push(result);
    console.log(
      `pass ${pass + 1}: ${result.ok ? "ok" : `not run (${result.reason ?? "unknown"})`}` +
      ` · ${result.cells} cells · ${result.requests} requests` +
      ` · ${result.newListings} new · ${result.refreshedListings} refreshed` +
      ` · ${result.skippedListings} skipped${result.truncated ? " · more waiting" : ""}`,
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
