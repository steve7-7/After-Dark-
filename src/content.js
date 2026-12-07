// Editorial copy and static content shared by the React app and the
// build-time prerenderer (scripts/generate-seo.mjs). Keep this file plain
// JavaScript with no JSX and no Vite-only imports so Node can import it too.
import snapshot from "./snapshot.js";

export const SITE = {
  name: "AfterDark",
  tagline: "Video discovery",
  baseUrl: "https://afterdark.hyper.co.ke",
  domain: "afterdark.hyper.co.ke",
  description: "AfterDark is an adults-only video discovery interface: a searchable catalogue of third-party listings with categories, filters and saved links.",
};

// Written site copy. This is the text that a visitor (or a reviewer) sees
// before any API request completes, so it must stand on its own.
export const EDITORIAL = {
  lede: "AfterDark is an independent discovery interface for an adults-only video catalogue. Search it, filter it by length or popularity, and open any listing on the provider's own page.",
  sections: [
    {
      heading: "What AfterDark is",
      body: "AfterDark is a browsing front end, not a video host. We do not upload, store or re-encode video files. What we publish is a catalogue built from the metadata a third-party provider exposes through its public API: the title of a listing, its thumbnail, its running time, its view count and its source URL. Every card you see links either to a detail page on this site or straight to the source listing, so the original publisher remains responsible for the file itself. If a listing is removed at the source, it stops appearing here on the next refresh.",
    },
    {
      heading: "How the catalogue works",
      body: "The search box sends your term to the provider and renders whatever comes back, newest or most popular first, depending on the sort order you pick. The duration filter narrows results to short clips, mid-length scenes or long features. The category strip above the grid is a set of keyword hubs: each one is a saved search for a topic name, ranked by the provider's own popularity figures when the page was last built. Because the catalogue is generated from a live feed, page counts and result totals change between visits, and a search that returns nothing one day can be busy the next.",
    },
    {
      heading: "Saved listings stay on your device",
      body: "There is no account, no login and no server-side profile here. Tapping the heart on a card writes that listing's public metadata into your browser's local storage, and the Saved page reads it back. Clearing site data, switching browsers or using a private window will empty the list. Nothing about what you save is sent to us, and nothing is shared between devices.",
    },
    {
      heading: "Age confirmation and reporting",
      body: "This site is intended for adults only, and the confirmation screen you pass through is a basic notice rather than certified age verification. All listings must involve consenting adults, and we exclude topic keywords that would suggest otherwise from the pages we generate. If something is mislabelled, broken or outside those limits, the report page explains how to flag it; the provider's own removal process handles the underlying file.",
    },
  ],
  faq: [
    {
      q: "Do you host the videos?",
      a: "No. AfterDark indexes titles, thumbnails and links that a third-party provider publishes through its API. Playback happens in the provider's player, embedded or opened at the source page.",
    },
    {
      q: "Why do some searches come back empty?",
      a: "The catalogue reflects whatever the provider returns for that term at that moment. Niche phrases, misspellings and very new topics often have no matches yet. Clearing the search box returns you to the general catalogue.",
    },
    {
      q: "How often is the catalogue refreshed?",
      a: "Grid results are fetched when you search or page through, usually within a minute of the provider's own update. The static topic hubs are rebuilt with each deployment of the site.",
    },
    {
      q: "Is my saved list private?",
      a: "It never leaves your browser. Saved listings are stored locally on the device you used, and no account data is transmitted to us or to the provider through this feature.",
    },
  ],
};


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

