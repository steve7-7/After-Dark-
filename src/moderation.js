// ---------------------------------------------------------------------------
// Topic moderation
//
// The provider's category list includes themes that put the whole site at risk:
// family-role scenarios, school/age-adjacent framing, and synthetic porn whose
// participants cannot be verified as consenting adults. Ad networks (PopAds
// rejected this site) and Google SafeSearch both treat those as disqualifying,
// so no hub page is generated for them. Matching is on normalised tokens, so
// "Step-Sister", "stepSister" and "stepsister" all collapse to one term.
// This is a safety floor, not a legal opinion: it removes the categories most
// likely to be rejected, and every listing must still involve consenting adults.
// ---------------------------------------------------------------------------
// Whole-word terms only: "mom" must not block "momentum" or "comedy".
const BLOCKED_TOPIC_WORDS = new Set([
  // Age ambiguity or school framing
  "teen", "teens", "young", "underage", "loli", "lolita", "lolicon", "shota",
  "child", "children", "kid", "kids", "minor", "minors", "preteen", "toddler",
  "schoolgirl", "school", "student", "students", "schoolmate", "junior",
  "freshman", "cheerleader", "babysitter", "uniformed school",
  // Family roles (also caught as substrings below, e.g. "stepmom")
  "incest", "step", "stepmom", "stepsis", "stepsis", "stepbrother", "stepdad",
  "stepsister", "stepmother", "stepfather", "stepsiblings", "mom", "mother",
  "daughter", "son", "sister", "brother", "father", "aunt", "uncle", "cousin",
  "family", "taboo",
  // Non-consent and harm themes
  "rape", "forced", "drugged", "sleeping", "unconscious", "abuse", "violent",
  "torture", "beast", "animal", "zoo", "bestiality",
  // Synthetic or unverifiable participants
  "ai", "deepfake", "fake", "generated",
  // Format/quality buckets that would only create near-duplicate pages
  "uncategorized", "60fps", "pornstar",
]);

// Phrases and hyphenated slugs that contain a blocked word but are checked as
// whole strings (so "hd-1080p" and "pregnant" are decided deliberately).
const BLOCKED_TOPIC_PHRASES = [
  "hd 1080p", "hd sex", "hq porn", "4k porn", "hd 4k", "hd 720p",
  "pregnant", "pregnancy", "preggo",
];

const BLOCKED_SUBSTRINGS = ["stepsister", "stepmom", "stepdads", "stepbro", "steps"];

const normaliseTopic = (value = "") =>
  String(value).toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** True when a provider category should not become a public hub page. */
export function isExcludedTopic(slug = "", name = "") {
  const haystack = `${normaliseTopic(slug)} ${normaliseTopic(name)}`.trim();
  if (!haystack) return true;
  const words = haystack.split(/\s+/);
  if (words.some((w) => BLOCKED_TOPIC_WORDS.has(w))) return true;
  if (BLOCKED_TOPIC_PHRASES.some((p) => haystack.includes(p))) return true;
  if (BLOCKED_SUBSTRINGS.some((p) => haystack.replace(/\s+/g, "").includes(p))) return true;
  return false;
}

/** Filter any category list (live, snapshot or fallback) down to safe hubs. */
export function filterSafeTopics(categories = []) {
  return categories.filter((c) => c && c.name && !isExcludedTopic(c.slug || c.name, c.name));
}
