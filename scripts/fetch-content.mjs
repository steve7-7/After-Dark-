// Build-time content snapshot.
// Fetches a small set of listings and the topic list from the provider API and
// writes src/snapshot.js, which the app uses as a static fallback when the live
// request fails and which the prerenderer bakes into the served HTML.
//
// Requests are sequential: the provider asks for one request at a time.
// The build never fails because of this script: if the API is slow or blocked,
// the previously committed snapshot (or the empty default) is kept, and the
// editorial copy in src/content.js still ships.

import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// AFTERDARK_SNAPSHOT_OUT lets tests exercise the snapshotter against a
// fixture without touching the committed snapshot (mirrors AFTERDARK_DIST
// in generate-seo.mjs).
const TARGET = process.env.AFTERDARK_SNAPSHOT_OUT || path.join(ROOT, "src", "snapshot.js");
const API = (process.env.AFTERDARK_API || "https://www.eporner.com/api/v2").replace(/\/+$/, "");
// The stored-videos archive (see scripts/archive-sweep.mjs). The performers
// page is built from this snapshot, so at build time it is seeded from the
// archive's stored directory/profiles when the data branch has them,
// falling back to the live provider fetches below when it does not (the
// branch does not exist until the archive workflow first runs on main).
// Listings and topics follow the same rule: the snapshot is written from
// stored month-listings rows (keywords + categories included) whenever
// the data branch has them, with live provider fetches only as fallback.
const ARCHIVE_REPO = process.env.AFTERDARK_ARCHIVE_REPOSITORY || process.env.GITHUB_REPOSITORY || "steve7-7/After-Dark-";
const ARCHIVE_BASE = (process.env.AFTERDARK_ARCHIVE_URL || `https://raw.githubusercontent.com/${ARCHIVE_REPO}/videos-data/data/videos`).replace(/\/+$/, "");

const MAX_LISTINGS = 36;
const MAX_CATEGORIES = 30;
// Profiles are prerendered for the top of the directory only: each one costs a
// listing request, and the build asks the provider for one request at a time.
const MAX_PROFILES = 6;
const EXCLUDE_SLUGS = new Set(["teens", "teen"]);

async function api(pathname, params = {}) {
  const qs = new URLSearchParams({ format: "json", ...params });
  const res = await fetch(`${API}${pathname}?${qs}`, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error(`${pathname} -> HTTP ${res.status}`);
  return res.json();
}

const norm = (v = "") => String(v).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

const slugifyLoose = (name = "") => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/**
 * Provider/archive categories -> snapshot {name, slug} pairs, deduped by
 * slug. Stored alongside keywords on every snapshot listing so baked
 * listings stay fully usable (topic chips, related links, hub matching)
 * without a live fetch. Topic moderation itself happens at read time in
 * src/content.js (filterSafeTopics) — the single rule the pages apply.
 */
export function snapshotCategoriesOf(rawCategories) {
  const seen = new Set();
  const out = [];
  for (const c of Array.isArray(rawCategories) ? rawCategories : []) {
    const name = String(typeof c === "string" ? c : c?.name || "").trim();
    const slug = String((typeof c === "object" && c?.slug) || slugifyLoose(name)).trim().toLowerCase();
    if (!name || !slug || seen.has(slug)) continue;
    seen.add(slug);
    out.push({ name, slug });
  }
  return out;
}

const cleanListings = (payload) =>
  (payload?.videos || [])
    .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")) && v.title)
    .map((v) => ({
      id: v.id,
      title: String(v.title).slice(0, 160),
      // keywords drive topic-hub matching; `added` is the provider publish
      // date (VideoObject `uploadDate` on /watch pages — deliberately NOT
      // sitemap <lastmod>, which we omit; see scripts/lib/seo-policy.mjs).
      keywords: String(v.keywords || "").slice(0, 400),
      categories: snapshotCategoriesOf(v.categories),
      added: String(v.added || "").slice(0, 19),
      length_min: v.length_min || "",
      length_sec: Number(v.length_sec) || 0,
      views: Number(v.views) || 0,
      rate: v.rate || "",
      thumb: v.default_thumb?.src || "",
      url: v.url || "",
      embed: v.embed || "",
    }));

// The performer directory has no image field, so capture a representative
// listing thumbnail per performer: search the performer's name, keep only rows
// the provider actually ties to them, and store the first usable thumb.
async function fetchPerformerThumbs(limit = 60) {
  let directory = [];
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const d = await api("/pornstars/", { page: "1", per_page: String(limit), format: "json" });
      directory = (d.pornstars || []).filter((p) => p && p.name && p.id !== undefined);
      break;
    } catch (err) {
      console.warn(`snapshot: performer directory attempt ${attempt} failed (${err.message})`);
      if (attempt < 3) await new Promise((r) => setTimeout(r, attempt * 1500));
    }
  }
  if (!directory.length) return [];

  const out = [];
  for (const p of directory) {
    try {
      const s = await api("/video/search/", {
        query: p.name, page: "1", per_page: "6", order: "top-rated",
        thumbsize: "medium", thumbs: "default", fields: "pornstars",
      });
      const rows = s.videos || [];
      const wanted = String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      const row = rows.find((v) => {
        const title = String(v?.title || "").toLowerCase().replace(/[^a-z0-9]+/g, " ");
        const tagged = Array.isArray(v?.pornstars) && v.pornstars.some((t) =>
          String(t?.name || t).toLowerCase().replace(/[^a-z0-9]+/g, " ").includes(wanted));
        return title.includes(wanted) || tagged;
      }) || rows[0];
      const thumb = row?.default_thumb?.src;
      // A miss is still recorded so the client can skip a doomed request.
      out.push({ id: p.id, name: p.name, thumb: thumb || "", miss: !thumb, checkedAt: Date.now() });
    } catch (err) {
      // One performer without a picture is fine; the client falls back to initials.
    }
    // Sequential by design: the API asks for one request at a time.
  }
  return out;
}

