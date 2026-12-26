// Topic page: /category/<slug>/ rendered by the app.
//
// The same URL is also a static document written at build time
// (scripts/generate-seo.mjs), which is what a crawler or a no-JS visitor sees.
// This component is what a reader gets: it takes over after hydration and pages
// through the topic with the live catalogue, so a topic is a real destination
// instead of a keyword search on the home page.
//
// The first page comes from the prerendered hub document's embedded
// listings (instant paint, and it works when the provider is unreachable);
// the live request replaces it.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Search } from "lucide-react";
import VideoCard from "./VideoCard";
import ListingCreatives from "./ListingCreatives";
import { searchVideos } from "./api";
import { DEFAULT_SORT, SORTS } from "./sorts";
import { SITE, FALLBACK_CATEGORIES, formatCount, topicCopy, relatedTopicsFor, formatListingDate, initialHomeListings, initialHomeTopics, readPrerenderTopicData } from "./content";
import { collectionBySlug, resolveCollectionPage, mergeCollectionResults } from "./collections";
import { matchesProduction, PRODUCTION, PRODUCTION_OPTIONS } from "./production";

const PAGE_SIZE = 60;

const compact = (n = 0) => Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

/** Turn a slug back into the label the catalogue searches for. */
export function nameFromTopicSlug(slug = "") {
  const clean = String(slug).trim().toLowerCase();
  if (!clean) return "";
  const col = collectionBySlug(clean);
  if (col?.name) return col.name;
  const known = [...initialHomeTopics(), ...FALLBACK_CATEGORIES]
    .find((c) => String(c.slug || "").toLowerCase() === clean);
  if (known?.name) return known.name;
  return clean.split("-").filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Prerendered listings whose own keywords or title mention the topic. */
function bakedListingsFor(pool, name) {
  const needle = String(name).toLowerCase();
  if (!needle) return [];
  return pool.filter((v) => `${v.keywords || ""} ${v.title || ""}`.toLowerCase().includes(needle));
}

/** Prerendered listings matching any keyword in a curated collection. */
function bakedListingsForCollection(pool, collection) {
  if (!collection?.keywords?.length) return [];
  const matched = pool.filter((v) => {
    const haystack = `${v.keywords || ""} ${v.title || ""}`.toLowerCase();
    return collection.keywords.some((kw) => haystack.includes(kw));
  });
  return mergeCollectionResults([matched]);
}

export default function TopicPage({ slug, savedIds = [], toggleSave = () => {}, ageOk = false }) {
  const collection = useMemo(() => collectionBySlug(slug), [slug]);
  const topicName = useMemo(() => nameFromTopicSlug(slug), [slug]);
  const baked = useMemo(() => {
    // The hub document this page hydrated from already carries its page-1
    // listings; use them as-is. On client-side arrivals there is no embed,
    // so fall back to filtering the prerendered homepage pool.
    const embedded = readPrerenderTopicData(slug);
    if (embedded?.length) return embedded;
    const pool = initialHomeListings();
    return collection ? bakedListingsForCollection(pool, collection) : bakedListingsFor(pool, topicName);
  }, [collection, topicName, slug]);

  // A shared link may carry ?page=N; start there rather than on page 1.
  const startPage = (() => {
    if (typeof window === "undefined") return 1;
    const value = Number(new URLSearchParams(window.location.search).get("page"));
    return Number.isInteger(value) && value > 1 ? value : 1;
  })();

  const [videos, setVideos] = useState(baked);
  const [page, setPage] = useState(startPage);
  const [totalPages, setTotalPages] = useState(1);
  const [totalCount, setTotalCount] = useState(baked.length);
  const [order, setOrder] = useState(DEFAULT_SORT);
  const [production, setProduction] = useState(PRODUCTION.ALL);
  const [loading, setLoading] = useState(baked.length === 0);
  const [error, setError] = useState("");
  const [stale, setStale] = useState(false);
  const [retry, setRetry] = useState(0);
  const requestId = useRef(0);
  const seen = useRef(new Set());

  const bakedTopics = useMemo(() => initialHomeTopics(), []);
  const category = useMemo(
    () => [...bakedTopics, ...FALLBACK_CATEGORIES]
      .find((c) => String(c.slug || "").toLowerCase() === String(slug).toLowerCase()) || null,
    [slug, bakedTopics],
  );

  // Every page change is a real history entry, so back/forward and shared links
  // land on the same page of the same topic.
  useEffect(() => {
    const previous = document.title;
    const title = `${topicName} listings — AfterDark`;
    document.title = title;
    if (typeof document === "undefined") return () => { document.title = previous; };
    // Keep canonical, meta description and the five core OG tags in sync
    // for client-side arrivals (the static document already carries them;
    // nodes are created if this route was reached via the SPA shell).
    // Canonical always points at the page-1 hub URL, including while paging.
    const descriptionText = `${topicName} listings on AfterDark: live catalogue results, refreshed as you page. Adults only, 18+.`;
    const canonicalUrl = `${SITE.baseUrl}/category/${String(slug).toLowerCase()}/`;
    const changes = [];
    const update = (selector, attribute, value) => {
      let node = document.head.querySelector(selector);
      const created = !node;
      if (!node) {
        node = document.createElement(selector.startsWith("link") ? "link" : "meta");
        const match = selector.match(/\[(name|property|rel)="([^"]+)"/);
        if (match) node.setAttribute(match[1], match[2]);
        document.head.appendChild(node);
      }
      changes.push({ node, attribute, old: node.getAttribute(attribute), created });
      node.setAttribute(attribute, value);
    };
    update('link[rel="canonical"]', "href", canonicalUrl);
    update('meta[name="description"]', "content", descriptionText);
    update('meta[property="og:title"]', "content", title);
    update('meta[property="og:description"]', "content", descriptionText);
    update('meta[property="og:url"]', "content", canonicalUrl);
    update('meta[property="og:type"]', "content", "website");
    update('meta[property="og:image"]', "content", `${SITE.baseUrl}/og-cover.jpg`);
    return () => {
      document.title = previous;
      changes.forEach(({ node, attribute, old, created }) => {
        if (created) node.remove();
        else if (old == null) node.removeAttribute(attribute);
        else node.setAttribute(attribute, old);
      });
    };
  }, [topicName, slug]);

  // Robots parity for client-side arrivals: while loading, the document's
  // own directive stands (the static hub already says index/noindex
  // correctly); once results settle, an empty hub says noindex,follow and
  // a populated one index,follow — mirroring the static thin-page rule.
  useEffect(() => {
    if (typeof document === "undefined" || loading) return undefined;
    let node = document.head.querySelector('meta[name="robots"]');
    const created = !node;
    if (!node) {
      node = document.createElement("meta");
      node.setAttribute("name", "robots");
      document.head.appendChild(node);
    }
    const previous = node.getAttribute("content");
    node.setAttribute("content", videos.length > 0 ? "index,follow" : "noindex,follow");
    return () => {
      if (created) node.remove();
      else if (previous == null) node.removeAttribute("content");
      else node.setAttribute("content", previous);
    };
  }, [loading, videos.length]);

  async function fetchPage(nextPage, { append = false } = {}) {
    const id = ++requestId.current;
    if (!append) setLoading(true);
    setError("");
    try {
      if (collection) {
        const resolved = await resolveCollectionPage(collection, { page: nextPage, order, perPage: PAGE_SIZE, fields: "categories" });
        if (id !== requestId.current) return;
        const rows = (Array.isArray(resolved.videos) ? resolved.videos : [])
          .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")))
          .filter((v) => matchesProduction(v, productionRun.current));
        const fresh = [];
        for (const v of rows) {
          if (append && seen.current.has(v.id)) continue;
          seen.current.add(v.id);
          fresh.push(v);
        }
        setVideos((prev) => (append ? [...prev, ...fresh] : fresh));
        setTotalPages(Math.max(1, Number(resolved.totalPages) || 1));
        setTotalCount(Number(resolved.totalCount) || fresh.length);
        setPage(nextPage);
        setStale(false);
      } else {
        const data = await searchVideos({
          query: topicName, page: nextPage, order, perPage: PAGE_SIZE, fields: "categories",
        });
        if (id !== requestId.current) return;
        const rows = (Array.isArray(data.videos) ? data.videos : [])
          .filter((v) => v && /^[A-Za-z0-9]{11}$/.test(String(v.id || "")))
          .filter((v) => matchesProduction(v, productionRun.current));
        const fresh = [];
        for (const v of rows) {
          if (append && seen.current.has(v.id)) continue;
          seen.current.add(v.id);
          fresh.push(v);
        }
        setVideos((prev) => (append ? [...prev, ...fresh] : fresh));
        setTotalPages(Math.max(1, Number(data.total_pages) || 1));
        setTotalCount(Number(data.total_count) || fresh.length);
        setPage(nextPage);
        setStale(false);
      }
    } catch (err) {
      if (id !== requestId.current) return;
      // With build-time listings the page stays useful; say so instead of failing.
      if (baked.length) setStale(true);
      else setError(err.message || "Could not load this topic.");
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }

  // The production filter is applied to the page we have, so the fetch reads it
  // through a ref rather than being re-created on every change.
  const productionRun = useRef(production);
  productionRun.current = production;

  useEffect(() => {
    seen.current = new Set();
    setVideos(baked);
    setPage(startPage);
    setTotalPages(1);
    setTotalCount(baked.length);
    setLoading(baked.length === 0);
    fetchPage(startPage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [topicName, order, retry]);

  useEffect(() => {
    if (typeof window === "undefined") return undefined;
    const onPop = () => {
      const value = Number(new URLSearchParams(window.location.search).get("page"));
      const next = Number.isInteger(value) && value > 0 ? value : 1;
      if (next !== page) fetchPage(next);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [page, topicName, order]);

  function goto(nextPage) {
    fetchPage(nextPage);
    if (typeof window !== "undefined") {
      const url = nextPage === 1 ? `/category/${slug}/` : `/category/${slug}/?page=${nextPage}`;
      window.history.pushState({}, "", url);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  const copy = useMemo(() => {
    const addedDates = videos.map((v) => (formatListingDate(v.added) ? String(v.added).slice(0, 10) : "")).filter(Boolean).sort();
    return topicCopy({
      name: topicName,
      count: videos.length,
      totalViews: videos.reduce((sum, v) => sum + (Number(v.views) || 0), 0),
      leadTitle: [...videos].sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))[0]?.title,
      oldestAdded: addedDates.length ? formatListingDate(addedDates[0]) : undefined,
      newestAdded: addedDates.length ? formatListingDate(addedDates[addedDates.length - 1]) : undefined,
    });
  }, [topicName, videos]);

  const siblings = useMemo(() => {
    const base = bakedTopics.length ? bakedTopics : FALLBACK_CATEGORIES;
    const populated = new Set(
      bakedTopics.filter((c) => Number(c.count) > 0).map((c) => String(c.slug || "").toLowerCase()),
    );
    return relatedTopicsFor(slug, base, populated, 8);
  }, [slug, bakedTopics]);

  return <main className="topic-page">
    <a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a>

    <header className="topic-head">
      <span className="eyebrow">{collection ? "CURATED COLLECTION" : "TOPIC"}</span>
      <h1>{topicName}</h1>
      <div className="topic-facts">
        <span>{loading ? "Loading live results…" : `${compact(totalCount)} listings in the catalogue`}</span>
        {category?.count ? <span>· {formatCount(category.count)} at build time</span> : null}
        <span>· page {page} of {compact(totalPages)}</span>
      </div>
      <p className="topic-lede">{collection ? collection.blurb : copy.intro}</p>
      {collection && <p className="built-from"><strong>Built from:</strong> {collection.keywords.join(" · ")}</p>}
    </header>

    {stale && <p className="profile-stale">Live results are unavailable right now, so these are the listings saved when the site was last built. They still open in full. <button type="button" onClick={() => setRetry((n) => n + 1)}>Retry</button></p>}
    {error && <div className="error-panel"><p>{error}</p><button type="button" onClick={() => setRetry((n) => n + 1)}>Try again</button></div>}

    <div className="browse-controls topic-controls">
      <label className="sort-control">Sort by
        <select value={order} onChange={(e) => setOrder(e.target.value)}>{SORTS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
      </label>
      <label className="sort-control">Production
        <select value={production} onChange={(e) => setProduction(e.target.value)}>{PRODUCTION_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select>
      </label>
      <a className="quiet-link-btn" href={`/browse/${slug}/`}>Search inside this topic <ArrowUpRight size={13}/></a>
    </div>

    {loading
      ? <div className="loading-grid dense">{Array.from({ length: 12 }).map((_, i) => <div className="skeleton" key={i}><div/><span/><span/></div>)}</div>
      : videos.length > 0
        ? <div className="video-grid dense">{videos.map((v) => <VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>
        : !error && <div className="empty-state"><Search size={26}/><h3>No listings matched “{topicName}”</h3><p>The catalogue search returned nothing this time. Topics are saved keyword searches, so a quiet one can fill up as the catalogue changes.</p><a className="primary-btn" href="/">Search the full catalogue</a></div>}

    {!error && <div className="pagination">
      <button type="button" disabled={page <= 1 || loading} onClick={() => goto(page - 1)}><ChevronLeft size={17}/> Previous</button>
      <span>Page <b>{page}</b> of {Math.max(totalPages, 1)}</span>
      <button type="button" disabled={page >= totalPages || loading} onClick={() => goto(page + 1)}>Next <ChevronRight size={17}/></button>
    </div>}

    <ListingCreatives enabled={ageOk && !loading && videos.length > 0}/>

    <section className="topic-about">
      <h2>About this topic</h2>
      <p>{copy.context}</p>
      <p>{copy.tips}</p>
    </section>

    <section className="topic-more" aria-labelledby="topic-more-title">
      <h2 id="topic-more-title">Related topics</h2>
      <div className="category-row">
        {siblings.map((c) => <a key={c.slug || c.name} className="category-chip" href={`/category/${encodeURIComponent(c.slug || String(c.name).toLowerCase().replace(/[^a-z0-9]+/g, "-"))}/`}>{c.name}</a>)}
        <a className="category-chip" href="/category/">All topics</a>
        <a className="category-chip" href="/browse/">Browse catalogue</a>
        <a className="category-chip" href="/performers/">Pornstars</a>
      </div>
    </section>
  </main>;
}
