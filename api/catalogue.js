const API_BASE = "https://www.eporner.com/api/v2";

const ACTIONS = {
  search: {
    path: "/video/search/",
    allowed: ["query", "page", "per_page", "order", "gay", "lq", "min_length", "max_length", "added_after", "added_before", "thumbsize", "thumbs", "fields", "lang", "format"],
    cache: "public, s-maxage=45, stale-while-revalidate=180",
  },
  categories: {
    path: "/categories/",
    allowed: ["format"],
    cache: "public, s-maxage=3600, stale-while-revalidate=86400",
  },
  video: {
    path: "/video/id/",
    allowed: ["id", "thumbsize", "thumbs", "fields", "lang", "format"],
    cache: "public, s-maxage=300, stale-while-revalidate=1800",
  },
  performers: {
    path: "/pornstars/",
    allowed: ["page", "per_page", "format"],
    cache: "public, s-maxage=900, stale-while-revalidate=3600",
  },
};

const json = (res, status, body) => {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.end(JSON.stringify(body));
};

function validId(value) {
  return typeof value === "string" && /^[A-Za-z0-9]{11}$/.test(value);
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return json(res, 405, { error: "Method not allowed." });
  }

  const action = String(req.query.action || "");
  const config = ACTIONS[action];
  if (!config) return json(res, 400, { error: "Unknown catalogue action." });

  const params = new URLSearchParams();
  for (const key of config.allowed) {
    const raw = req.query[key];
    if (raw === undefined) continue;
    const value = Array.isArray(raw) ? raw[0] : raw;
    if (typeof value !== "string" || value.length > 300) {
      return json(res, 400, { error: `Invalid parameter: ${key}` });
    }
    params.set(key, value);
  }

  if (action === "video" && !validId(params.get("id"))) {
    return json(res, 400, { error: "A valid 11-character video ID is required." });
  }
  if (action === "search") {
    const page = Number(params.get("page") || 1);
    const perPage = Number(params.get("per_page") || 24);
    if (!Number.isInteger(page) || page < 1 || page > 10000 ||
        !Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
      return json(res, 400, { error: "Invalid pagination values." });
    }
    params.set("page", String(page));
    params.set("per_page", String(perPage));
    const orders = ["latest", "longest", "shortest", "top-rated", "most-popular", "top-weekly", "top-monthly"];
    if (params.has("order") && !orders.includes(params.get("order"))) {
      return json(res, 400, { error: "Unsupported sort order." });
    }
  }
  if (action === "performers") {
    const page = Number(params.get("page") || 1);
    const perPage = Number(params.get("per_page") || 36);
    if (!Number.isInteger(page) || page < 1 || page > 10000 ||
        !Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
      return json(res, 400, { error: "Invalid pagination values." });
    }
    params.set("page", String(page));
    params.set("per_page", String(perPage));
  }

  params.set("format", "json");
  const url = `${API_BASE}${config.path}?${params.toString()}`;
  try {
    const upstream = await fetch(url, { headers: { Accept: "application/json" }, signal: AbortSignal.timeout(12000) });
    if (!upstream.ok) {
      return json(res, upstream.status === 503 ? 503 : 502, {
        error: upstream.status === 503 ? "The catalogue provider is temporarily unavailable." : "The catalogue provider returned an error."
      });
    }
    const payload = await upstream.json();
    res.setHeader("Cache-Control", config.cache);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Vary", "Accept-Encoding");
    return json(res, 200, payload);
  } catch (error) {
    return json(res, 504, { error: error.name === "TimeoutError" ? "The catalogue request timed out." : "Could not reach the catalogue provider." });
  }
};
