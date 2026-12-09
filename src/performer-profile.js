// Performer profile data: the directory record, the listings the provider ties
// to that performer, and the copy shown around them.
//
// Everything a profile shows comes from metadata already used elsewhere in the
// app — nothing is invented. The API publishes no biographies, no birth dates and
// no measures, so the profile is built from three facts it does publish (name,
// stated gender, counts of listings and photo sets) plus the listings themselves.

import { getPerformers, searchVideos } from "./api";
import { readPerformerRecord, rememberPerformerRecord, sourcePerformerUrl } from "./performers";

const norm = (s = "") => String(s).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Does this listing belong to this performer?
 *
 * Two signals, both published by the provider: the listing's own `pornstars`
 * list names them, or the title names them. A search for a name returns plenty
 * of near-matches, so a profile only shows rows that pass this test.
 */
export function matchesPerformer(video, name) {
  const wanted = norm(name);
  if (!wanted || !video) return false;
  if (norm(video.title || "").includes(wanted)) return true;
  return Array.isArray(video.pornstars)
    && video.pornstars.some((p) => norm(p?.name || p) === wanted);
}

/** Sort listings: most viewed first, then most recently added. */
export function byViews(a, b) {
  const views = (Number(b?.views) || 0) - (Number(a?.views) || 0);
  if (views) return views;
  return String(b?.added || "").localeCompare(String(a?.added || ""));
}

/**
 * Fetch a performer's directory record.
 *
 * The directory has no name-search parameter, so this walks its pages — most
 * popular first, which is where a profile that is linked from somewhere on this
 * site will usually be — and stops as soon as the exact name is found or a page
 * comes back short. Three pages of 100 is the ceiling: past that, a profile
 * still works from its listings, just without the counts.
 *
 * @param {string} name
 * @returns {Promise<{id:(number|string|null),name:string,gender:string,videos:number,photos:number,url:string,found:boolean}>}
 */
export async function fetchPerformerRecord(name, { maxPages = 3, perPage = 100 } = {}) {
  const wanted = norm(name);
  const fallback = {
    id: null, name: String(name), gender: "", videos: 0, photos: 0,
    url: sourcePerformerUrl({ name }), found: false,
  };
  if (!wanted) return fallback;

  const cached = readPerformerRecord(name);
  if (cached && norm(cached.name) === wanted) return { ...cached, found: true, cached: true };

  for (let page = 1; page <= maxPages; page += 1) {
    let data;
    try {
      data = await getPerformers({ page, perPage });
    } catch {
      break;
    }
    const rows = Array.isArray(data?.pornstars) ? data.pornstars : [];
    const match = rows.find((p) => norm(p?.name) === wanted);
    if (match) {
      const record = {
        id: match.id ?? null,
        name: match.name,
        gender: match.gender || "",
        videos: Number(match.videos) || 0,
        photos: Number(match.photos) || 0,
        url: match.url || sourcePerformerUrl({ name: match.name }),
        found: true,
      };
      rememberPerformerRecord(record);
      return record;
    }
    if (rows.length < perPage) break; // last page: nothing further to walk
  }
  return fallback;
}

/**
 * Listings for a performer, filtered down to rows that actually belong to them.
 *
 * @param {string} name
 * @param {{page?:number, perPage?:number, order?:string}} [options]
 * @returns {Promise<{videos:Array, page:number, rawCount:number, totalPages:number, providerCount:number}>}
 */
export async function fetchPerformerVideos(name, { page = 1, perPage = 24, order = "most-popular" } = {}) {
  const data = await searchVideos({
    query: String(name).trim() || "all",
    page, perPage, order,
    fields: "categories",
  });
  const rows = Array.isArray(data?.videos) ? data.videos : [];
  const seen = new Set();
  const videos = [...rows]
    .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")) && !seen.has(v.id) && seen.add(v.id))
    .filter((v) => matchesPerformer(v, name))
    .sort(byViews);
  return {
    videos,
    page,
    rawCount: rows.length,
    totalPages: Math.max(1, Number(data?.total_pages) || 1),
    // The provider's count is for the *search*, not for the performer, so it is
    // only ever shown next to the word "search".
    providerCount: Number(data?.total_count) || 0,
  };
}

/** Topics that recur across a performer's listings, most common first. */
export function topicsFor(videos = [], limit = 8) {
  const counts = new Map();
  for (const video of videos) {
    for (const cat of Array.isArray(video?.categories) ? video.categories : []) {
      const name = String(cat?.name || "").trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const entry = counts.get(key) || { name, count: 0 };
      entry.count += 1;
      counts.set(key, entry);
    }
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit);
}

/**
 * Copy for a profile. Written from the metadata that is actually present, so two
 * profiles never carry the same paragraph.
 */
export function performerCopy({ name = "This performer", gender = "", videos = 0, photos = 0, listed = 0, topics = [] } = {}) {
  const pronoun = gender === "male" ? "his" : "their";
  const facts = [];
  if (videos) facts.push(`${Number(videos).toLocaleString("en")} listing${Number(videos) === 1 ? "" : "s"}`);
  if (photos) facts.push(`${Number(photos).toLocaleString("en")} photo set${Number(photos) === 1 ? "" : "s"}`);
  const counted = facts.length
    ? `The source index counts ${facts.join(" and ")} for ${name}.`
    : `The source index does not publish a count for ${name}.`;

  const intro = listed
    ? `${counted} ${listed} of those listing${listed === 1 ? " is" : "s are"} on this page, and each one plays here rather than sending you somewhere else.`
    : `${counted} None of ${pronoun} listings could be matched on this page.`;

  const context = topics.length
    ? `Across the listings shown here, the recurring topics are ${topics.slice(0, 5).map((t) => t.name).join(", ")}. Open a listing for its player, running time and the rest of the metadata the publisher supplies.`
    : "Open any listing for its player, running time and the rest of the metadata the publisher supplies.";

  const note = "Pictures are listing thumbnails and frames sampled from those listings by the provider's own API. They are display-only, stay on the publisher's servers, and are removed from this page if the listing disappears. Nothing here is a claim about the person beyond the metadata the provider publishes.";

  return { intro, context, note };
}