// Topic keywords used when the provider's category endpoint is unreachable,
// and the floor for the /category/ index. These are search terms, not a claim
// about a verified category taxonomy. Terms that would suggest minors,
// coercion or illegal acts are deliberately absent, and slugs are deduped.
const TOPIC_KEYWORDS = [
  "Amateur", "Anal", "Asian", "Ass", "BBW", "Beach", "Big Ass", "Big Cock",
  "Big Tits", "Bisexual", "Black", "Blonde", "Blowjob", "Bondage", "Brazilian",
  "British", "Brunette", "Bukkake", "Cam", "Cartoon", "Casting", "Celebrity",
  "Cheating", "Chubby", "Classic", "Compilation", "Couple", "Creampie",
  "Cumshot", "Czech", "Deep Throat", "Doctor", "Doggy Style", "Double Penetration",
  "Ebony", "European", "Exhibitionist", "Facial", "Fat", "Feet", "Female Orgasm",
  "Fetish", "Fisting", "French", "Gangbang", "German", "Girlfriend", "Glasses",
  "Granny", "Group", "Gym", "Handjob", "Hardcore", "HD", "Heels", "Homemade",
  "Huge Tits", "Indian", "Interracial", "Italian", "Japanese", "Korean", "Latina",
  "Lesbian", "Lingerie", "Long Hair", "Massage", "Masturbation", "Mature",
  "Medical", "Mexican", "MILF", "Missionary", "Naturals", "Nipples", "Office",
  "Outdoor", "Panties", "Party", "Petite", "Piercing", "POV", "Public", "Redhead",
  "Retro", "Rimjob", "Rough", "Russian", "Secretary", "Sex Toys", "Shaved",
  "Skinny", "Small Tits", "Solo", "Spanish", "Squirt", "Stockings", "Strip",
  "Swinging", "Tattooed", "Thai", "Threesome", "Toys", "Uniform", "Vintage",
  "Webcam", "Wife", "Yoga",
];

const slugify = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

export const FALLBACK_CATEGORIES = [...new Set(TOPIC_KEYWORDS)]
  .map((name) => ({ id: `fallback-${slugify(name)}`, name, slug: slugify(name) }))
  .filter((c) => c.slug);

/** Group a topic list by first letter, for the /category/ index. */
export function groupTopicsByLetter(topics = []) {
  const sorted = [...topics].sort((a, b) => String(a.name).localeCompare(String(b.name)));
  const groups = new Map();
  for (const t of sorted) {
    const letter = String(t.name)[0].toUpperCase();
    if (!groups.has(letter)) groups.set(letter, []);
    groups.get(letter).push(t);
  }
  return [...groups.entries()];
}

// Listings captured at build time by scripts/fetch-content.mjs. Rendered when
// the live request fails, so the page never degrades into an empty grid.
export const SNAPSHOT = snapshot;

export const snapshotListings = (SNAPSHOT.listings || [])
  .filter((v) => v && typeof v.id === "string" && /^[A-Za-z0-9]{11}$/.test(v.id))
  .map((v) => ({
    id: v.id,
    title: v.title || "Untitled listing",
    keywords: v.keywords || "",
    added: v.added || "",
    length_min: v.length_min || "",
    views: Number(v.views) || 0,
    rate: v.rate || "",
    url: v.url || "",
    default_thumb: v.thumb ? { src: v.thumb } : undefined,
  }));

export const snapshotCategories = (SNAPSHOT.categories || [])
  .filter((c) => c && c.slug && c.name)
  .map((c) => ({ id: c.slug, name: c.name, slug: c.slug }));

// The /pornstars/ endpoint returns id, name, url, gender, videos and photos —
// no image field of any kind. Performer pictures are therefore derived at
// runtime from video thumbnails tagged with the performer (see
// performers.js), and the build-time snapshot stores those thumbnails here.
// Entries with `miss: true` mean the build tried and found nothing; they are
// honoured for a while (so the client does not repeat a doomed request) but not
// forever, in case the provider gains a usable thumbnail later.
const PERFORMER_MISS_TTL = 1000 * 60 * 60 * 24 * 3;

export const snapshotPerformers = (SNAPSHOT.performers || [])
  .filter((p) => p && p.name)
  .filter((p) => (p.thumb ? true : !p.checkedAt || Date.now() - p.checkedAt < PERFORMER_MISS_TTL))
  .map((p) => ({ id: p.id, name: p.name, thumb: p.thumb || "", miss: !p.thumb, checkedAt: p.checkedAt || 0 }));

// Shown when the directory cannot be reached at all, so the page still has
// topics to browse instead of an empty grid. No performer names are invented.
export const PERFORMER_TOPIC_HINTS = ["Popular performers", "New performers", "Top rated", "Most videos"];
