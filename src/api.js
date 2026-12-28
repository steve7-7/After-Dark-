// GitHub Pages build calls the provider's API directly from the browser —
// it sends `access-control-allow-origin: *`, so no server-side proxy is needed.
// (api/catalogue.js remains for local preview parity, but nothing in the app uses it.)
const API_BASE = "https://www.eporner.com/api/v2";

// Short-lived in-memory cache: the same search/category/detail request is
// often repeated within a visit (back/forward navigation, remounts, retry
// buttons, the related-listings strip re-asking for page 1). Caching the
// parsed response for a few minutes — and deduping identical in-flight
// requests — keeps those repeats off the provider without ever serving
// stale data across visits. Failures are never cached.
const CACHE_TTL_MS = 5 * 60 * 1000;
const CACHE_MAX_ENTRIES = 120;
const responseCache = new Map(); // url -> { at, promise }

export function clearApiCache() {
  responseCache.clear();
}

async function get(path, params = {}) {
  const query = new URLSearchParams({ format: "json" });
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    query.set(key, String(value));
  }
  const url = `${API_BASE}${path}?${query.toString()}`;
  const cached = responseCache.get(url);
  if (cached && Date.now() - cached.at < CACHE_TTL_MS) return cached.promise;
  const promise = fetchJson(url).catch((error) => {
    // A failed request must not poison the cache: the next caller retries.
    if (responseCache.get(url)?.promise === promise) responseCache.delete(url);
    throw error;
  });
  responseCache.set(url, { at: Date.now(), promise });
  while (responseCache.size > CACHE_MAX_ENTRIES) {
    responseCache.delete(responseCache.keys().next().value);
  }
  return promise;
}

async function fetchJson(url) {
  let response;
  try {
    response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
  } catch (error) {
    if (error.name === "TimeoutError") throw new Error("The catalogue took too long to respond. Please try again.");
    if (error.name === "AbortError") throw new Error("The request was cancelled.");
    throw new Error("Could not connect to the catalogue. Check your connection and try again.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 429) throw new Error("Too many requests. Please wait a moment and try again.");
    throw new Error(data?.error || `The catalogue returned an error (${response.status}).`);
  }
  if (!data || typeof data !== "object") throw new Error("The catalogue returned an unreadable response. Please try again.");
  return data;
}

export function searchVideos({ query = "all", page = 1, perPage = 24, order = "latest", minLength, maxLength, fields = "categories", thumbsize = "medium" } = {}) {
  return get("/video/search/", {
    query: query.trim() || "all", page, per_page: perPage, order,
    thumbs: "default", thumbsize, min_length: minLength, max_length: maxLength,
    // categories power the Professional/Homemade filter; callers can override.
    fields,
  });
}

export function getCategories() {
  return get("/categories/");
}

export async function getVideoById(id) {
  if (!/^[A-Za-z0-9]{11}$/.test(id)) throw new Error("That video link is not valid.");
  const data = await get("/video/id/", {
    id, thumbs: "default", thumbsize: "big",
    fields: "categories,pornstars,quality",
  });
  if (Array.isArray(data)) return data[0] || null;
  if (Array.isArray(data.videos)) return data.videos[0] || null;
  return data.video || data || null;
}

export function getPerformers({ page = 1, perPage = 60 } = {}) {
  return get("/pornstars/", { page, per_page: perPage });
}