// Performer profiles baked into the build.
//
// The profile page needs the listings the provider ties to a performer, matched
// the same way the app matches them: an exact name in the video's `pornstars`
// list, or the name in the title. A handful of those listings carry everything
// the static page needs — thumbnail, views, rate, length — plus the topics they
// sit in.
async function fetchPerformerProfiles(performers) {
  const out = [];
  for (const p of performers.slice(0, MAX_PROFILES)) {
    const wanted = norm(p.name);
    if (!wanted) continue;
    try {
      const d = await api("/video/search/", {
        query: p.name, page: "1", per_page: "12", order: "most-popular",
        thumbsize: "medium", thumbs: "default", fields: "pornstars,categories",
      });
      const rows = (d.videos || []).filter((v) => {
        if (!v || !/^[A-Za-z0-9]{11}$/.test(String(v.id || ""))) return false;
        const title = norm(v.title || "");
        const tagged = Array.isArray(v.pornstars)
          && v.pornstars.some((t) => norm(t?.name || t) === wanted);
        return title.includes(wanted) || tagged;
      });
      if (!rows.length) continue;

      const topics = new Map();
      for (const v of rows) {
        for (const c of Array.isArray(v.categories) ? v.categories : []) {
          const name = String(c?.name || "").trim();
          if (!name) continue;
          const key = name.toLowerCase();
          const entry = topics.get(key) || { name, count: 0 };
          entry.count += 1;
          topics.set(key, entry);
        }
      }

      out.push({
        id: p.id ?? null,
        name: p.name,
        slug: wanted.replace(/\s+/g, "-"),
        gender: p.gender || "",
        videos: Number(p.videos) || 0,
        photos: Number(p.photos) || 0,
        url: p.url || `https://www.eporner.com/pornstar/${encodeURIComponent(p.name)}/`,
        // Views descending: the static page shows the strongest listings first.
        listings: [...rows]
          .sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))
          .slice(0, 12)
          .map((v) => ({
            id: v.id,
            title: String(v.title || "").slice(0, 160),
            keywords: String(v.keywords || "").slice(0, 400),
            categories: snapshotCategoriesOf(v.categories),
            views: Number(v.views) || 0,
            rate: v.rate || "",
            length_min: v.length_min || "",
            length_sec: Number(v.length_sec) || 0,
            added: String(v.added || "").slice(0, 19),
            thumb: v.default_thumb?.src || "",
            url: v.url || "",
            embed: v.embed || "",
          })),
        topics: [...topics.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, 8),
        generatedAt: Date.now(),
      });
    } catch (err) {
      // A profile without listings is not written: the live page handles it.
      console.warn(`snapshot: profile for ${p.name} skipped (${err.message})`);
    }
  }
  return out;
}

