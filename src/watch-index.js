// Watch URLs that must survive catalogue rotation and provider outages. Add a
// verified listing here when its URL needs to remain published (for example,
// after a Search Console report). Keep provider metadata as a fallback; live
// data still takes precedence when available. Do not add speculative IDs.
export const PINNED_WATCH_LISTINGS = [
  {
    id: "x5qpFrPD4CZ",
    title: "ADN-639 English Subtitle Ever Since I Embraced My Mother-in-law That Day... Miki Mihama",
    keywords: "japanese, creampie, masturbation, housewives, mature, milf, ADN-639 English Subtitle Ever Since I Embraced My Mother-in-law That Day... Miki Mihama",
    views: 4487328,
    rate: "4.37",
    url: "https://www.eporner.com/video-x5qpFrPD4CZ/adn-639-english-subtitle-ever-since-i-embraced-my-mother-in-law-that-day-miki-mihama/",
    added: "2025-12-25 13:16:56",
    length_sec: 7002,
    length_min: "116:42",
    embed: "https://www.eporner.com/embed/x5qpFrPD4CZ/",
    default_thumb: { src: "https://static-ca-cdn.eporner.com/thumbs/static4/1/15/155/15511246/14_360.jpg", width: 640, height: 360 },
    categories: [
      { name: "Mature", slug: "mature" },
      { name: "Housewives", slug: "housewives" },
      { name: "Masturbation", slug: "masturbation" },
      { name: "Creampie", slug: "creampie" },
      { name: "Japanese", slug: "japanese" },
      { name: "MILF", slug: "milf" },
    ],
  },
];

export function pinnedWatchListing(id) {
  return PINNED_WATCH_LISTINGS.find((video) => video.id === id) || null;
}

/* ── Watch URL segments ──────────────────────────────────────────────────
 * Canonical watch URLs carry the listing title: /watch/<title-slug>-<id>/
 * The 11-character id stays at the end, so the segment parses back to the
 * listing whatever the slug says (and the legacy id-only URL still parses).
 * Titles come from stored/provider metadata; when a title yields no slug
 * the segment is the bare id, exactly the old URL. */

export const WATCH_ID_RE = /^[A-Za-z0-9]{11}$/;
const WATCH_SLUG_MAX = 80;

export function watchTitleSlug(title = "") {
  const raw = String(title || "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  if (raw.length <= WATCH_SLUG_MAX) return raw;
  const cut = raw.slice(0, WATCH_SLUG_MAX);
  const lastHyphen = cut.lastIndexOf("-");
  return (lastHyphen > 40 ? cut.slice(0, lastHyphen) : cut).replace(/-+$/, "");
}

export function watchSlugSegment(id, title = "") {
  const slug = watchTitleSlug(title);
  return slug ? `${slug}-${id}` : String(id || "");
}

export function watchPath(id, title = "") {
  return `/watch/${watchSlugSegment(id, title)}/`;
}

export function watchIdFromSegment(segment = "") {
  const seg = String(segment || "").trim();
  if (WATCH_ID_RE.test(seg)) return seg;
  const match = seg.match(/-([A-Za-z0-9]{11})$/);
  return match ? match[1] : null;
}

const present = (value) => value != null && value !== "" && (!Array.isArray(value) || value.length > 0);
const categoryKey = (category) => String(category?.slug || category?.name || "").toLowerCase();

// Search results and performer snapshots can carry fewer fields than the
// detail endpoint or a pinned listing. Keep known player/thumbnail/date data
// when a later source omits it, while preferring new nonempty values.
export function mergeWatchListing(previous = {}, incoming = {}) {
  const merged = { ...previous };
  for (const [key, value] of Object.entries(incoming || {})) {
    if (!present(value)) continue;
    if (key === "title" && /^(untitled(?: listing)?|video)$/i.test(String(value).trim()) && previous?.title) continue;
    if ((key === "views" || key === "length_sec") && Number(value) === 0 && Number(previous?.[key]) > 0) continue;
    if (key === "categories" && Array.isArray(value)) {
      const byKey = new Map();
      const prior = Array.isArray(previous?.categories) ? previous.categories : [];
      for (const category of [...prior, ...value]) {
        const name = categoryKey(category);
        if (name && typeof category === "object") byKey.set(name, { ...byKey.get(name), ...category });
      }
      merged.categories = [...byKey.values()];
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      merged[key] = mergeWatchListing(previous?.[key] || {}, value);
    } else {
      merged[key] = value;
    }
  }
  return merged;
}
