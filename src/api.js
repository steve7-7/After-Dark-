// GitHub Pages build calls the provider's API directly from the browser —
// it sends `access-control-allow-origin: *`, so no server-side proxy is needed.
// (api/catalogue.js remains for local preview parity, but nothing in the app uses it.)
const API_BASE = "https://www.eporner.com/api/v2";

async function get(path, params = {}) {
  const query = new URLSearchParams({ format: "json" });
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    query.set(key, String(value));
  }
  const response = await fetch(`${API_BASE}${path}?${query.toString()}`, {
    headers: { Accept: "application/json" },
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
}

export function searchVideos({ query = "all", page = 1, perPage = 24, order = "most-popular" } = {}) {
  return get("/video/search/", {
    query: query.trim() || "all", page, per_page: perPage, order,
    thumbs: "default", thumbsize: "medium",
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

export function getPerformers({ page = 1, perPage = 36 } = {}) {
  return get("/pornstars/", { page, per_page: perPage });
}
