// Editorial copy and static content shared by the React app and the
// build-time prerenderer (scripts/generate-seo.mjs). Keep this file plain
// JavaScript with no JSX and no Vite-only imports so Node can import it too.
import { filterSafeTopics, isExcludedTopic } from "./moderation.js";

export const SITE = {
  name: "AfterDark",
  tagline: "Video discovery",
  homeTitle: "Adult Video Discovery — Browse by Topic & Sort | AfterDark",
  homeH1: "Adult Video Discovery — Browse by Topic",
  baseUrl: "https://afterdark.hyper.co.ke",
  domain: "afterdark.hyper.co.ke",
  description: "AfterDark is an adults-only video discovery interface: a searchable catalogue of third-party listings with categories, filters and saved links.",
};

// Written site copy. This is the text that a visitor (or a reviewer) sees
// before any API request completes, so it must stand on its own.
export const EDITORIAL = {
  // Benefit first: what a visitor gets, then what the site is.
  lede: "Search millions of listings, narrow them by length or popularity, and jump straight to the source. AfterDark is an independent discovery layer over a third-party catalogue — a faster way to find what you want, updated all day.",
  // Short welcome block, modelled on the "here is what this site is" paragraph
  // large catalogues put near the footer. Written for this site, not copied.
  welcome: {
    heading: "Welcome to AfterDark",
    body: "AfterDark is a browsing layer, not a video host. We index the titles, thumbnails, running times and view counts a third-party provider publishes through its public API, then give you better tools to move through them: search that covers the whole catalogue, sort orders that surface the popular and the newest, length filters for a quick clip or a long feature, and topic hubs that group listings by keyword. Everything you see links back to the original publisher, who owns and controls the file itself. Pick a topic, search for something specific, or start with what is popular right now — and if a listing looks wrong or broken, the report page tells you how to flag it.",
  },
  sections: [
    {
      heading: "What AfterDark is",
      body: "AfterDark is a browsing layer, not a video host. We do not upload, store or re-encode video files. What you browse is a catalogue built from the metadata a third-party provider exposes through its public API: each listing's title, thumbnail, running time, view count and source address. Every card you tap opens either a detail page here or the source listing itself, so the original publisher stays responsible for the file. If a listing is pulled at the source, it stops appearing here on the next refresh.",
    },
    {
      heading: "How the catalogue works",
      body: "Type what you want into the search box and you will see whatever the provider returns for that term, newest or most popular first depending on the sort order you choose. Use the duration filter to narrow to short clips, mid-length scenes or long features. The topic strip is a shortlist of saved keyword searches, each ranked by the provider's own popularity figures when the page was last built. Because everything comes from a live feed, counts move between visits — a term that returns nothing today can be busy tomorrow.",
    },
    {
      heading: "Saved listings stay on your device",
      body: "There is no account, no login and no server-side profile here. Tap the heart on a card and that listing's public metadata is written into your browser's local storage; the Saved page reads it back when you return. Clear your site data, switch browsers or open a private window and your list will be empty. Nothing about what you save is sent to us, and nothing is shared between devices.",
    },
    {
      heading: "Age confirmation and reporting",
      body: "You must be an adult to use this site. The confirmation screen you pass through is a basic notice, not certified age verification. Every listing must involve consenting adults, and topic keywords suggesting otherwise are withheld from the pages we generate. If you find something mislabelled, broken or outside those limits, the report page explains how to flag it; the provider's own removal process handles the underlying file.",
    },
    {
      heading: "How these pages are built — and how to check them",
      body: "Every listing here is metadata about a file that stays with its original publisher: title, thumbnail, running time, view count and source link. AfterDark stores that metadata in its own archive, refreshed hourly, and rebuilds these pages nightly, so counts are labelled by where they came from — stored-archive totals describe what is baked into this site, while provider totals describe the wider catalogue. Topic keywords suggesting minors or non-consensual content are withheld from generated pages, and any listing can be flagged on the report page with its ID so it can be checked against the source.",
    },
  ],
  faq: [
    {
      q: "Do you host the videos?",
      a: "No. AfterDark indexes titles, thumbnails and links that a third-party provider publishes through its API. Pressing Play on a listing's page loads the provider's player right there; the original listing at the source is linked as well.",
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


// The live room API uses the same moderation floor without importing the
// catalogue content into its server function.
export { filterSafeTopics, isExcludedTopic };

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

// Topic depth.
//
// A deploy may spend only so many listing requests, and 108 hubs sharing them
// equally is why every hub stayed one page deep. Depth is now bought where it
// pays: a small head of topics gets a real archive, the long tail stays one
// honest page. The tier is derived from a build-time signal rather than a hand
// list — an explicit list of favourites would go stale, and inventing a ranking
// nobody measured would be worse than a simple rule.
//
// Order of signals:
//   1. the category's own listing count, when the provider reports one;
//   2. failing that, how many stored listings actually mention the topic;
//   3. failing both, alphabetical position (deterministic, so a build with no
//      data still produces the same handful of head topics every time).

const TIER_PAGES = [
  [8, 8], // head: eight pages for the eight most substantial topics
  [24, 4], // strong: four pages for the next sixteen
  [Infinity, 1], // tail: one page, which is still a real page
];

/** Pages of listings a hub may earn: 8 for the head, 4 for strong, 1 for the tail. */
export function hubDepthTier(rank = 0) {
  const index = Math.max(0, Number(rank) - 1) || 0;
  return TIER_PAGES.find(([limit]) => index < limit)[1];
}

/**
 * Rank topics for depth: reported count first, then stored-listing mentions, then name.
 * Returns a new array with `rank` (1-based) and `depthPages` attached.
 */
export function rankTopicsForDepth(topics = [], listings = []) {
  const mentions = new Map();
  for (const v of listings) {
    const haystack = `${v?.keywords || ""} ${v?.title || ""}`.toLowerCase();
    for (const t of topics) {
      const key = String(t?.name || "").toLowerCase();
      if (!key) continue;
      if (haystack.includes(key)) mentions.set(key, (mentions.get(key) || 0) + 1);
    }
  }
  const scored = topics.map((t) => {
    const key = String(t.name || "").toLowerCase();
    return { topic: t, score: Number(t.count) || 0, mentions: mentions.get(key) || 0 };
  });
  scored.sort((a, b) =>
    (b.score - a.score)
    || (b.mentions - a.mentions)
    || String(a.topic.name).localeCompare(String(b.topic.name)));

  return scored.map(({ topic }, i) => ({
    ...topic,
    rank: i + 1,
    depthPages: hubDepthTier(i + 1),
  }));
}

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

// Categories stored on archive/baked listings (kept beside keywords so
// baked listings stay fully usable). Moderation is applied here, at read
// time — the same single rule the live pages use.
const storedCategories = (v) =>
  filterSafeTopics(Array.isArray(v?.categories) ? v.categories : [])
    .map((c) => ({ name: String(c.name), slug: String(c.slug) }));

/**
 * Descriptive alt text for a listing thumbnail/poster: the listing title,
 * with credited performers appended when the row carries them. Built only
 * from supplied metadata — never invented scene description.
 */
export function listingImageAlt(video, fallback = "Listing thumbnail") {
  const title = String(video?.title || "").trim();
  const performers = (Array.isArray(video?.pornstars) ? video.pornstars : [])
    .map((p) => String(typeof p === "string" ? p : p?.name || "").trim())
    .filter(Boolean);
  const base = title || fallback;
  return performers.length ? `${base} — featuring ${performers.join(", ")}` : base;
}

// Build-time homepage data embedded in dist/index.html by scripts/prerender-shell.mjs.
// React reads it on mount so prerendered listings and topics survive JS hydration
// even before the visitor accepts the age gate (fixing the "0 listings" wipeout).
// Catalogue-at-a-glance figures computed at build time from the full stored
// archive pool (not just the 24 baked listings): how much is stored, the
// biggest topics by stored count, and the most-credited performers. Plain
// data; both the prerendered homepage and the hydrated app render the same
// "Ways into the catalogue" section from it.
function normaliseHomeStats(raw) {
  const s = raw && typeof raw === "object" ? raw : {};
  return {
    storedListings: Number(s.storedListings) || 0,
    topicCount: Number(s.topicCount) || 0,
    performerCount: Number(s.performerCount) || 0,
    newestAdded: typeof s.newestAdded === "string" ? s.newestAdded : "",
    topTopics: (Array.isArray(s.topTopics) ? s.topTopics : [])
      .filter((t) => t && t.name && t.slug)
      .map((t) => ({ name: t.name, slug: t.slug, count: Number(t.count) || 0 }))
      .slice(0, 8),
    topPerformers: (Array.isArray(s.topPerformers) ? s.topPerformers : [])
      .filter((p) => p && p.name)
      .map((p) => ({ name: p.name, count: Number(p.count) || 0 }))
      .slice(0, 6),
  };
}

export function initialHomeStats(prerenderData = readPrerenderHomeData()) {
  return normaliseHomeStats(prerenderData?.stats);
}

export function readPrerenderHomeData(root = typeof document !== "undefined" ? document : null) {
  const empty = () => ({ listings: [], topics: [], stats: normaliseHomeStats(null) });
  try {
    const node = root?.getElementById?.("prerender-home-data");
    if (!node?.textContent) return empty();
    const parsed = JSON.parse(node.textContent);
    if (!parsed || typeof parsed !== "object") return empty();
    const listings = Array.isArray(parsed.listings) ? parsed.listings : [];
    const topics = Array.isArray(parsed.topics) ? parsed.topics : [];
    return { listings, topics, stats: normaliseHomeStats(parsed.stats) };
  } catch {
    return empty();
  }
}

function normaliseHomeListing(v) {
  if (!v || typeof v.id !== "string" || !/^[A-Za-z0-9]{11}$/.test(v.id)) return null;
  return {
    id: v.id,
    title: v.title || "Untitled listing",
    keywords: v.keywords || "",
    categories: storedCategories(v),
    added: v.added || "",
    length_min: v.length_min || "",
    length_sec: Number(v.length_sec) || 0,
    views: Number(v.views) || 0,
    rate: v.rate || "",
    url: v.url || "",
    embed: v.embed || "",
    pornstars: Array.isArray(v.pornstars) ? v.pornstars : [],
    quality: v.quality && typeof v.quality === "object" ? v.quality : null,
    // Resolved hosted-playback URL baked at build time (only http(s)
    // survives; the resolver already gated on mediaStatus "hosted").
    mediaUrl: /^https?:\/\//i.test(v.mediaUrl || "") ? v.mediaUrl : "",
    default_thumb: v.default_thumb?.src
      ? { src: v.default_thumb.src }
      : v.thumb
        ? { src: v.thumb }
        : undefined,
  };
}

// The prerendered homepage data is the homepage's build-time source: it is
// what the served HTML already shows (read from the stored archive at build
// time), so hydrating from it keeps React and the static document identical.
// There is no snapshot bundle anymore; a page whose prerender baked nothing
// simply starts empty and fills from the live catalogue.
export function initialHomeListings(prerenderData = readPrerenderHomeData()) {
  const baked = Array.isArray(prerenderData?.listings) ? prerenderData.listings : [];
  return baked.map(normaliseHomeListing).filter(Boolean);
}

export function initialHomeTopics(prerenderData = readPrerenderHomeData()) {
  const baked = Array.isArray(prerenderData?.topics) ? prerenderData.topics : [];
  return baked
    .filter((t) => t && t.slug && t.name)
    .map((t) => ({ id: t.id || t.slug, name: t.name, slug: t.slug, count: Number(t.count) || 0 }));
}

// The /pornstars/ endpoint returns id, name, url, gender, videos and photos —
// no image field of any kind. Performer pictures are therefore derived at
// runtime from video thumbnails tagged with the performer (see
// performers.js), and the stored archive's directory carries the thumbnails
// the sweeper already resolved. Entries with `miss: true` mean the sweep
// tried and found nothing; they are honoured for a while (so the client does
// not repeat a doomed request) but not forever, in case the provider gains a
// usable thumbnail later.
const PERFORMER_MISS_TTL = 1000 * 60 * 60 * 24 * 3;

function normalisePerformerEntry(p) {
  if (!p?.name) return null;
  if (!p.thumb && p.checkedAt && Date.now() - p.checkedAt >= PERFORMER_MISS_TTL) return null;
  return { id: p.id, name: String(p.name), thumb: p.thumb || "", miss: !p.thumb, checkedAt: p.checkedAt || 0 };
}

// Stored-directory performers embedded in the prerendered /performers/
// document (scripts/prerender-shell.mjs). Seeds the SPA directory's first
// paint and its thumbnail cache; absent on any other document.
export function readPrerenderPerformersData(root = typeof document !== "undefined" ? document : null) {
  try {
    const node = root?.getElementById?.("prerender-performers-data");
    if (!node?.textContent) return [];
    const parsed = JSON.parse(node.textContent);
    const rows = Array.isArray(parsed?.performers) ? parsed.performers : [];
    return rows.map(normalisePerformerEntry).filter(Boolean);
  } catch {
    return [];
  }
}

function normaliseBakedProfile(p) {
  if (!p?.name || !Array.isArray(p.listings)) return null;
  const listings = p.listings.map(normaliseHomeListing).filter(Boolean);
  if (!listings.length) return null;
  return {
    id: p.id ?? null,
    name: String(p.name),
    slug: String(p.slug || String(p.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")),
    gender: p.gender || "",
    videos: Number(p.videos) || 0,
    photos: Number(p.photos) || 0,
    url: p.url || "",
    topics: Array.isArray(p.topics) ? p.topics.filter((t) => t && t.name) : [],
    listings,
  };
}

// One stored profile embedded in its prerendered /performers/<slug>/
// document. The SPA profile paints from it before any live request and
// keeps working if the API does not answer; every other profile is
// assembled live from the same matching rules.
export function readPrerenderProfileData(slug = "", root = typeof document !== "undefined" ? document : null) {
  try {
    const node = root?.getElementById?.("prerender-profile-data");
    if (!node?.textContent) return null;
    const profile = normaliseBakedProfile(JSON.parse(node.textContent));
    if (!profile) return null;
    return slug && profile.slug !== slug ? null : profile;
  } catch {
    return null;
  }
}

// Page-1 listings embedded in the prerendered topic hub / curated
// collection document (scripts/generate-seo.mjs). The SPA topic page paints
// from them and keeps them if the live request fails.
export function readPrerenderTopicData(slug = "", root = typeof document !== "undefined" ? document : null) {
  try {
    const node = root?.getElementById?.("prerender-topic-data");
    if (!node?.textContent) return null;
    const parsed = JSON.parse(node.textContent);
    if (slug && parsed?.slug !== slug) return null;
    const listings = (Array.isArray(parsed?.listings) ? parsed.listings : [])
      .map(normaliseHomeListing)
      .filter(Boolean);
    return listings.length ? listings : null;
  } catch {
    return null;
  }
}

// Shown when the directory cannot be reached at all, so the page still has
// topics to browse instead of an empty grid. No performer names are invented.
export const PERFORMER_TOPIC_HINTS = ["Popular performers", "New performers", "Top rated", "Most videos"];

// ---------------------------------------------------------------------------
// Per-topic copy
//
// Every hub used to carry the same two paragraphs, which is exactly what a
// search engine reads as a templated thin page. This writes copy that changes
// with the topic name, the number of listings and the lead listing's own
// figures, so no two hubs read the same.
// ---------------------------------------------------------------------------

/** Compact counts in the site's own style: 2.3M, 89.0k, 842. */
export function formatCount(n = 0) {
  const value = Number(n) || 0;
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

const lowerTopic = (name = "") => String(name).trim().toLowerCase();

/**
 * Build hub copy from what the page actually contains.
 * @param {{name: string, count: number, totalViews?: number, longest?: string, leadTitle?: string, builtISO?: string, oldestAdded?: string, newestAdded?: string}} hub
 * @returns {{intro: string, context: string, tips: string}}
 */
export function topicCopy(hub = {}) {
  const name = String(hub.name || "this topic").trim();
  const topic = lowerTopic(name);
  const count = Number(hub.count) || 0;
  const built = hub.builtISO ? String(hub.builtISO).slice(0, 10) : "";

  if (!count) {
    return {
      intro: `No listings matched “${name}” when this page was last built. Topic hubs are rebuilt on every deployment, and the provider's catalogue shifts constantly, so a quiet hub today can fill up within a week.`,
      context: `You are not stuck waiting: the search on the home page queries the whole catalogue rather than the saved topic list, so it will find ${topic} listings even when this hub cannot.`,
      tips: `Try a broader term, or browse a neighbouring topic from the <a href="/category/">full topic index</a>.`,
    };
  }

  const views = Number(hub.totalViews) || 0;
  const lead = hub.leadTitle ? `“${hub.leadTitle}”` : "";
  const length = hub.longest ? ` The longest on this page runs ${hub.longest}.` : "";
  // Factual differentiation between hubs: when the caller supplies the
  // human-readable span of provider-added dates on this page, say so —
  // two hubs rarely share the same span, and the claim is checkable
  // against the listings' own metadata.
  const oldestAdded = String(hub.oldestAdded || "").trim();
  const newestAdded = String(hub.newestAdded || "").trim();
  const addedRange = oldestAdded && newestAdded
    ? (oldestAdded === newestAdded
      ? ` The listings here were added to the provider catalogue around ${oldestAdded}.`
      : ` The listings here were added to the provider catalogue between ${oldestAdded} and ${newestAdded}.`)
    : "";

  return {
    intro: `This hub collects ${count} ${topic} ${count === 1 ? "listing" : "listings"} — the most-watched results the provider returned for the keyword when the page was built${built ? ` on ${built}` : ""}.${length}${addedRange}${lead ? ` The most-viewed right now is ${lead}.` : ""}`,
    context: views
      ? `Between them these listings carry roughly ${formatCount(views)} views, which is a fair signal of what the ${topic} audience actually watches rather than what ranks highest in a text search. Each card opens a detail page here with the poster, running time, source link and related topics; the file itself stays with the original publisher.`
      : `Each card opens a detail page here with the poster, running time, source link and related topics; the file itself stays with the original publisher.`,
    tips: `Popularity is measured at build time, so the order rotates as new ${topic} listings are added upstream. Want something narrower? Search for a phrase on the home page, or step back to the <a href="/category/">full topic index</a>.`,
  };
}

// ---------------------------------------------------------------------------
// Watch-page copy. A listing page must not be just the provider's title,
// thumbnail and view count repeated back — but the remedy is NOT invented
// descriptions of content we have not verified. This writes original copy
// strictly from metadata the provider actually supplied (title, publish
// date, duration, view count, rating, topics), stating plainly where the
// metadata came from. Any field that is missing is simply left out.
// ---------------------------------------------------------------------------

const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "2025-12-25 13:16:56" -> "25 December 2025"; "" for anything invalid. */
export function formatListingDate(value) {
  const datePart = String(value || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return "";
  const parsed = new Date(`${datePart}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== datePart) return "";
  return `${parsed.getUTCDate()} ${MONTHS[parsed.getUTCMonth()]} ${parsed.getUTCFullYear()}`;
}

/** Exact running time from `length_sec` (preferred) or the `length_min` string. */
export function formatListingDuration(listing = {}) {
  const sec = Math.floor(Number(listing.length_sec) || 0);
  if (sec > 0) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    const s = sec % 60;
    const parts = [];
    if (h) parts.push(`${h}h`);
    if (h || m) parts.push(`${m}m`);
    if (parts.length || s) parts.push(`${s}s`);
    return parts.join(" ");
  }
  const mins = String(listing.length_min || "").trim();
  return /^\d+:\d{2}(:\d{2})?$/.test(mins) ? mins : "";
}

const joinWithAnd = (items = []) => {
  if (items.length < 2) return items[0] || "";
  return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
};

/**
 * Factual, original copy for /watch/<id>/ pages, shared by the static
 * prerenderer and the React detail page so both say the same true things.
 * @param {{title?: string, views?: number, rate?: string, added?: string,
 *          length_sec?: number, length_min?: string, topics?: string[]}} listing
 * @returns {{summary: string, guidance: string}}
 */
export function listingCopy(listing = {}) {
  const title = String(listing.title || "").trim();
  const views = Number(listing.views) || 0;
  const rate = String(listing.rate || "").trim();
  const date = formatListingDate(listing.added);
  const duration = formatListingDuration(listing);
  const topics = (Array.isArray(listing.topics) ? listing.topics : [])
    .map((t) => String(t || "").trim())
    .filter(Boolean)
    .slice(0, 4);

  const facts = [];
  if (date) facts.push(`it was added to the provider catalogue on ${date}`);
  if (duration) facts.push(`it runs ${duration}`);
  if (views > 0) facts.push(`it had recorded ${views.toLocaleString("en-US")} views when this page was built`);
  if (rate) facts.push(`the provider records a rating of ${rate} for it`);

  const summary = `${title ? `“${title}” is` : "This listing is"} in the AfterDark catalogue, indexed from metadata supplied by the Eporner API${facts.length ? ` — ${facts.join(", ")}` : ""}. AfterDark does not host the video file: the title, thumbnail, duration and view count on this page come from the source listing, and pressing Play loads the provider player on the detail page itself. If the title or thumbnail looks mislabelled, report it with the listing ID so it can be checked against the source.`;

  const guidance = topics.length
    ? `It appears under ${joinWithAnd(topics.map((t) => `“${t}”`))}. Use those topic links to browse the same shelves, or the related listings below — each opens its own detail page here, where it plays in-page with the original listing linked too.`
    : "Use the topic and keyword links on this page to browse the same shelves, or the related listings below — each opens its own detail page here, where it plays in-page with the original listing linked too.";

  return { summary, guidance };
}

// Clean general-audience default fallbacks when no populated hubs exist yet,
// so internal links never leak onto explicit/low-signal alphabetical entries.
const CLEAN_DEFAULT_RELATED = [
  "amateur", "milf", "asian", "latina", "lesbian", "blonde", "brunette", "hd",
  "mature", "homemade", "couple", "solo", "japanese", "ebony", "bbw", "retro",
];

// Semantic neighbour map for internal linking between topic hubs. When populated
// hubs exist, internal links prefer populated targets first so external backlink
// equity flows directly into indexable pages instead of leaking onto empty hubs.
const TOPIC_AFFINITIES = {
  amateur: ["homemade", "wife", "milf", "latina", "blonde", "brunette", "asian", "mature"],
  homemade: ["amateur", "wife", "milf", "latina", "couple", "brunette", "mature", "asian"],
  wife: ["amateur", "homemade", "milf", "mature", "couple", "brunette", "latina", "bbw"],
  milf: ["mature", "wife", "amateur", "latina", "brunette", "blonde", "bbw", "homemade"],
  mature: ["milf", "wife", "amateur", "granny", "bbw", "brunette", "latina", "homemade"],
  asian: ["japanese", "korean", "thai", "latina", "amateur", "hd", "petite", "brunette"],
  japanese: ["asian", "korean", "thai", "amateur", "hd", "solo", "petite", "lesbian"],
  korean: ["asian", "japanese", "thai", "amateur", "hd", "brunette", "petite", "latina"],
  thai: ["asian", "japanese", "korean", "latina", "amateur", "brunette", "massage", "hd"],
  latina: ["spanish", "brazilian", "mexican", "milf", "amateur", "brunette", "asian", "ebony"],
  ebony: ["interracial", "latina", "bbw", "amateur", "milf", "mature", "brunette", "lesbian"],
  bbw: ["chubby", "fat", "milf", "mature", "amateur", "ebony", "latina", "brunette"],
  chubby: ["bbw", "fat", "milf", "mature", "amateur", "latina", "brunette", "ebony"],
  lesbian: ["solo", "masturbation", "female-orgasm", "amateur", "latina", "blonde", "brunette", "massage"],
  solo: ["masturbation", "female-orgasm", "webcam", "cam", "lesbian", "amateur", "petite", "brunette"],
  blonde: ["brunette", "redhead", "milf", "amateur", "latina", "petite", "big-tits", "lesbian"],
  brunette: ["blonde", "redhead", "latina", "milf", "amateur", "ebony", "asian", "lesbian"],
  redhead: ["blonde", "brunette", "amateur", "milf", "lesbian", "petite", "vintage", "naturals"],
  couple: ["threesome", "swinging", "amateur", "homemade", "massage", "milf", "latina", "lesbian"],
  threesome: ["couple", "swinging", "group", "amateur", "lesbian", "milf", "latina", "hardcore"],
  hd: ["amateur", "milf", "latina", "asian", "lesbian", "brunette", "blonde", "big-tits"],
  anal: ["hardcore", "deep-throat", "double-penetration", "rough", "amateur", "milf", "latina", "lesbian"],
  outdoor: ["public", "beach", "amateur", "latina", "blonde", "brunette", "couple", "hardcore"],
  retro: ["vintage", "classic", "mature", "blonde", "brunette", "european", "amateur", "lesbian"],
  vintage: ["retro", "classic", "mature", "blonde", "brunette", "european", "amateur", "lesbian"],
  webcam: ["cam", "solo", "amateur", "latina", "asian", "petite", "blonde", "brunette"],
  cam: ["webcam", "solo", "amateur", "latina", "asian", "petite", "blonde", "brunette"],
  "big-tits": ["huge-tits", "naturals", "milf", "latina", "blonde", "brunette", "amateur", "bbw"],
  tattooed: ["piercing", "amateur", "latina", "brunette", "lesbian", "milf", "hardcore", "shaved"],
};

/**
 * Pick up to `limit` related topic hubs for internal linking.
 * When `populatedSlugs` is provided and non-empty, prefers populated targets
 * first so link equity flows directly to indexable hubs.
 */
export function relatedTopicsFor(currentSlug = "", allTopics = [], populatedSlugs = null, limit = 8) {
  const current = String(currentSlug || "").toLowerCase().trim();
  const pool = (Array.isArray(allTopics) ? allTopics : []).filter((t) => {
    const s = String(t?.slug || "").toLowerCase().trim();
    return s && s !== current;
  });
  if (!pool.length || limit <= 0) return [];

  const bySlug = new Map(pool.map((t) => [String(t.slug).toLowerCase(), t]));
  const affinities = TOPIC_AFFINITIES[current] || [];
  const populatedSet = populatedSlugs instanceof Set ? populatedSlugs : new Set(populatedSlugs || []);
  const hasPopulated = populatedSet.size > 0;

  const picked = [];
  const used = new Set();

  const add = (topic) => {
    if (!topic) return;
    const key = String(topic.slug).toLowerCase();
    if (used.has(key)) return;
    if (hasPopulated && !populatedSet.has(key)) return;
    used.add(key);
    picked.push(topic);
  };

  // 1) Semantically related neighbours first.
  for (const slug of affinities) {
    if (picked.length >= limit) break;
    add(bySlug.get(slug));
  }

  // 2) When no populated-hub restriction is active, prefer clean general-audience
  //    fallbacks before any remaining alphabetical topics.
  if (!hasPopulated && picked.length < limit) {
    for (const slug of CLEAN_DEFAULT_RELATED) {
      if (picked.length >= limit) break;
      add(bySlug.get(slug));
    }
  }

  // 3) Any remaining populated hubs (highest count first) or pool topics.
  if (picked.length < limit) {
    const ranked = [...pool].sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0));
    for (const t of ranked) {
      if (picked.length >= limit) break;
      add(t);
    }
  }

  return picked.slice(0, limit);
}