export const archiveSlug = (name = "") =>
  String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 80).replace(/-+$/, "");

/** Stored directory entries -> snapshot performers shape (extra fields dropped). */
export function normalizeArchiveDirectory(payload) {
  const rows = Array.isArray(payload?.performers) ? payload.performers : [];
  return rows
    .filter((p) => p && p.name)
    .map((p) => ({
      id: p.id ?? null,
      name: String(p.name),
      thumb: String(p.thumb || ""),
      miss: !p.thumb,
      checkedAt: Number(p.checkedAt) || 0,
    }));
}

/** One stored profile -> snapshot performerProfiles shape, or null. */
export function normalizeArchiveProfile(payload) {
  if (!payload || !payload.name || !Array.isArray(payload.listings)) return null;
  const listings = payload.listings
    .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")) && v.title)
    .map((v) => ({
      id: String(v.id),
      title: String(v.title).slice(0, 160),
      keywords: String(v.keywords || "").slice(0, 400),
      categories: snapshotCategoriesOf(v.categories),
      views: Number(v.views) || 0,
      rate: String(v.rate || ""),
      length_min: String(v.length_min || ""),
      length_sec: Number(v.length_sec) || 0,
      added: String(v.added || "").slice(0, 19),
      thumb: String(v.thumb || v.default_thumb?.src || ""),
      url: String(v.url || ""),
      embed: String(v.embed || ""),
    }));
  if (!listings.length) return null;
  return {
    id: payload.id ?? null,
    name: String(payload.name),
    slug: String(payload.slug || archiveSlug(payload.name)),
    gender: payload.gender || "",
    videos: Number(payload.videos) || 0,
    photos: Number(payload.photos) || 0,
    url: String(payload.url || `https://www.eporner.com/pornstar/${encodeURIComponent(payload.name)}/`),
    topics: (Array.isArray(payload.topics) ? payload.topics : [])
      .filter((t) => t && t.name)
      .map((t) => ({ name: String(t.name), count: Number(t.count) || 0 })),
    listings,
    generatedAt: Number(payload.generatedAt) || Date.now(),
  };
}

