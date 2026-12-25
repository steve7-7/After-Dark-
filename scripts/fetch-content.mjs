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
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TARGET = path.join(ROOT, "src", "snapshot.js");
const API = "https://www.eporner.com/api/v2";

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

async function main() {
  let listings = [];
  let categories = [];
  let performers = [];
  let profiles = [];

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

  try {
    const d = await api("/categories/");
    categories = (d.categories || [])
      .filter((c) => c && c.name && !EXCLUDE_SLUGS.has(String(c.slug || c.name).toLowerCase()))
      .slice(0, MAX_CATEGORIES)
      .map((c) => {
        const name = String(c.name);
        const slug = String(c.slug || name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""));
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

  try {
    performers = await fetchPerformerThumbs();
    console.log(`snapshot: ${performers.filter((p) => p.thumb).length}/${performers.length} performer thumbnails resolved`);
  } catch (err) {
    console.warn(`snapshot: performer thumbnails skipped (${err.message})`);
  }

  try {
    profiles = await fetchPerformerProfiles(performers);
    console.log(`snapshot: ${profiles.length} performer profiles (${profiles.reduce((n, p) => n + p.listings.length, 0)} matched listings)`);
  } catch (err) {
    console.warn(`snapshot: performer profiles skipped (${err.message})`);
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

main().catch((err) => {
  console.warn(`snapshot: skipped (${err.message})`);
  process.exitCode = 0;
});
