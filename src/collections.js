// Editorial topic collections — hand-curated unions of safe catalogue keywords.
// Plain JavaScript, importable by both the React app and build scripts.
// See docs/topic-collections.md for design notes and guardrails.

import { searchVideos } from "./api.js";

export const MAX_COLLECTIONS = 12;
export const MIN_KEYWORDS = 3;
export const MIN_LISTINGS_TO_INDEX = 12;
export const COLLECTION_PAGE_SIZE = 24;

export const COLLECTIONS = Object.freeze([
  {
    slug: "amateur-home",
    name: "Amateur & Home",
    keywords: ["amateur", "homemade", "wife"],
    blurb: "A curated shelf combining amateur, homemade and wife catalogue listings in one deduplicated view. Results are ranked by provider view count and updated whenever the catalogue refreshes.",
    since: "2026-12",
  },
  {
    slug: "couples-duos",
    name: "Couples & Duos",
    keywords: ["couple", "threesome", "swinging"],
    blurb: "A curated selection grouping couple, threesome and swinging keyword searches together so readers can browse multi-performer listings in one place.",
    since: "2026-12",
  },
  {
    slug: "curvy-selection",
    name: "Curvy & Voluptuous",
    keywords: ["bbw", "chubby", "fat"],
    blurb: "A curated collection uniting bbw, chubby and fat catalogue tags, deduplicated by listing ID and ordered by popularity.",
    since: "2026-12",
  },
  {
    slug: "retro-vintage",
    name: "Retro & Vintage",
    keywords: ["retro", "vintage", "classic"],
    blurb: "A curated shelf combining retro, vintage and classic listings from the catalogue for viewers looking for archive and period titles.",
    since: "2026-12",
  },
  {
    slug: "outdoor-public",
    name: "Outdoor & Public",
    keywords: ["outdoor", "public", "beach"],
    blurb: "A curated collection combining outdoor, public and beach keyword feeds into a single ranked view of open-air catalogue listings.",
    since: "2026-12",
  },
  {
    slug: "solo-webcam",
    name: "Solo & Webcam",
    keywords: ["solo", "webcam", "cam"],
    blurb: "A curated shelf uniting solo, webcam and cam listings in one place, with duplicates removed and direct links to each detail page.",
    since: "2026-12",
  },
  {
    slug: "european-picks",
    name: "European Picks",
    keywords: ["european", "british", "french", "german", "italian", "czech"],
    blurb: "A curated regional collection bringing together European catalogue tags including British, French, German, Italian and Czech keywords.",
    since: "2026-12",
  },
  {
    slug: "asian-picks",
    name: "Asian Picks",
    keywords: ["asian", "japanese", "korean", "thai"],
    blurb: "A curated collection combining Asian, Japanese, Korean and Thai catalogue keywords into one deduplicated, popularity-ranked shelf.",
    since: "2026-12",
  },
]);

const BY_SLUG = new Map(COLLECTIONS.map((c) => [c.slug, c]));

export function collectionBySlug(slug = "") {
  return BY_SLUG.get(String(slug || "").trim().toLowerCase()) || null;
}

export function isCollectionSlug(slug = "") {
  return BY_SLUG.has(String(slug || "").trim().toLowerCase());
}

const VALID_ID = /^[A-Za-z0-9]{11}$/;

function addedTimestamp(value) {
  const t = new Date(value || 0).getTime();
  return Number.isNaN(t) ? 0 : t;
}

/**
 * Merge multiple keyword result arrays into one deduplicated list ordered by
 * views descending, then newest `added` date. Never mutates the input arrays.
 */
export function mergeCollectionResults(resultLists = []) {
  const byId = new Map();
  for (const list of resultLists) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (!item || typeof item.id !== "string" || !VALID_ID.test(item.id)) continue;
      const prev = byId.get(item.id);
      if (!prev || (Number(item.views) || 0) > (Number(prev.views) || 0)) {
        byId.set(item.id, { ...item });
      }
    }
  }
  return [...byId.values()].sort((a, b) => {
    const viewsDiff = (Number(b.views) || 0) - (Number(a.views) || 0);
    if (viewsDiff !== 0) return viewsDiff;
    return addedTimestamp(b.added) - addedTimestamp(a.added);
  });
}

/**
 * Fetch a collection's keywords, merge and deduplicate the results, and report
 * whether the merged count sits below MIN_LISTINGS_TO_INDEX.
 */
export async function resolveCollectionPage(collection, options = {}) {
  if (!collection || !Array.isArray(collection.keywords) || collection.keywords.length === 0) {
    return {
      videos: [],
      totalCount: 0,
      totalPages: 1,
      keywords: [],
      countsBelowThreshold: true,
    };
  }
  const page = Math.max(1, Number(options.page) || 1);
  const perPage = Math.max(1, Number(options.perPage) || COLLECTION_PAGE_SIZE);
  const order = options.order || "most-popular";
  const fields = options.fields || "categories";
  const search = options.search || searchVideos;

  const totals = [];
  const lists = await Promise.all(
    collection.keywords.map(async (keyword) => {
      try {
        const data = await search({ query: keyword, page, order, perPage, fields });
        if (Number(data?.total_count) > 0) totals.push(Number(data.total_count));
        return Array.isArray(data?.videos) ? data.videos : [];
      } catch {
        return [];
      }
    }),
  );

  const merged = mergeCollectionResults(lists);
  const reportedTotal = totals.length ? Math.max(merged.length, ...totals) : merged.length;
  return {
    videos: merged,
    totalCount: reportedTotal,
    totalPages: Math.max(1, Math.ceil(reportedTotal / perPage)),
    keywords: [...collection.keywords],
    countsBelowThreshold: reportedTotal < MIN_LISTINGS_TO_INDEX,
  };
}
