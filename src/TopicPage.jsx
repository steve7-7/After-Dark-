// Topic page: /category/<slug>/ rendered by the app.
//
// The same URL is also a static document written at build time
// (scripts/generate-seo.mjs), which is what a crawler or a no-JS visitor sees.
// This component is what a reader gets: it takes over after hydration and pages
// through the topic with the live catalogue, so a topic is a real destination
// instead of a keyword search on the home page.
//
// The first page comes from the build-time snapshot (instant paint, and it
// works when the provider is unreachable); the live request replaces it.

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowUpRight, ChevronLeft, ChevronRight, Search } from "lucide-react";
import VideoCard from "./VideoCard";
import ListingCreatives from "./ListingCreatives";
import { searchVideos } from "./api";
import { DEFAULT_SORT, SORTS } from "./sorts";
import { SITE, snapshotListings, snapshotCategories, FALLBACK_CATEGORIES, formatCount, topicCopy } from "./content";
import { applyHead } from "./head.js";
import { matchesProduction, PRODUCTION, PRODUCTION_OPTIONS } from "./production";

const PAGE_SIZE = 60;

const compact = (n = 0) => Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

/** Turn a slug back into the label the catalogue searches for. */
export function nameFromTopicSlug(slug = "") {
  const clean = String(slug).trim().toLowerCase();
  if (!clean) return "";
  const known = [...snapshotCategories, ...FALLBACK_CATEGORIES]
    .find((c) => String(c.slug || "").toLowerCase() === clean);
  if (known?.name) return known.name;
  return clean.split("-").filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/** Build-time listings whose own keywords or title mention the topic. */
function snapshotListingsFor(name) {
  const needle = String(name).toLowerCase();
  if (!needle) return [];
  return snapshotListings.filter((v) => `${v.keywords || ""} ${v.title || ""}`.toLowerCase().includes(needle));
}

export default function TopicPage({ slug, savedIds = [], toggleSave = () => {}, ageOk = false }) {
  const topicName = useMemo(() => nameFromTopicSlug(slug), [slug]);
  const baked = useMemo(() => snapshotListingsFor(topicName), [topicName]);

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

  const category = useMemo(
    () => [...snapshotCategories, ...FALLBACK_CATEGORIES]
      .find((c) => String(c.slug || "").toLowerCase() === String(slug).toLowerCase()) || null,
    [slug],
  );

  // Every page change is a real history entry, so back/forward and shared links
  // land on the same page of the same topic. The head follows the topic: title,
  // self-canonical, description and an indexable robots directive, restored on
  // unmount so leaving the topic does not leave its canonical behind.
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    const canonicalUrl = `${SITE.baseUrl}/category/${slug}/`;
    const description = `${topicName} listings on AfterDark: live catalogue results, refreshed as you page. Adults only, 18+.`;
    return applyHead({
      title: `${topicName} listings — AfterDark`,
      canonical: canonicalUrl,
      description,
      ogTitle: `${topicName} listings — AfterDark`,
      ogDescription: description,
      ogUrl: canonicalUrl,
    });
  }, [topicName, slug]);

  async function fetchPage(nextPage, { append = false } = {}) {
    const id = ++requestId.current;
    if (!append) setLoading(true);
    setError("");
    try {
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

  const copy = useMemo(() => topicCopy({
    name: topicName,
    count: videos.length,
    totalViews: videos.reduce((sum, v) => sum + (Number(v.views) || 0), 0),
    leadTitle: [...videos].sort((a, b) => (Number(b.views) || 0) - (Number(a.views) || 0))[0]?.title,
  }), [topicName, videos]);

  const siblings = useMemo(
    () => [...snapshotCategories, ...FALLBACK_CATEGORIES]
      .filter((c) => String(c.slug || "").toLowerCase() !== String(slug).toLowerCase())
      .slice(0, 10),
    [slug],
  );

  return <main className="topic-page">
    <a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a>

    <header className="topic-head">
      <span className="eyebrow">TOPIC</span>
      <h1>{topicName}</h1>
      <div className="topic-facts">
        <span>{loading ? "Loading live results…" : `${compact(totalCount)} listings in the catalogue`}</span>
        {category?.count ? <span>· {formatCount(category.count)} at build time</span> : null}
        <span>· page {page} of {compact(totalPages)}</span>
      </div>
      <p className="topic-lede">{copy.intro}</p>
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
      </div>
    </section>
  </main>;
}
