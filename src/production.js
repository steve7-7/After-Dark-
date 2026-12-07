// Production classification: Professional vs Homemade.
//
// The search API has no production parameter — its parameters are only query,
// per_page, page, order, gay, lq, min_duration, max_duration, added_after,
// added_before, thumbsize, thumbs, fields, lang and format. What it does give,
// with `fields=categories`, is each video's structured category list, which
// contains `Homemade` (slug "homemade") and `Pornstar` (slug "pornstar").
//
// So production is read from those tags in a fixed order of precedence, and
// anything that cannot be established says so rather than being guessed. That
// matters: a title like "amateur couple" is not proof of anything, so titles are
// only used as a last-resort signal when the categories are absent entirely.

const PRODUCTION = { ALL: "all", PROFESSIONAL: "professional", HOMEMADE: "homemade" };

export { PRODUCTION };

export const PRODUCTION_OPTIONS = [
  { value: PRODUCTION.ALL, label: "All", hint: "Every listing" },
  { value: PRODUCTION.PROFESSIONAL, label: "Professional", hint: "Marked Pornstar by the provider" },
  { value: PRODUCTION.HOMEMADE, label: "Homemade", hint: "Marked Homemade or Amateur" },
];

// Studio releases carry a Pornstar credit. Homemade/Amateur are user-upload tags.
const HOME_SLUGS = new Set(["homemade", "amateur"]);
const PRO_SLUGS = new Set(["pornstar"]);

const slugsOf = (video) =>
  new Set((Array.isArray(video?.categories) ? video.categories : [])
    .map((c) => String(c?.slug || c?.name || "").toLowerCase().trim())
    .filter(Boolean));

const wordsInKeywords = (video) =>
  String(video?.keywords || "").toLowerCase().split(",").map((k) => k.trim()).filter(Boolean);

/**
 * Classify a listing's production.
 * @param {object} video a search result row requested with fields=categories
 * @returns {"professional"|"homemade"|"unknown"}
 */
export function productionOf(video) {
  const slugs = slugsOf(video);
  const hasCategories = slugs.size > 0;

  // 1. An explicit provider tag wins.
  if ([...HOME_SLUGS].some((s) => slugs.has(s))) return PRODUCTION.HOMEMADE;
  if ([...PRO_SLUGS].some((s) => slugs.has(s))) return PRODUCTION.PROFESSIONAL;

  // 2. With no usable categories, fall back to the keyword list — still the
  //    provider's own metadata, just less structured.
  const keywords = wordsInKeywords(video);
  if (keywords.some((k) => HOME_SLUGS.has(k))) return PRODUCTION.HOMEMADE;

  // 3. Anything else is unclassified. Never claim "professional" by default:
  //    that would misdescribe user uploads.
  return hasCategories ? "unknown" : "unknown";
}

/** True when a row should be shown for the selected production filter. */
export function matchesProduction(video, wanted) {
  if (!wanted || wanted === PRODUCTION.ALL) return true;
  return productionOf(video) === wanted;
}

/** Count how a page of results splits by production, for honest UI copy. */
export function productionBreakdown(videos = []) {
  const out = { professional: 0, homemade: 0, unknown: 0 };
  for (const v of videos) out[productionOf(v)] += 1;
  return out;
}