async function fetchJsonUrl(url, fetchImpl) {
  const res = await fetchImpl(url, {
    headers: { Accept: "application/json" },
    signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) return null;
  return res.json().catch(() => null);
}

/**
 * Performers + profiles from the stored-videos archive, or null when the
 * archive has no usable directory (branch not created yet, provider-shaped
 * junk, network down) — the caller then falls back to the live fetches.
 */
export async function fetchArchivePerformers({ archiveBase = ARCHIVE_BASE, fetchImpl = fetch, profileLimit = MAX_PROFILES } = {}) {
  try {
    const directory = normalizeArchiveDirectory(
      await fetchJsonUrl(`${archiveBase}/performers/directory.json`, fetchImpl),
    );
    if (!directory.length) return null;
    const profiles = [];
    for (const performer of directory.slice(0, Math.max(0, profileLimit))) {
      const payload = await fetchJsonUrl(`${archiveBase}/performers/profiles/${archiveSlug(performer.name)}.json`, fetchImpl);
      const profile = normalizeArchiveProfile(payload);
      if (profile) profiles.push(profile);
    }
    return { performers: directory, profiles };
  } catch {
    return null;
  }
}

/**
 * One stored archive row -> snapshot listing shape (keywords + categories
 * included), or null when the row cannot be keyed/titled.
 */
export function normalizeArchiveRow(row) {
  const id = String(row?.id || "").trim();
  if (!/^[A-Za-z0-9]{11}$/.test(id) || !row?.title) return null;
  return {
    id,
    title: String(row.title).slice(0, 160),
    keywords: String(row.keywords || "").slice(0, 400),
    categories: snapshotCategoriesOf(row.categories),
    added: String(row.added || "").replace(" ", "T").slice(0, 19),
    length_min: row.length_min || "",
    length_sec: Number(row.length_sec) || 0,
    views: Number(row.views) || 0,
    rate: row.rate || "",
    thumb: row.thumb || row.default_thumb?.src || "",
    url: row.url || "",
    embed: row.embed || "",
  };
}

/**
 * Newest stored listings from the archive's month files, snapshot-shaped,
 * or [] when the archive is unreadable. This is the listings source that
 * remains available if the live snapshot fetch is ever removed: the same
 * rows the sweeper stores, newest first, capped at the snapshot size.
 * Month files are read in small concurrent chunks (raw GitHub, not the
 * provider); an unreadable month or index simply yields fewer rows.
 */
async function readArchiveRows({ archiveBase, fetchImpl }) {
  const index = await fetchJsonUrl(`${archiveBase}/index.json`, fetchImpl).catch(() => null);
  const months = Object.keys(index?.months || {}).sort();
  const byId = new Map();
  for (let i = 0; i < months.length; i += 8) {
    const chunk = months.slice(i, i + 8);
    const payloads = await Promise.all(
      chunk.map((m) => fetchJsonUrl(`${archiveBase}/month-listings/${m}.json`, fetchImpl).catch(() => null)),
    );
    for (const payload of payloads) {
      for (const row of Array.isArray(payload?.listings) ? payload.listings : []) {
        const video = normalizeArchiveRow(row);
        if (video && !byId.has(video.id)) byId.set(video.id, video);
      }
    }
  }
  return byId;
}

/**
 * Stored snapshot slices in one archive read: the newest listings
 * (keywords + categories included) and the topic list counted from those
 * same stored rows. This is the primary snapshot source whenever the
 * data branch has rows; the live provider fetches in main() are only the
 * fallback for a missing/unreadable branch.
 */
export async function fetchArchiveSnapshotData({ archiveBase = ARCHIVE_BASE, fetchImpl = fetch, limit = MAX_LISTINGS } = {}) {
  const byId = await readArchiveRows({ archiveBase, fetchImpl });
  const all = [...byId.values()];
  const topicCounts = new Map();
  for (const v of all) {
    for (const c of v.categories || []) {
      const entry = topicCounts.get(c.slug) || { name: c.name, slug: c.slug, count: 0 };
      entry.count += 1;
      topicCounts.set(c.slug, entry);
    }
  }
  const topics = [...topicCounts.values()]
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name))
    .slice(0, MAX_CATEGORIES);
  const listings = all
    .sort((a, b) => String(b.added).localeCompare(String(a.added)))
    .slice(0, Math.max(0, limit));
  return { listings, topics };
}

export async function fetchArchiveListings(opts = {}) {
  return (await fetchArchiveSnapshotData(opts)).listings;
}

async function main() {
  let listings = [];
  let categories = [];
  let performers = [];
  let profiles = [];

  // Stored data first: the snapshot is written from the archive whenever
  // the data branch has rows (listings + topics here, performers +
  // profiles below); live provider fetches are the fallback.
  let archivedTopics = [];
  try {
    const archived = await fetchArchiveSnapshotData();
    if (archived.listings.length) {
      listings = archived.listings;
      archivedTopics = archived.topics;
      console.log(`snapshot: ${listings.length} listings from stored archive`);
    }
  } catch (err) {
    console.warn(`snapshot: stored archive listings unavailable (${err.message})`);
  }
  if (!listings.length) {
    try {
      const d = await api("/video/search/", {
        query: "all", page: "1", per_page: String(MAX_LISTINGS),
        order: "top-monthly", thumbsize: "medium", thumbs: "default",
      });
      listings = cleanListings(d);
      console.log(`snapshot: ${listings.length} listings`);
    } catch (err) {
      console.warn(`snapshot: listings unavailable (${err.message}) — keeping committed fallback`);
    }
  }

  if (archivedTopics.length) {
    categories = archivedTopics;
    console.log(`snapshot: ${categories.length} topics from stored archive`);
  } else {
    try {
      const d = await api("/categories/");
      categories = (d.categories || [])
        .filter((c) => c && c.name && !EXCLUDE_SLUGS.has(String(c.slug || c.name).toLowerCase()))
        .slice(0, MAX_CATEGORIES)
        .map((c) => {
          const name = String(c.name);
          const slug = String(c.slug || slugifyLoose(name));
          // The categories endpoint returns a video count per category in most
          // responses; keep whichever count field is present.
          const count = Number(c.videos ?? c.count ?? c.total_count ?? 0) || 0;
          return { name, slug, count };
        })
        .filter((c) => c.slug);
      console.log(`snapshot: ${categories.length} topics`);
    } catch (err) {
      console.warn(`snapshot: topic list unavailable (${err.message}) — using keyword hubs`);
    }
  }

  if (!categories.length && listings.length) {
    // Topics from the listings themselves: with categories stored on every
    // snapshot listing, the topic list stays usable even when the
    // categories endpoint answers nothing. Counts are catalogue totals
    // only from the live endpoint, so derived entries carry 0 rather
    // than a sample-size claim.
    const derived = new Map();
    for (const v of listings) {
      for (const c of v.categories || []) {
        if (!derived.has(c.slug)) derived.set(c.slug, { name: c.name, slug: c.slug, count: 0 });
      }
    }
    if (derived.size) {
      categories = [...derived.values()].slice(0, MAX_CATEGORIES);
      console.log(`snapshot: ${categories.length} topics derived from listing categories`);
    }
  }

  let performersFromArchive = false;
  try {
    const archived = await fetchArchivePerformers();
    if (archived) {
      performers = archived.performers;
      profiles = archived.profiles;
      performersFromArchive = true;
      console.log(`snapshot: ${performers.filter((p) => p.thumb).length}/${performers.length} performer thumbnails from stored archive (${profiles.length} profiles)`);
    } else {
      performers = await fetchPerformerThumbs();
      console.log(`snapshot: ${performers.filter((p) => p.thumb).length}/${performers.length} performer thumbnails resolved`);
    }
  } catch (err) {
    console.warn(`snapshot: performer thumbnails skipped (${err.message})`);
  }

  if (!performersFromArchive) {
    try {
      profiles = await fetchPerformerProfiles(performers);
      console.log(`snapshot: ${profiles.length} performer profiles (${profiles.reduce((n, p) => n + p.listings.length, 0)} matched listings)`);
    } catch (err) {
      console.warn(`snapshot: performer profiles skipped (${err.message})`);
    }
  }

  const withThumbs = performers.filter((p) => p.thumb);
  if (!listings.length && !categories.length && !withThumbs.length) {
    console.warn("snapshot: nothing fetched; leaving src/snapshot.js untouched");
    // A CI build can require a real snapshot: an empty one ships 108 empty hubs.
    if (String(process.env.AFTERDARK_REQUIRE_SNAPSHOT || "") === "1") {
      console.error("snapshot: AFTERDARK_REQUIRE_SNAPSHOT=1 and the provider returned nothing — failing the build.");
      process.exitCode = 1;
    }
    return;
  }

  const file = `// Generated by scripts/fetch-content.mjs — do not edit by hand.
export const GENERATED_AT = ${JSON.stringify(new Date().toISOString())};
export default ${JSON.stringify({ generatedAt: new Date().toISOString(), listings, categories, performers, performerProfiles: profiles }, null, 2)};
`;
  await writeFile(TARGET, file);
  console.log(`snapshot: wrote src/snapshot.js (${listings.length} listings, ${categories.length} topics, ${performers.length} performer thumbnails, ${profiles.length} profiles)`);
}

const invokedAsScript = process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
if (invokedAsScript) {
  main().catch((err) => {
    console.warn(`snapshot: skipped (${err.message})`);
    process.exitCode = 0;
  });
}
