import { useEffect, useMemo, useRef, useState } from "react";
import {
  Search, Play, Flame, Clock3, Star, ChevronLeft, ChevronRight,
  Menu, X, ShieldCheck, RefreshCw, ArrowLeft, Heart, Users, ExternalLink,
  Eye, CalendarDays, Film, BookmarkCheck, LayoutGrid, Grid3x3, Layers, ChevronDown, ArrowUpRight, ArrowUpDown, Flag, Radio
} from "lucide-react";
import { searchVideos, getCategories, getVideoById, getPerformers } from "./api";
import { SORTS, DEFAULT_SORT } from "./sorts";
import { PRODUCTION, PRODUCTION_OPTIONS, matchesProduction, productionBreakdown } from "./production";
import {
  SITE, EDITORIAL, FALLBACK_CATEGORIES,
  filterSafeTopics, formatCount, readPrerenderHomeData, initialHomeListings, initialHomeTopics, initialHomeStats,
  readPrerenderPerformersData,
  listingCopy, formatListingDuration, formatListingDate, listingImageAlt
} from "./content";
import { COLLECTIONS } from "./collections";
import { resolvePerformerImage, resolvePerformerImages, primePerformerImages, thumbOf, initialsOf, hueOf, performerPath, rememberPerformerRecord } from "./performers";
import { loadAds } from "./ads.js";
import AdBanner from "./AdBanner.jsx";
import VideoCard from "./VideoCard";
import ListingCreatives from "./ListingCreatives";
import PerformerProfile from "./PerformerProfile";
import TopicPage from "./TopicPage";
import LiveCams, { LiveEntry } from "./LiveCams";
import { LIVE_DIRECTORY, LIVE_PATH, placement } from "./live.js";
import { pinnedWatchListing, mergeWatchListing, watchPath, watchIdFromSegment } from "./watch-index.js";

const LIVE_AVAILABLE = import.meta.env.DEV || import.meta.env.LIVE_CAMS_CONFIGURED;

const compact = (n = 0) => Intl.NumberFormat("en", { notation: n >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

// /browse and /browse/<slug>/ are dense catalogue views over the search endpoint.
// Watch URLs are /watch/<title-slug>-<id>/; the legacy id-only form parses too.
const SPA_PATH = /^\/watch\/(?:[a-z0-9-]*-)?[A-Za-z0-9]{11}\/?$/;
const BROWSE_PATH = /^\/browse(?:\/[a-z0-9-]+)?\/?$/;
// A performer profile is /performers/<normalised-name>/. The directory itself
// keeps its own route, so the two never collide.
const PERFORMER_PROFILE_PATH = /^\/performers\/([a-z0-9][a-z0-9-]{0,79})\/?$/;
// Topic pages live at the same URL as the build-time hub, so a crawler gets the
// static document and a visitor gets the app. /category/ (the A-Z index) is
// still a static page and is deliberately not matched here.
const TOPIC_PATH = /^\/category\/([a-z0-9][a-z0-9-]{0,79})\/?$/;
const SORT_PATH = /^\/videos\/([a-z-]+)\/?$/;
function isSpaPath(pathname) {
  return pathname === "/" || pathname === "/performers" || pathname === "/saved"
    || (SORT_PATH.test(pathname) && SORTS.some(([v]) => v === pathname.match(SORT_PATH)[1])) || SPA_PATH.test(pathname) || BROWSE_PATH.test(pathname)
    || PERFORMER_PROFILE_PATH.test(pathname) || TOPIC_PATH.test(pathname) || LIVE_PATH.test(pathname);
}
function routeFromPath() {
  const path = window.location.pathname || "/";
  const live = path.match(LIVE_PATH);
  if (live) {
    const params = new URLSearchParams(window.location.search);
    const username = live[1] ? (params.get("user") || "").toLowerCase() : null;
    return { page: "live", username, via: placement(params.get("via")), check: params.get("check") === "1" };
  }
  const sorted = path.match(SORT_PATH);
  if (sorted && SORTS.some(([v]) => v === sorted[1])) return { page: "sort", sort: sorted[1] };
  const detail = path.match(/^\/watch\/([^/]+)\/?$/);
  const detailId = detail ? watchIdFromSegment(detail[1]) : null;
  if (detailId) return { page: "video", id: detailId };
  const browse = path.match(/^\/browse(?:\/([a-z0-9-]+))?\/?$/);
  if (browse) return { page: "browse", topic: browse[1] || "" };
  const profile = path.match(PERFORMER_PROFILE_PATH);
  if (profile) return { page: "performer", slug: profile[1] };
  const topic = path.match(TOPIC_PATH);
  if (topic) return { page: "topic", slug: topic[1] };
  if (path.startsWith("/performers")) return { page: "performers" };
  if (path.startsWith("/saved")) return { page: "saved" };
  return { page: "home" };
}
// Legacy hash links (#/video/<id>) -> real paths
function legacyHashTarget() {
  const hash = window.location.hash || "";
  const detail = hash.match(/^#\/video\/([A-Za-z0-9]{11})/);
  if (detail) return watchPath(detail[1]);
  if (hash.startsWith("#/performers/")) {
    const slug = hash.slice("#/performers/".length).replace(/[^a-z0-9-]/gi, "").toLowerCase();
    if (slug) return `/performers/${slug}/`;
    return "/performers";
  }
  if (hash.startsWith("#/performers")) return "/performers";
  if (hash.startsWith("#/browse")) return "/browse";
  if (hash.startsWith("#/saved")) return "/saved";
  if (hash === "#/" || hash === "#") return "/";
  return null;
}

// Age gate: a dismissible confirmation layer over already-rendered page content.
// It is a notice, not certified age verification; the underlying page is never
// replaced by a blank screen, and no catalogue request is made until accepted.
function AgeGate({ onAccept, live, check }) {
  return <div className="gate" role="dialog" aria-modal="true" aria-labelledby="adult-title"><div className="gate-card">
    <div className="brand-mark">AD</div><p className="eyebrow">AGE-RESTRICTED WEBSITE</p>
    {/* h2, not h1: the gate overlays every route, and the page beneath it
        carries the real h1. Two h1s in the JS-rendered DOM (what Google
        renders) would dilute the page heading signal. */}
    <h2 id="adult-title">Adults only</h2>
    <p className="gate-copy">You must be at least 18 or the age of majority where you live, whichever is higher.</p>
    <div className="gate-actions"><button className="primary-btn" onClick={onAccept}>I am 18 or older</button><button className="quiet-btn" onClick={() => window.location.href = "https://www.google.com/"}>I am under 18</button></div>
    <p className="gate-note"><ShieldCheck size={14}/> Age confirmation is a basic front-end gate, not legally sufficient age verification.</p>
    <p className="gate-context">{check && import.meta.env.LIVE_CAMS_BROWSER_WM
      ? "Chaturbate connection check: your browser will request one result after confirmation. Chaturbate receives your IP address. No room images or video will load."
      : live
        ? "Rooms load only after confirmation. When the live feed is active, Chaturbate receives your IP address to check regional availability."
        : "The catalogue behind this notice is already loaded — confirming unlocks search, saved listings and the player."}</p>
  </div></div>;
}

function Header({ mobileMenu, setMobileMenu, query, setQuery, submitSearch, savedCount, live }) {
  return <>
    <div className="notice"><ShieldCheck size={14}/> Adults only · Browse responsibly · <a href="#safety">Safety information</a></div>
    <header className="topbar">
      <a className="brand" href="/"><span className="brand-mark">AD</span><span>AFTER<span className="brand-accent">DARK</span><small>VIDEO DISCOVERY</small></span></a>
      <nav className={mobileMenu ? "nav open" : "nav"}>
        <a href="/" onClick={() => setMobileMenu(false)}><Flame size={16}/> Discover</a>
        {LIVE_AVAILABLE && <a className="live-nav" href={LIVE_DIRECTORY.path} aria-current={live ? "page" : undefined} onClick={() => setMobileMenu(false)}><Radio size={16}/> Live Cams</a>}
        <a href="/performers" onClick={() => setMobileMenu(false)}><Users size={15}/> Pornstars</a>
        <a href="/browse" onClick={() => setMobileMenu(false)}><Grid3x3 size={15}/> Browse</a>
        <a href="/category/" onClick={() => setMobileMenu(false)}><LayoutGrid size={15}/> Topics</a>
        <a href="/saved" onClick={() => setMobileMenu(false)}><Heart size={15}/> Saved ({savedCount})</a>
      </nav>
      <form className="searchbar" onSubmit={submitSearch}><Search size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search videos..." aria-label="Search videos"/><button type="submit">Search</button></form>
      <button className="mobile-menu" onClick={() => setMobileMenu(v => !v)} aria-label="Toggle menu" aria-expanded={mobileMenu}>{mobileMenu ? <X/> : <Menu/>}</button>
    </header>
  </>;
}

// Persistent topic sidebar: every topic with its build-time count, plus the
// sort doorways and the static pages. Collapsible on narrow screens so it does
// not eat the viewport on mobile.
// Alphabetical grouping makes a 108-item list scannable: the reader looks for a
// letter, not a line. Groups only appear when the filter is empty, because a
// filtered list is already short.
function groupTopics(list) {
  const groups = new Map();
  for (const t of list) {
    const key = String(t.name).trim().charAt(0).toUpperCase().replace(/[^A-Z0-9]/, "#");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  return [...groups.entries()].sort((a, b) => a[0].localeCompare(b[0]));
}

function TopicSidebar({ topics, counts, current, onPick, open, setOpen, production, onProduction, sort, onSort }) {
  const [term,setTerm]=useState("");
  const filtered=topics.filter(t=>String(t.name).toLowerCase().includes(term.trim().toLowerCase()));
  const shown=[...filtered].sort((a,b)=>String(a.name).localeCompare(String(b.name)));
  // Topics are grouped by letter; with a filter active the grouping is dropped
  // so the reader sees a flat list of matches.
  const grouped = term.trim()
    ? [["", shown]]
    : topics.length < 26
      ? [["", shown]]
      : groupTopics(shown);
  const activeName = current ? String(current).toLowerCase() : "";

  const topicRow = (t) => {
    const count=counts[String(t.name).toLowerCase()];
    const active=activeName && String(t.name).toLowerCase()===activeName;
    const slug=t.slug || String(t.name).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
    // The row is a link to the topic page, not a button that runs a search: a
    // topic is a destination, and the URL has to be shareable.
    return <li key={t.id||t.slug||t.name}>
      <a className={active?"is-active":""} href={`/category/${slug}/`} aria-current={active?"true":undefined} title={count?`${formatCount(count)} listings at build time`:`Open the ${t.name} topic page`}>
        <span className="sidebar-topic-name">{t.name}</span>
        {count?<small>{formatCount(count)}</small>:null}
      </a>
      <a className="sidebar-jump" href={`/browse/${slug}/`} title={`Search inside ${t.name}`} aria-label={`Search inside ${t.name}`} tabIndex={-1}><ArrowUpRight size={11}/></a>
    </li>;
  };

  return <aside className={`topic-sidebar ${open?"is-open":""}`} aria-label="Topics">
    <button className="sidebar-toggle" onClick={()=>setOpen(v=>!v)} aria-expanded={open}>
      <LayoutGrid size={15}/> All topics <span className="sidebar-toggle-count">{topics.length}</span>
      <ChevronDown size={14} className="sidebar-toggle-caret"/>
    </button>
    <div className="sidebar-body">
      <div className="sidebar-intro">
        <span className="eyebrow">CATALOGUE</span>
        <p>108 topics, refreshed with the catalogue. Pick one to filter the listings, or jump straight to its hub.</p>
      </div>
      <label className="sidebar-search">
        <Search size={13}/>
        <input value={term} onChange={e=>setTerm(e.target.value)} placeholder="Filter topics" aria-label="Filter topics"/>
        {term&&<button type="button" className="sidebar-search-clear" onClick={()=>setTerm("")} aria-label="Clear topic filter"><X size={12}/></button>}
      </label>

      <p className="sidebar-heading"><Layers size={11}/> Browse by topic {term?<em>{shown.length} match{shown.length===1?"":"es"}</em>:null}</p>
      {grouped.map(([letter,list])=>(
        <div className="sidebar-group" key={letter||"all"}>
          {letter&&<span className="sidebar-letter" aria-hidden="true">{letter}</span>}
          <ul className="sidebar-list">{list.map(topicRow)}</ul>
        </div>
      ))}
      {shown.length===0&&<p className="sidebar-empty">No topic matches “{term}”. <a href="/category/">See all topics</a>.</p>}

      <p className="sidebar-heading\"><Layers size={11}/> Collections</p>
      <ul className="sidebar-list sidebar-links">
        {COLLECTIONS.map(c=><li key={c.slug}>
          <a href={`/category/${c.slug}/`} title={`Curated collection: ${c.keywords.join(", ")}`}><span>{c.name}</span></a>
        </li>)}
      </ul>

      <p className="sidebar-heading"><Film size={11}/> Production</p>
      <ul className="sidebar-list sidebar-links">
        {PRODUCTION_OPTIONS.map(o=><li key={o.value}>
          <button className={production===o.value?"is-active":""} onClick={()=>onProduction(o.value)} title={o.hint} aria-current={production===o.value?"true":undefined}>
            <span className="sidebar-dot"/><span>{o.label}</span>
          </button>
        </li>)}
      </ul>

      <p className="sidebar-heading"><ArrowUpDown size={11}/> Sort by</p>
      <ul className="sidebar-list sidebar-links">
        {SORTS.map(([value,label])=><li key={label}>
          <a href={`/videos/${value}/`}><span>{label}</span></a>
        </li>)}
      </ul>

      <p className="sidebar-heading">More</p>
      <ul className="sidebar-list sidebar-links">
        <li><a href="/browse"><Grid3x3 size={12}/> Browse all listings</a></li>
        <li><a href="/performers"><Users size={12}/> Pornstars</a></li>
        <li><a href="/category/"><LayoutGrid size={12}/> All topics</a></li>
        <li><a href="/about.html">About &amp; linking</a></li>
        <li><a href="/report.html"><Flag size={12}/> Report content</a></li>
      </ul>
      <p className="sidebar-foot">18+ only · metadata from the original publishers</p>
    </div>
  </aside>;
}

function Catalogue({ videos, savedIds, toggleSave, loading, error, retry, page, totalPages, totalCount, sort, setSort, duration, setDuration, clearDuration, heading, onPage, emptyAction, fallback = [], production, setProduction, hiddenByProduction = 0, ageOk, awaitingAgeGate = false, browseTopics = [] }) {
  const showTopicDiscovery = awaitingAgeGate && !loading && !error && videos.length === 0;
  const showingBakedListings = awaitingAgeGate && !loading && !error && videos.length > 0;
  const discoveryTopics = browseTopics.slice(0, 24);
  const resolvedHeading = showTopicDiscovery ? "Browse the catalogue by topic"
    : showingBakedListings && heading === "Explore listings" ? "Popular listings"
    : heading;
  const resolvedSubtle = error ? "Live results unavailable"
    : showTopicDiscovery ? "Pick a topic hub below to explore the catalogue"
    : `${compact(totalCount)} listings available`;
  return <section className="catalogue" id="popular">
    <div className="section-heading catalogue-heading"><div><span className="eyebrow">THE COLLECTION</span><h2>{resolvedHeading}</h2><p className="subtle">{resolvedSubtle}</p></div>
      <div className="catalogue-controls"><label className="sort-control">Sort by <select value={sort} onChange={e => setSort(e.target.value)}>{SORTS.map(([v,label]) => <option value={v} key={v}>{label}</option>)}</select></label><label className="sort-control">Duration <select value={duration} onChange={e => setDuration(e.target.value)}><option value="all">Any length</option><option value="short">Under 10 min</option><option value="medium">10–30 min</option><option value="long">Over 30 min</option></select></label>
        <label className="sort-control">Production <select value={production} onChange={e => setProduction(e.target.value)} title="Classified from the provider's category tags">{PRODUCTION_OPTIONS.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select></label>
        {duration!=="all"&&<button className="clear-filter" onClick={clearDuration}>Clear duration</button>}</div>
    </div>
    {showingBakedListings && <p className="subtle fallback-note">Popular listings from the stored catalogue, rebuilt when this site was last built. Confirm you are 18+ to load live results.</p>}
    {error && <div className="error-panel"><p>{error}</p><button onClick={retry}>Try again</button></div>}
    {!loading && error && fallback.length > 0 && <>
      <p className="subtle fallback-note">Live results are unavailable, so the listings below are from the stored catalogue saved when this site was last built. They still open in full.</p>
      <div className="video-grid">{fallback.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>
    </>}
    {loading && <div className="loading-grid">{Array.from({length:24}).map((_,i)=><div className="skeleton" key={i}><div/><span/><span/></div>)}</div>}
    {!loading && !error && videos.length > 0 && <div className="video-grid">{videos.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>}
    {showTopicDiscovery && <div className="prerender-block" id="starting-points">
      <div className="video-grid">
        {discoveryTopics.map(t => {
          const href = t.slug ? `/category/${t.slug}/` : `/?q=${encodeURIComponent(t.name)}`;
          return <a key={t.id || t.slug || t.name} className="video-card topic-card" href={href}>
            <h3>{t.name}</h3>
            <p>Most-watched {String(t.name).toLowerCase()} listings, rebuilt at build time.</p>
            <span className="topic-card-cta">Browse topic →</span>
          </a>;
        })}
      </div>
      <p className="subtle" style={{ marginTop: 16 }}><a href="/category/">Browse all topics A–Z →</a></p>
    </div>}
    {!loading && !showTopicDiscovery && (error ? fallback.length === 0 : videos.length === 0) && <div className="empty-state"><Search size={28}/><h3>{error ? "Catalogue unavailable" : "No listings found"}</h3><p>{error ? "Live results could not be loaded. Use the topic links above, or try again in a moment." : "Try another search phrase or browse the catalogue."}</p>{!error && <button className="primary-btn" onClick={emptyAction}>Show all listings</button>}</div>}
    {!loading && !error && production!==PRODUCTION.ALL && hiddenByProduction>0 && <p className="subtle filter-note">Production is classified from the provider's category tags, not a native filter, so {hiddenByProduction} listing{hiddenByProduction===1?"":"s"} on this page {hiddenByProduction===1?"was":"were"} hidden as unclassified or from the other group. Change the page for more.</p>}
    {!showTopicDiscovery && !showingBakedListings && !error && <div className="pagination"><button disabled={page<=1 || loading} onClick={()=>onPage(page-1)}><ChevronLeft size={17}/> Previous</button><span>Page <b>{page}</b> of {Math.max(totalPages,1)}</span><button disabled={page>=totalPages || loading} onClick={()=>onPage(page+1)}>Next <ChevronRight size={17}/></button></div>}
    <ListingCreatives enabled={ageOk && !loading && (videos.length > 0 || (error && fallback.length > 0))}/>
  </section>;
}

// The play page used to show twelve related listings with one-screen paging,
// which is a dead end for a catalogue this size. This pulls 48 at a time on a
// dense grid, appends on demand, and lets the reader retarget by any category
// the current listing carries or by search term.
const RELATED_PAGE_SIZE = 48;

function RelatedListings({ video, savedIds, toggleSave, ageOk }) {
  const categories=filterSafeTopics(video.categories || []);
  const [category,setCategory]=useState(categories[0]?.name||"");
  const [query,setQuery]=useState(categories[0]?.name||"");
  const [order,setOrder]=useState("most-popular");
  const [videos,setVideos]=useState([]);
  const [page,setPage]=useState(1);
  const [totalPages,setTotalPages]=useState(1);
  const [totalCount,setTotalCount]=useState(0);
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [error,setError]=useState("");
  const [retry,setRetry]=useState(0);
  const seen=useRef(new Set());
  const requestId=useRef(0);
  const sectionRef=useRef(null);
  const startedRef=useRef(false);

  async function fetchPage(nextPage,{append=false}={}){
    if(!query)return;
    const id=++requestId.current;
    append?setLoadingMore(true):setLoading(true);
    setError("");
    try{
      const d=await searchVideos({query,page:nextPage,order,perPage:RELATED_PAGE_SIZE,fields:"categories"});
      if(id!==requestId.current)return;
      const fresh=[];
      for(const v of (Array.isArray(d.videos)?d.videos:[])){
        if(!v?.id||v.id===video.id||seen.current.has(v.id))continue;
        seen.current.add(v.id);
        fresh.push(v);
      }
      setVideos(prev=>append?[...prev,...fresh]:fresh);
      setTotalPages(d.total_pages||1);
      setTotalCount(d.total_count||0);
      setPage(nextPage);
    }catch(e){
      if(id===requestId.current)setError(e.message||"Could not load more listings.");
    }finally{
      if(id===requestId.current){setLoading(false);setLoadingMore(false);}
    }
  }

  useEffect(()=>{seen.current=new Set();setVideos([]);setPage(1);startedRef.current=false;},[query,order,retry]);
  // Defer the first fetch until the strip approaches the viewport: most
  // watch-page visits never scroll to it, and those should cost the
  // provider no request at all. Environments without IntersectionObserver
  // (tests, very old browsers) fetch immediately, as before.
  useEffect(()=>{
    if(startedRef.current)return undefined;
    const start=()=>{if(startedRef.current)return;startedRef.current=true;fetchPage(1);};
    const el=sectionRef.current;
    if(!el||typeof IntersectionObserver==="undefined"){start();return undefined;}
    const io=new IntersectionObserver((entries)=>{
      if(entries.some((e)=>e.isIntersecting)){io.disconnect();start();}
    },{rootMargin:"600px"});
    io.observe(el);
    return ()=>io.disconnect();
  },[query,order,retry]);

  function pick(name){setCategory(name);setQuery(name);}
  const canLoadMore=page<totalPages&&videos.length>0&&!loading;

  return <section ref={sectionRef} className="related-section" aria-labelledby="related-title">
    <div className="section-heading related-heading">
      <div>
        <span className="eyebrow">KEEP WATCHING</span>
        <h2 id="related-title">{query?`More in “${query}”`:"More listings"}</h2>
        <p className="subtle">{loading?"Loading…":`${compact(totalCount)} listings in this thread. Showing ${videos.length} on this page, ${RELATED_PAGE_SIZE} per batch.`}</p>
      </div>
      <a className="related-browse-link" href={query?`/browse/${(categories.find(c=>c.name===query)?.slug)||""}`:"/browse"}>Browse the full catalogue →</a>
    </div>

    <div className="related-controls">
      <div className="category-row related-category-picks" aria-label="Choose a related category">
        {categories.map(c=><button key={c.id ?? c.slug ?? c.name} className={`category-chip ${category===c.name?"active-chip":""}`} onClick={()=>pick(c.name)}>{c.name}</button>)}
        <button className={`category-chip ${category==="all"?"active-chip":""}`} onClick={()=>{setCategory("all");setQuery("all");}}>Everything</button>
        {video.pornstars?.length>0&&<button className={`category-chip ${category===video.pornstars[0].name?"active-chip":""}`} onClick={()=>pick(video.pornstars[0].name)}>{video.pornstars[0].name}</button>}
      </div>
      <label className="sort-control">Sort by <select value={order} onChange={e=>setOrder(e.target.value)}>{SORTS.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
    </div>

    {error&&<div className="error-panel"><p>{error}</p><button onClick={()=>setRetry(v=>v+1)}>Try again</button></div>}
    {loading&&<div className="loading-grid dense">{Array.from({length:18}).map((_,i)=><div className="skeleton" key={i}><div/><span/><span/></div>)}</div>}
    {!loading&&videos.length>0&&<div className="video-grid dense">{videos.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>}
    {!loading&&videos.length===0&&!error&&<div className="empty-state"><h3>No related listings found</h3><p>Try another category above, or open the full catalogue.</p><a className="primary-btn" href="/browse">Browse all listings</a></div>}

    {canLoadMore&&<div className="browse-more">
      <button className="primary-btn" disabled={loadingMore} onClick={()=>fetchPage(page+1,{append:true})}>{loadingMore?"Loading…":`Load ${RELATED_PAGE_SIZE} more`}</button>
      <span className="subtle">Page {page} of {compact(totalPages)} · {compact(totalCount)} listings</span>
    </div>}
    <ListingCreatives enabled={ageOk && !loading && videos.length > 0}/>
  </section>;
}

const WATCH_CREATIVE_DOCUMENT = `<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body style="margin:0">
<script id='popupJS' src='https://chaturbate.com/creative/im/1.js?c=0&amp;filename=cb_im_female_240x300_10.gif&amp;height=300&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track'></script>
</body></html>`;

function WatchCreative() {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia("(min-width: 761px)");
    const update = () => setWide(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  if (!wide) return null;
  return <aside className="watch-creative" aria-label="Sponsored">
    <span>Sponsored</span>
    <iframe title="Live affiliate creative" srcDoc={WATCH_CREATIVE_DOCUMENT} width="240" height="300"
      sandbox="allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-forms allow-top-navigation-by-user-activation"
      referrerPolicy="no-referrer"/>
  </aside>;
}

function setRobotsMetaTag(content) {
  if (typeof document === "undefined") return () => {};
  let node = document.head.querySelector('meta[name="robots"]');
  const created = !node;
  if (!node) {
    node = document.createElement("meta");
    node.setAttribute("name", "robots");
    document.head.appendChild(node);
  }
  const previous = node.getAttribute("content");
  node.setAttribute("content", content);
  return () => {
    if (created) node.remove();
    else if (previous == null) node.removeAttribute("content");
    else node.setAttribute("content", previous);
  };
}

function VideoDetail({ id, savedIds, toggleSave, showLive, ageOk }) {
  // Seed from the pinned listing or the build-baked homepage pool (which
  // carries any hosted mediaUrl); the live fetch below merges over it and
  // never blanks fields it does not supply.
  const fallback = useMemo(
    () => pinnedWatchListing(id) || initialHomeListings().find((v) => v.id === id) || null,
    [id],
  );
  const [video,setVideo]=useState(fallback), [loading,setLoading]=useState(!fallback), [error,setError]=useState("");
  const [playing,setPlaying]=useState(false);
  useEffect(() => {
    let active = true;
    setLoading(!fallback); setVideo(fallback); setError(""); setPlaying(false);
    // A complete build-baked seed (title, embed and topics) already carries
    // everything this page renders — hosted mediaUrl included — so skip the
    // live detail fetch entirely. Incomplete seeds still refresh live.
    if (fallback?.title && fallback?.embed && fallback?.categories?.length) {
      setLoading(false);
      return () => { active = false; };
    }
    getVideoById(id).then((v) => {
      if (!active) return;
      const listing = v?.id === id && v.title ? mergeWatchListing(fallback, v) : fallback;
      setVideo(listing);
      setError(listing ? "" : "This listing is unavailable or has been removed.");
    }).catch((e) => {
      if (active && !fallback) setError(e.message);
    }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [id, fallback]);
  useEffect(() => {
    if (loading) return undefined;
    return setRobotsMetaTag(video ? "index,follow" : "noindex,follow");
  }, [loading, video]);
  // Modal player chrome: Esc closes, body scroll locks while open. Closing
  // unmounts the iframe entirely (setPlaying(false) at the close sites), so
  // playback stops and no embed remains in the DOM.
  useEffect(() => {
    if (!playing) return undefined;
    const onKey = (e) => { if (e.key === "Escape") setPlaying(false); };
    document.addEventListener("keydown", onKey);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previousOverflow;
    };
  }, [playing]);
  useEffect(() => {
    if (!video) return;
    const title = `${video.title || "Video"} — AfterDark`;
    const description = `${video.title || "Video"}. ${compact(video.views)} views${video.length_min ? ` · ${video.length_min}` : ""}. Adults only, 18+.`.slice(0,190);
    const canonicalPath = watchPath(video.id, video.title);
    const canonical = `${SITE.baseUrl}${canonicalPath}`;
    // Keep the address bar on the canonical title URL: legacy id-only
    // links and stale slugs upgrade in place, without a navigation.
    if (window.location.pathname !== canonicalPath) {
      window.history.replaceState({}, "", canonicalPath);
    }
    const previousTitle = document.title;
    const changes = [];
    const update = (selector, attribute, value) => {
      let node = document.head.querySelector(selector);
      const created = !node;
      if (!node) {
        node = document.createElement(selector.startsWith("link") ? "link" : "meta");
        const match = selector.match(/\[(name|property|rel)="([^"]+)"\]/);
        if (match) node.setAttribute(match[1], match[2]);
        document.head.appendChild(node);
      }
      changes.push({node, attribute, old:node.getAttribute(attribute), created});
      node.setAttribute(attribute, value);
    };
    document.title = title;
    update('link[rel="canonical"]', 'href', canonical);
    update('meta[name="description"]', 'content', description);
    update('meta[property="og:title"]', 'content', title);
    update('meta[property="og:description"]', 'content', description);
    update('meta[property="og:url"]', 'content', canonical);
    update('meta[property="og:type"]', 'content', "video.other");
    if (video.default_thumb?.src) update('meta[property="og:image"]', 'content', video.default_thumb.src);
    return () => {
      document.title = previousTitle;
      changes.forEach(({node,attribute,old,created}) => {
        if (created) node.remove();
        else if (old == null) node.removeAttribute(attribute);
        else node.setAttribute(attribute,old);
      });
    };
  }, [video]);
  if(loading) return <div className="detail-loading"><div className="skeleton-player"/><p>Loading listing details…</p></div>;
  if(error || !video) return <div className="detail-empty"><a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a><h2>Listing unavailable</h2><p>{error || "This listing could not be found."}</p></div>;
  const saved=savedIds.includes(video.id);
  const categories = filterSafeTopics(video.categories || []);
  // Factual, original copy built only from supplied metadata (shared with
  // the static watch pages) — never an invented description of the content.
  const copy = listingCopy({
    title: video.title, views: video.views, rate: video.rate, added: video.added,
    length_sec: video.length_sec, length_min: video.length_min,
    topics: categories.map((c) => c.name),
  });
  const durationText = formatListingDuration(video);
  // In-page play without anything appearing on the player card: the poster
  // button carries only the listing ID; pressing Play opens a modal
  // overlay with our hosted media file (<video>) when the listing has
  // one, else the provider embed iframe generated from the `embed` URL
  // already in memory. Closing the modal unmounts the player again. The
  // source listing stays linked below the poster as the secondary path,
  // and is the only path when neither hosted media nor embed exists.
  const sourceUrl = /^https?:\/\//i.test(video.url || "") ? video.url : "";
  const embedUrl = /^https?:\/\//i.test(video.embed || "") ? video.embed : "";
  const mediaUrl = /^https?:\/\//i.test(video.mediaUrl || "") ? video.mediaUrl : "";
  const poster = video.default_thumb?.src || video.thumb || "";
  const posterAlt = listingImageAlt(video);
  const knownTopicSlugs = new Set(
    [...initialHomeTopics(), ...FALLBACK_CATEGORIES].map((c) => String(c.slug || "").toLowerCase()).filter(Boolean),
  );
  for (const c of COLLECTIONS) knownTopicSlugs.add(c.slug);
  return <main className="detail-page">
    <a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a>
    <div className="detail-layout">
      <div className="player-column">
        {video.keywords && <div className="keyword-list player-keywords">{video.keywords.split(",").map((rawK)=>{
          const k = rawK.trim();
          if(!k) return null;
          const slug = k.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-+|-+$/g,"");
          return slug && knownTopicSlugs.has(slug)
            ? <a key={`${k}-${slug}`} href={`/category/${slug}/`}>{k}</a>
            : <a rel="nofollow" key={k} href={`/?q=${encodeURIComponent(k)}`}>{k}</a>;
        })}</div>}
        {(mediaUrl || embedUrl) ? (
          <div className="watch-play">
            <button type="button" className="watch-poster" data-video-id={video.id} onClick={()=>setPlaying(true)} aria-label={`Play “${video.title}” on AfterDark`}>
              {poster ? <img src={poster} alt={posterAlt} loading="lazy" decoding="async"/> : <span className="watch-poster-placeholder"><Play size={36}/></span>}
              <span className="watch-poster-overlay"><Play size={22} fill="currentColor"/><span>Play</span></span>
              {video.length_min && <span className="watch-poster-duration">{video.length_min}</span>}
            </button>
            {sourceUrl && <p className="watch-source-note"><ExternalLink size={13}/> <a href={sourceUrl} target="_blank" rel="noreferrer nofollow">Watch at source instead</a></p>}
            {playing && (
              <div className="player-overlay" role="dialog" aria-modal="true" aria-label={`Play “${video.title}”`} onClick={(e)=>{ if(e.target===e.currentTarget) setPlaying(false); }}>
                <div className="player-modal">
                  <button type="button" className="player-close" onClick={()=>setPlaying(false)} aria-label="Close player" autoFocus><X size={18}/></button>
                  {mediaUrl ? (
                    <video className="player-frame" src={mediaUrl} poster={poster || undefined} controls playsInline preload="metadata"/>
                  ) : (
                    <iframe className="player-frame" src={embedUrl} title={`Play “${video.title}”`} allowFullScreen allow="accelerometer; autoplay; encrypted-media; picture-in-picture" referrerPolicy="no-referrer"/>
                  )}
                </div>
              </div>
            )}
          </div>
        ) : sourceUrl ? (
          <a className="watch-poster" href={sourceUrl} target="_blank" rel="noreferrer nofollow" aria-label={`Watch “${video.title}” at the source`}>
            {poster ? <img src={poster} alt={posterAlt} loading="lazy" decoding="async"/> : <span className="watch-poster-placeholder"><Play size={36}/></span>}
            <span className="watch-poster-overlay"><Play size={22} fill="currentColor"/><span>Watch at source</span><ExternalLink size={15}/></span>
            {video.length_min && <span className="watch-poster-duration">{video.length_min}</span>}
          </a>
        ) : (
          <div className="watch-poster is-unavailable">
            {poster ? <img src={poster} alt={posterAlt} loading="lazy" decoding="async"/> : <span className="watch-poster-placeholder"><Play size={36}/></span>}
            <span className="watch-poster-overlay"><span>Source link unavailable</span></span>
            {video.length_min && <span className="watch-poster-duration">{video.length_min}</span>}
          </div>
        )}
        <h1>{video.title}</h1>
        <div className="detail-actions"><span><Eye size={15}/> {compact(video.views)} views</span><span><Star size={15}/> {video.rate || "—"}</span><span><Clock3 size={15}/> {video.length_min || "—"}</span><button className={saved?"is-saved":""} onClick={()=>toggleSave(video)}><Heart size={15} fill={saved?"currentColor":"none"}/>{saved?"Saved":"Save listing"}</button></div>
        <section className="detail-panel"><h3>Listing information</h3>
          <p><CalendarDays size={15}/> Added: {formatListingDate(video.added) || video.added || "Not provided"}</p>
          <p><Film size={15}/> ID: {video.id}</p>
          {durationText && <p><Clock3 size={15}/> Duration: {durationText}</p>}
          {Number(video.views) > 0 && <p><Eye size={15}/> Views recorded: {Number(video.views).toLocaleString("en-US")}</p>}
          {video.rate && <p><Star size={15}/> Provider rating: {video.rate}</p>}
          {sourceUrl && <p><ExternalLink size={15}/> Source: <a href={video.url} target="_blank" rel="noreferrer nofollow">Open original listing</a></p>}
          {video.quality && <p><Star size={15}/> Quality: {video.quality.hd ? "HD" : "Standard"}{video.quality.fps ? ` · ${video.quality.fps} FPS` : ""}</p>}
        </section>
        <section className="detail-panel"><h3>About this listing</h3><p>{copy.summary}</p><p>{copy.guidance}</p></section>
        {categories.length>0 && <section className="detail-panel"><h3>Appears in</h3><div className="category-row">{categories.map(c=><a className="category-chip" key={c.id ?? c.slug ?? c.name} href={c.slug?`/category/${encodeURIComponent(c.slug)}/`:`/?q=${encodeURIComponent(c.name)}`}>{c.name}</a>)}</div></section>}
        {video.pornstars?.length>0 && <section className="detail-panel"><h3>Performers</h3><div className="performer-tags">{video.pornstars.map(p=><a key={p.id||p.name} href={performerPath(p.name)} title={`Open ${p.name}'s profile on this site`}>{p.name}</a>)}</div></section>}
      </div>
      {ageOk && <WatchCreative/>}
    </div>
    {showLive && <LiveEntry via="watch"/>}
    {ageOk && <section className="home-live-embed" aria-labelledby="watch-live-title">
      <div className="home-live-heading"><div><span className="eyebrow">LIVE CAMS</span><h2 id="watch-live-title">Watch live</h2></div>
        <p className="sponsored-label">Sponsored</p></div>
      <iframe title="Live cam on video page" src="https://cbxyz.com/in/?tour=nJf2&campaign=xrPIB&track=embed&disable_sound=1&embed_video_only=0&target=_parent&mobileRedirect=auto"
        width="850" height="523" loading="lazy" allow="autoplay; fullscreen" allowFullScreen referrerPolicy="no-referrer"/>
    </section>}
    <RelatedListings video={video} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>
  </main>;
}

// Original organisation of the catalogue: archive-at-a-glance figures and
// the ways into the stored collection (topics with stored counts, curated
// collections, length/type/recency shortcuts, most-credited performers).
// Mirrors archiveBrowseMarkup() in scripts/prerender-shell.mjs, rendering
// from the same build-time stats so the section survives hydration intact.
function ArchiveBrowseSection({ stats, topics }) {
  const s = stats || {};
  const collectionSlugs = new Set(COLLECTIONS.map((c) => c.slug));
  const topicRows = s.topTopics?.length
    ? s.topTopics
    : (topics || []).filter((t) => !collectionSlugs.has(t.slug)).slice(0, 8);
  return <section className="content-sections" id="browse-archive">
    <div className="section-heading"><div><p className="eyebrow">BROWSE THE ARCHIVE</p><h2>Ways into the catalogue</h2></div></div>
    {s.storedListings > 0 && <p className="sub">The AfterDark archive currently stores {s.storedListings.toLocaleString("en-US")} listings across {s.topicCount} topics, credited to {s.performerCount.toLocaleString("en-US")} performers. The archive is refreshed hourly from the provider catalogue and these pages are rebuilt nightly{s.newestAdded ? `; the newest stored listing was added to the provider catalogue on ${s.newestAdded}` : ""}.</p>}
    <div className="content-sections">
      <article className="content-section"><h3>By topic, with stored counts</h3>
        <p>The topics with the most listings in the stored archive. Counts describe what is baked into this site's static pages, which is a subset of the provider's whole catalogue.</p>
        <div className="category-row">{topicRows.map((t) => <a className="category-chip" key={t.slug} href={`/category/${t.slug}/`}>{t.name}{t.count ? ` (${formatCount(t.count)})` : ""}</a>)}<a className="category-chip" href="/category/">All topics A–Z →</a></div>
      </article>
      <article className="content-section"><h3>Curated collections</h3>
        <p>Hand-built shelves that union a few related catalogue searches into one deduplicated page, each with its own static hub.</p>
        <ul>{COLLECTIONS.map((c) => <li key={c.slug}><a href={`/category/${c.slug}/`}>{c.name}</a> — {c.blurb}</li>)}</ul>
      </article>
      <article className="content-section"><h3>By length, type and recency</h3>
        <p>Quick ways into the live catalogue: <a href="/?duration=short">short clips (under 10 minutes)</a>, <a href="/?duration=medium">10–30 minutes</a>, <a href="/?duration=long">features (30+ minutes)</a>, <a href="/?production=homemade">homemade listings</a> or <a href="/?production=professional">professional listings</a> — or the static shelves of <a href="/videos/latest/">newest additions</a> and <a href="/videos/most-popular/">most popular</a>.</p>
      </article>
      {s.topPerformers?.length > 0 && <article className="content-section"><h3>Most-credited performers</h3>
        <p>The performers named on the most stored listings, drawn from listing credits rather than a directory ranking.</p>
        <div className="category-row">{s.topPerformers.map((p) => <a className="category-chip" key={p.name} href={performerPath(p.name)}>{p.name}</a>)}<a className="category-chip" href="/performers">Performer directory →</a></div>
      </article>}
    </div>
  </section>;
}

// Standalone written content that stays on the page after hydration, so the
// site's own copy does not disappear when React replaces the prerendered HTML.
function EditorialSections() {
  return <section className="content-sections" id="about-afterdark">
    <div className="section-heading"><div><span className="eyebrow">ABOUT THIS SITE</span><h2>What you are looking at</h2></div></div>
    {EDITORIAL.sections.map(s=><article className="content-section" key={s.heading}><h3>{s.heading}</h3><p>{s.body}</p></article>)}
    <div className="faq-block"><h3>Questions</h3>{EDITORIAL.faq.map(f=><details key={f.q}><summary>{f.q}</summary><p>{f.a}</p></details>)}</div>
    <section className="welcome-block" id="welcome">
      <h3>{EDITORIAL.welcome.heading}</h3>
      <p>{EDITORIAL.welcome.body}</p>
    </section>
  </section>;
}

// A performer card. The directory API supplies no pictures, so the image is
// resolved separately (src/performers.js) from thumbnails tagged with the
// performer; until then — or if nothing resolves — an initials tile is shown.
function PerformerCard({ performer, thumb: knownThumb, baked }) {
  const [thumb,setThumb]=useState(knownThumb||"");
  const [failed,setFailed]=useState(false);
  const hue=hueOf(performer.name);
  useEffect(()=>{
    if(knownThumb){setThumb(knownThumb);return;}
    if(performer.thumb){setThumb(performer.thumb);return;}
    let active=true;
    resolvePerformerImage({...performer,miss:baked?.miss,checkedAt:baked?.checkedAt}).then(url=>{if(active&&url)setThumb(url);}).catch(()=>{});
    return ()=>{active=false;};
  },[performer.id,performer.name,knownThumb,performer.thumb,baked?.miss,baked?.checkedAt]);
  const showImage=thumb&&!failed;
  // The card opens the profile on this site, not the source page. The exit is
  // kept as its own explicit link so a reader is never sent away by a mis-tap.
  return <article className={`performer-card ${showImage?"has-photo":"no-photo"}`}>
    <a className="performer-open" href={performerPath(performer.name)} onClick={()=>rememberPerformerRecord(performer)}>
      <span className="performer-photo" style={showImage?undefined:{background:`linear-gradient(135deg,hsl(${hue} 45% 32%),hsl(${(hue+40)%360} 40% 20%))`}}>
        {showImage
          ? <img src={thumb} alt={`${performer.name} — thumbnail from a listing`} loading="lazy" decoding="async" onError={()=>setFailed(true)}/>
          : <span className="performer-initials" aria-hidden="true">{initialsOf(performer.name)}</span>}
      </span>
      <span className="performer-body">
        <strong>{performer.name}</strong>
        {performer.gender&&<small className="performer-gender">{performer.gender==="male"?"Male performer":"Female performer"}</small>}
        <small>{compact(performer.videos)} listings · {compact(performer.photos)} photos</small>
        <small className="performer-card-cta">Videos and photos →</small>
      </span>
    </a>
    {performer.url&&<a className="performer-link-icon" href={performer.url} target="_blank" rel="noreferrer nofollow" title="Open this performer's page at the source (leaves AfterDark)" aria-label={`Open ${performer.name} at the source (leaves AfterDark)`}><ExternalLink size={13}/></a>}
  </article>;
}

function PerformersPage() {
  // Prerender-seeded first paint: the stored directory embedded in the
  // static /performers/ document renders instantly (and survives a failed
  // live refresh), then the live /pornstars/ page replaces it. Deep links
  // carry ?page=N, as robots.txt allows.
  const initialPage=Math.max(1, Number(new URLSearchParams(window.location.search).get("page")) || 1);
  const bakedPerformers = useMemo(() => readPrerenderPerformersData(), []);
  const seeded = initialPage===1 ? bakedPerformers : [];
  const [items,setItems]=useState(seeded),[page,setPage]=useState(initialPage),[totalPages,setTotalPages]=useState(1),[loading,setLoading]=useState(seeded.length===0),[error,setError]=useState("");
  const [names,setNames]=useState({}),[count,setCount]=useState(seeded.length);
  const [reload,setReload]=useState(0);
  const firstFetch=useRef(true);
  function loadPage(next){
    const target=Math.max(1,next);
    setPage(target);setReload(n=>n+1);
    if(target!==page) window.history.pushState({}, "", target>1?`/performers?page=${target}`:"/performers");
  }
  // Back/forward between ?page= URLs re-pages the directory.
  useEffect(()=>{
    const onPop=()=>{
      const nextPage=Math.max(1, Number(new URLSearchParams(window.location.search).get("page")) || 1);
      setPage(prev=>prev===nextPage?prev:nextPage);
    };
    window.addEventListener("popstate",onPop);
    return ()=>window.removeEventListener("popstate",onPop);
  },[]);
  // Stored thumbnails and misses are seeded once, before the first request.
  const primed=useRef(false);
  if(!primed.current){primePerformerImages(bakedPerformers);primed.current=true;}
  // Canonical/OG/title parity for client-side arrivals (static document
  // already carries them; nodes created if reached via the SPA shell).
  useEffect(()=>{
    const previous=document.title;
    const title="Pornstars — browse the adult performer directory — AfterDark";
    document.title=title;
    const pageUrl=`${SITE.baseUrl}/performers/`;
    const descriptionText="Browse performers from the adult catalogue directory, most popular first, with pictures drawn from listing thumbnails. Adults only, 18+.";
    const changes=[];
    const update=(selector,attribute,value)=>{
      let node=document.head.querySelector(selector);
      const created=!node;
      if(!node){
        node=document.createElement(selector.startsWith("link")?"link":"meta");
        const match=selector.match(/\[(name|property|rel)="([^"]+)"/);
        if(match) node.setAttribute(match[1],match[2]);
        document.head.appendChild(node);
      }
      changes.push({node,attribute,old:node.getAttribute(attribute),created});
      node.setAttribute(attribute,value);
    };
    update('link[rel="canonical"]',"href",pageUrl);
    update('meta[property="og:title"]',"content",title);
    update('meta[property="og:description"]',"content",descriptionText);
    update('meta[property="og:url"]',"content",pageUrl);
    update('meta[property="og:type"]',"content","website");
    update('meta[property="og:image"]',"content",`${SITE.baseUrl}/og-cover.jpg`);
    return ()=>{
      document.title=previous;
      changes.forEach(({node,attribute,old,created})=>{
        if(created) node.remove();
        else if(old==null) node.removeAttribute(attribute);
        else node.setAttribute(attribute,old);
      });
    };
  },[]);
  // Robots parity: untouched while loading (the static directive stands),
  // then index only when the directory actually returned performers.
  useEffect(()=>{
    if(loading) return undefined;
    let node=document.head.querySelector('meta[name="robots"]');
    const created=!node;
    if(!node){
      node=document.createElement("meta");
      node.setAttribute("name","robots");
      document.head.appendChild(node);
    }
    const previous=node.getAttribute("content");
    node.setAttribute("content",items.length>0?"index,follow":"noindex,follow");
    return ()=>{
      if(created) node.remove();
      else if(previous==null) node.removeAttribute("content");
      else node.setAttribute("content",previous);
    };
  },[loading,items.length]);
  useEffect(()=>{
    let active=true;
    // Keep the prerender-seeded grid on screen during the first refresh;
    // later navigations show the usual loading grid.
    if(firstFetch.current){ firstFetch.current=false; if(items.length===0) setLoading(true); }
    else setLoading(true);
    setError("");
    getPerformers({page,perPage:60}).then(d=>{
      if(!active)return;
      const pages=Number(d.total_pages)||1;
      if(page>pages){ setTotalPages(pages); loadPage(pages); return; }
      const list=d.pornstars||[];
      setItems(list);setTotalPages(pages);setCount(d.total_count||0);
      // Resolve pictures in the background, in small batches, so the grid paints first.
      resolvePerformerImages(list).then(map=>{if(active)setNames(Object.fromEntries(map));}).catch(()=>{});
    }).catch(e=>{
      if(!active)return;
      setError(e.message);
      // Live directory unreachable: fall back to the stored directory
      // embedded in this document (page 1 is that directory's page).
      if(page===1 && bakedPerformers.length){ setItems(bakedPerformers); setCount(bakedPerformers.length); }
    }).finally(()=>active&&setLoading(false));
    return ()=>{active=false;};
  },[page,reload]);
  // Performer thumbnails stored in the archive directory are a free,
  // instant fallback.
  const bakedByName=useMemo(()=>Object.fromEntries(bakedPerformers.map(p=>[p.name,p])),[bakedPerformers]);
  const photoCount=items.filter(p=>names[p.id]||bakedByName[p.name]?.thumb||p.thumb).length;
  return <main className="directory-page"><div className="section-heading"><div><span className="eyebrow">DIRECTORY</span><h1>Pornstars</h1><p className="subtle">The {count?compact(count)+" ":"public "}performer index, most popular first. Pictures come from listing thumbnails — the directory API does not publish profile photos.</p></div></div>
    {error&&<div className="error-panel"><p>{error}</p><button onClick={()=>loadPage(page)}>Try again</button></div>}
    {loading?<div className="loading-grid">{Array.from({length:12}).map((_,i)=><div className="skeleton" key={i}><div/><span/></div>)}</div>:<div className="performer-grid">{items.map(p=><PerformerCard key={p.id} performer={p} thumb={names[p.id]||bakedByName[p.name]?.thumb||p.thumb||""} baked={bakedByName[p.name]}/>)}</div>}
    {!loading&&!error&&items.length===0&&<div className="empty-state"><Users size={28}/><h3>No performers returned</h3><p>The directory did not return any entries. Try again in a moment.</p></div>}
    {!loading&&!error&&items.length>0&&<p className="subtle performer-note">{photoCount} of {items.length} cards on this page resolved a listing thumbnail; the rest show initials.</p>}
    <div className="pagination"><button disabled={page<=1||loading} onClick={()=>loadPage(page-1)}><ChevronLeft size={17}/> Previous</button><span>Page <b>{page}</b> of {totalPages}</span><button disabled={page>=totalPages||loading} onClick={()=>loadPage(page+1)}>Next <ChevronRight size={17}/></button></div>
  </main>;
}

// Dense catalogue browser. The search endpoint holds millions of listings but
// the homepage shows 48; this page pulls 60 at a time and appends, so browsing
// does not mean paging one screen at a time.
const HOME_PAGE_SIZE = 48;
const BROWSE_PAGE_SIZE = 60;
const BROWSE_ORDERS = SORTS;

function BrowsePage({ initialTopic, initialSort = DEFAULT_SORT, sortPage = false, savedIds, toggleSave, ageOk }) {
  const sortLabel = SORTS.find(([v]) => v === initialSort)?.[1];
  useEffect(() => {
    const previous = document.title;
    const title = `${sortLabel} videos — AfterDark`;
    if (sortPage) document.title = title;
    let canonical = document.querySelector('link[rel="canonical"]');
    const createdCanonical = !canonical;
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    const description = document.querySelector('meta[name="description"]');
    const oldCanonical = canonical?.getAttribute("href");
    const oldDescription = description?.getAttribute("content");
    const sortDescription = `${sortLabel} videos in the AfterDark catalogue. Browse listings and search this collection. Adults only, 18+.`;
    // Canonical (and og:url) always name this exact browser URL: the sort
    // collection, a topic browser, or the catalogue root.
    const pageUrl = sortPage
      ? `${SITE.baseUrl}/videos/${initialSort}/`
      : initialTopic
        ? `${SITE.baseUrl}/browse/${String(initialTopic).toLowerCase()}/`
        : `${SITE.baseUrl}/browse/`;
    canonical?.setAttribute("href", pageUrl);
    if (sortPage) description?.setAttribute("content", sortDescription);
    // Keep the five core OG tags in sync for client-side arrivals/shares.
    const ogNodes = ["og:title", "og:description", "og:url", "og:type", "og:image"]
      .map((prop) => document.head.querySelector(`meta[property="${prop}"]`));
    const oldOg = ogNodes.map((node) => node?.getAttribute("content"));
    const setOg = (i, value) => ogNodes[i]?.setAttribute("content", value);
    if (sortPage) {
      setOg(0, title);
      setOg(1, sortDescription);
    }
    setOg(2, pageUrl);
    if (sortPage) {
      setOg(3, "website");
      setOg(4, `${SITE.baseUrl}/og-cover.jpg`);
    }
    return () => {
      document.title = previous;
      if (createdCanonical) canonical?.remove();
      else if (oldCanonical != null) canonical?.setAttribute("href", oldCanonical);
      if (oldDescription != null) description?.setAttribute("content", oldDescription);
      ogNodes.forEach((node, i) => {
        if (oldOg[i] != null) node?.setAttribute("content", oldOg[i]);
      });
    };
  }, [sortPage, sortLabel, initialTopic, initialSort]);
  const [videos,setVideos]=useState([]);
  const [page,setPage]=useState(1);
  const [totalPages,setTotalPages]=useState(1);
  const [totalCount,setTotalCount]=useState(0);
  const [loading,setLoading]=useState(true);
  const [loadingMore,setLoadingMore]=useState(false);
  const [error,setError]=useState("");
  const [query,setQuery]=useState(initialTopic?String(initialTopic).replace(/-/g," "):"");
  const [applied,setApplied]=useState(initialTopic?String(initialTopic).replace(/-/g," "):"all");
  const [order,setOrder]=useState(initialSort);
  const [production,setProduction]=useState(PRODUCTION.ALL);
  const [hidden,setHidden]=useState(0);
  const seen=useRef(new Set());
  const requestId=useRef(0);

  function reset(){seen.current=new Set();setVideos([]);setPage(1);}

  async function fetchPage(nextPage,{append=false}={}){
    const id=++requestId.current;
    append?setLoadingMore(true):setLoading(true);
    setError("");
    try{
      const d=await searchVideos({query:applied,page:nextPage,order,perPage:BROWSE_PAGE_SIZE,fields:"categories"});
      if(id!==requestId.current)return;
      const rows=(Array.isArray(d.videos)?d.videos:[]);
      const fresh=[];
      let droppedByProduction=0;
      for(const v of rows){
        if(!v?.id||seen.current.has(v.id))continue;
        if(!matchesProduction(v,production)){droppedByProduction+=1;continue;}
        seen.current.add(v.id);
        fresh.push(v);
      }
      setVideos(prev=>append?[...prev,...fresh]:fresh);
      setHidden(droppedByProduction);
      setTotalPages(d.total_pages||1);
      setTotalCount(d.total_count||0);
      setPage(nextPage);
    }catch(e){
      if(id===requestId.current)setError(e.message||"Could not load the catalogue.");
    }finally{
      if(id===requestId.current){setLoading(false);setLoadingMore(false);}
    }
  }

  useEffect(()=>{reset();fetchPage(1);},[applied,order,production]);

  function submit(e){e.preventDefault();const term=query.trim()||"all";setApplied(term);}
  function pickTopic(name){setQuery(name);setApplied(name);}
  const canLoadMore=page<totalPages&&videos.length>0&&!loading;

  return <main className="browse-page">
    <div className="section-heading browse-heading">
      <div>
        <span className="eyebrow">CATALOGUE</span>
        <h1>{sortPage ? sortLabel : applied==="all"?"Browse every listing":`Browse “${applied}”`}</h1>
        {sortPage && <nav className="category-row" aria-label="Video collections">{SORTS.map(([v,label]) => <a className="category-chip" key={v} href={`/videos/${v}/`} aria-current={v===initialSort?"page":undefined}>{label}</a>)}</nav>}
        <p className="subtle">{loading?"Loading…":`${compact(totalCount)} listings match. Showing ${videos.length} on this page.`}</p>
      </div>
    </div>

    <div className="browse-controls">
      <form className="browse-search" onSubmit={submit}>
        <Search size={16}/>
        <input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search the catalogue…" aria-label="Search the catalogue"/>
        <button type="submit">Search</button>
      </form>
      <label className="sort-control">Sort by <select value={order} onChange={e=>{if(sortPage) window.location.assign(`/videos/${e.target.value}/`); else setOrder(e.target.value);}}>{BROWSE_ORDERS.map(([v,label])=><option key={v} value={v}>{label}</option>)}</select></label>
      <label className="sort-control">Production <select value={production} onChange={e=>setProduction(e.target.value)}>{PRODUCTION_OPTIONS.map(o=><option key={o.value} value={o.value}>{o.label}</option>)}</select></label>
      {(applied!=="all"||order!==DEFAULT_SORT||production!==PRODUCTION.ALL)&&
        <button className="clear-filter" onClick={()=>{setQuery("");setApplied("all");setOrder(DEFAULT_SORT);setProduction(PRODUCTION.ALL);}}>Reset</button>}
    </div>

    <div className="browse-topics">
      {FALLBACK_CATEGORIES.slice(0,14).map(c=><button key={c.slug} className={`category-chip ${applied.toLowerCase()===c.name.toLowerCase()?"is-active":""}`} onClick={()=>pickTopic(c.name)}>{c.name}</button>)}
      <a className="category-chip" href="/category/">All topics</a>
    </div>

    {error&&<div className="error-panel"><p>{error}</p><button onClick={()=>fetchPage(page,{append:videos.length>0})}>Try again</button></div>}
    {loading&&<div className="loading-grid dense">{Array.from({length:18}).map((_,i)=><div className="skeleton" key={i}><div/><span/><span/></div>)}</div>}
    {!loading&&videos.length>0&&<div className="video-grid dense">{videos.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>}
    {!loading&&videos.length===0&&!error&&<div className="empty-state"><Search size={28}/><h3>Nothing matched</h3><p>Try a broader word, or reset the filters.</p><button className="primary-btn" onClick={()=>{setQuery("");setApplied("all");setOrder(DEFAULT_SORT);setProduction(PRODUCTION.ALL);}}>Reset filters</button></div>}

    {hidden>0&&production!==PRODUCTION.ALL&&<p className="subtle filter-note">Production is derived from category tags, so {hidden} listing{hidden===1?"":"s"} on this batch {hidden===1?"was":"were"} hidden.</p>}

    {canLoadMore&&<div className="browse-more">
      <button className="primary-btn" disabled={loadingMore} onClick={()=>fetchPage(page+1,{append:true})}>
        {loadingMore?"Loading…":`Load ${BROWSE_PAGE_SIZE} more`}
      </button>
      <span className="subtle">Page {page} of {compact(totalPages)} · {compact(totalCount)} listings</span>
    </div>}
    <ListingCreatives enabled={ageOk && !loading && videos.length > 0}/>
  </main>;
}

function SavedPage({ saved, savedIds, toggleSave, ageOk }) {
  useEffect(() => setRobotsMetaTag("noindex,follow"), []);
  // Canonical names this private route itself (restored on exit), so a
  // client-side arrival never leaves the homepage canonical in place.
  useEffect(() => {
    let node = document.head.querySelector('link[rel="canonical"]');
    const created = !node;
    if (!node) {
      node = document.createElement("link");
      node.setAttribute("rel", "canonical");
      document.head.appendChild(node);
    }
    const previous = node.getAttribute("href");
    node.setAttribute("href", `${SITE.baseUrl}/saved`);
    return () => {
      if (created) node.remove();
      else if (previous == null) node.removeAttribute("href");
      else node.setAttribute("href", previous);
    };
  }, []);
  return <main className="directory-page"><div className="section-heading"><div><span className="eyebrow">YOUR LIBRARY</span><h1>Saved listings</h1><p className="subtle">Saved locally in this browser on this device.</p></div></div>
    {saved.length ? <div className="video-grid">{saved.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div> : <div className="empty-state"><BookmarkCheck size={28}/><h3>No saved listings yet</h3><p>Use the heart icon on any listing to add it here.</p><a className="primary-btn" href="/">Explore listings</a></div>}
    <ListingCreatives enabled={ageOk && saved.length > 0}/>
  </main>;
}

// Embedded previews and private windows can deny access to the storage
// properties themselves, not just getItem/setItem. React state still works.
function wasAgeConfirmed() {
  try { return window.sessionStorage.getItem("adult-confirmed") === "yes"; }
  catch { return false; }
}

function readSavedListings() {
  try {
    const items = JSON.parse(window.localStorage.getItem("afterdark-saved") || "[]");
    return Array.isArray(items)
      ? items.filter(v => typeof v?.id === "string" && v.id && typeof v.title === "string")
      : [];
  } catch { return []; }
}

export default function App() {
  const [ageOk, setAgeOk] = useState(wasAgeConfirmed);
  function confirmAge() {
    setAgeOk(true);
    try { window.sessionStorage.setItem("adult-confirmed", "yes"); }
    catch { /* Ask again on the next page load. */ }
  }
  const bakedHome = useMemo(() => {
    const prerender = readPrerenderHomeData();
    return {
      listings: initialHomeListings(prerender),
      topics: initialHomeTopics(prerender),
      stats: initialHomeStats(prerender),
    };
  }, []);
  const [route,setRoute]=useState(routeFromPath);
  useEffect(() => {
    if (route.page === "home") return setRobotsMetaTag("index,follow,max-image-preview:large");
    return undefined;
  }, [route.page]);
  // The homepage's canonical normally ships in the HTML source. But SPA
  // fallback shells ship without one (Google's preferred pattern for
  // JS-set canonicals), and page components that create the link remove
  // it again on unmount — so arriving home by client-side navigation
  // could otherwise leave the page with no canonical at all. Re-create
  // the homepage canonical whenever it's absent here.
  useEffect(() => {
    if (route.page !== "home") return undefined;
    let node = document.head.querySelector('link[rel="canonical"]');
    if (node) return undefined;
    node = document.createElement("link");
    node.setAttribute("rel", "canonical");
    node.setAttribute("href", `${SITE.baseUrl}/`);
    document.head.appendChild(node);
    return () => { node.remove(); };
  }, [route.page]);
  const [videos,setVideos]=useState(()=>bakedHome.listings),[categories,setCategories]=useState(()=>bakedHome.topics),[categoriesError,setCategoriesError]=useState("");
  const [query,setQuery]=useState(""),[activeQuery,setActiveQuery]=useState("all"),[sort,setSort]=useState(DEFAULT_SORT),[duration,setDuration]=useState("all");
  const [page,setPage]=useState(1),[totalPages,setTotalPages]=useState(1),[totalCount,setTotalCount]=useState(()=>bakedHome.listings.length);
  const [hasLoadedLive,setHasLoadedLive]=useState(false);
  const [production,setProduction]=useState(PRODUCTION.ALL);
  const [hiddenByProduction,setHiddenByProduction]=useState(0);
  const [loading,setLoading]=useState(false),[error,setError]=useState(""),[mobileMenu,setMobileMenu]=useState(false);
  const [catalogueFallback,setCatalogueFallback]=useState([]);
  const [categoryTerm,setCategoryTerm]=useState("");
  const [showAllCategories,setShowAllCategories]=useState(false);
  const [sidebarOpen,setSidebarOpen]=useState(false);
  const requestId = useRef(0);
  const [saved, setSaved] = useState(readSavedListings);
  const savedIds=useMemo(()=>saved.map(v=>v.id),[saved]);

  useEffect(()=>{
    // One-time redirect for legacy hash links
    const legacy = legacyHashTarget();
    if (legacy) window.history.replaceState({}, "", legacy);
    // Intercept same-origin clicks on SPA routes -> client-side navigation (no reload)
    const onClick = (e) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || (e.button ?? 0) !== 0) return;
      const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
      if (!a || a.target === "_blank" || a.hasAttribute("download")) return;
      const url = new URL(a.getAttribute("href"), window.location.origin);
      if (url.origin !== window.location.origin) return;
      // In-app keyword search links (/?q=…) -> client-side search, no full reload
      const q = url.searchParams.get("q");
      if (q !== null && url.pathname === "/" && [...url.searchParams.keys()].every(k => k === "q")) {
        e.preventDefault();
        const term = q.trim();
        window.history.pushState({}, "", `/?q=${encodeURIComponent(term)}`);
        window.scrollTo(0, 0);
        setRoute({ page: "home" });
        setQuery(term);
        load({ query: term || "all", page: 1 });
        setMobileMenu(false);
        return;
      }
      // ?page=N on a topic page is a real page of that topic: navigate in-app and
      // let the topic component own the pager.
      if (TOPIC_PATH.test(url.pathname) && url.searchParams.has("page")) {
        e.preventDefault();
        window.history.pushState({}, "", `${url.pathname}?page=${url.searchParams.get("page")}`);
        window.scrollTo(0, 0);
        setRoute(routeFromPath());
        return;
      }
      if (url.hash || (url.search && !LIVE_PATH.test(url.pathname))) return; // let the browser navigate
      if (!isSpaPath(url.pathname)) return; // static pages, legal pages, /category/*, external: normal navigation
      e.preventDefault();
      window.history.pushState({}, "", url.pathname + url.search);
      window.scrollTo(0, 0);
      setRoute(routeFromPath());
      setMobileMenu(false);
    };
    const onPop = () => {
      setRoute(routeFromPath());
      setMobileMenu(false);
      if (window.location.pathname === "/") {
        const params = new URLSearchParams(window.location.search);
        const term = (params.get("q") || "").trim();
        const nextPage = Math.max(1, Number(params.get("page")) || 1);
        const nextSort = SORTS.some(([value]) => value === params.get("sort")) ? params.get("sort") : DEFAULT_SORT;
        const nextDuration = ["all", "short", "medium", "long"].includes(params.get("duration")) ? (params.get("duration") || "all") : "all";
        const nextProduction = ["all", "professional", "homemade"].includes(params.get("production")) ? (params.get("production") || PRODUCTION.ALL) : PRODUCTION.ALL;
        setQuery(term); setDuration(nextDuration); setProduction(nextProduction);
        load({ query: term || "all", page: nextPage, sort: nextSort, duration: nextDuration, production: nextProduction, syncUrl: false });
      }
    };
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", onPop);
    return () => { document.removeEventListener("click", onClick); window.removeEventListener("popstate", onPop); };
  },[]);
  useEffect(() => {
    try { window.localStorage.setItem("afterdark-saved", JSON.stringify(saved)); }
    catch { /* Keep the in-memory list if storage is blocked or full. */ }
  }, [saved]);
  async function load(next={}) {
    const q=next.query??activeQuery,p=next.page??page,s=next.sort??sort,durationValue=next.duration??duration;
    const productionValue=next.production??production;
    const id=++requestId.current;
    setLoading(true);setError("");setHasLoadedLive(true);
    if (next.syncUrl !== false && window.location.pathname === "/") {
      const params = new URLSearchParams();
      if (q !== "all") params.set("q", q);
      if (p > 1) params.set("page", String(p));
      if (s !== DEFAULT_SORT) params.set("sort", s);
      if (durationValue !== "all") params.set("duration", durationValue);
      if (productionValue !== PRODUCTION.ALL) params.set("production", productionValue);
      const search = params.toString();
      const nextUrl = `/${search ? `?${search}` : ""}`;
      if (next.pushHistory) window.history.pushState({}, "", nextUrl);
      else window.history.replaceState({}, "", nextUrl);
    }
    try {
      const lengthBounds = durationValue === "short" ? { maxLength: 10 } : durationValue === "medium" ? { minLength: 10, maxLength: 30 } : durationValue === "long" ? { minLength: 30 } : {};
      // fields=categories is required: production classification reads those tags.
      const d=await searchVideos({query:q,page:p,order:s,perPage:HOME_PAGE_SIZE,fields:"categories",...lengthBounds});
      if(id!==requestId.current)return;
      const seenIds=new Set();
      const all=(Array.isArray(d.videos)?d.videos:[]).filter(v=>{if(!v?.id||seenIds.has(v.id))return false;seenIds.add(v.id);return true;});
      // Production is derived from category tags, not a provider parameter, so
      // it filters the page we already have rather than narrowing the query.
      const uniqueVideos=all.filter(v=>matchesProduction(v,productionValue));
      setHiddenByProduction(productionValue===PRODUCTION.ALL?0:all.length-uniqueVideos.length);
      setVideos(uniqueVideos);setTotalPages(d.total_pages||1);setTotalCount(d.total_count||0);setActiveQuery(q);setPage(p);setSort(s);setDuration(durationValue);setProduction(productionValue);setCatalogueFallback([]);
    } catch(e) {
      if(id!==requestId.current)return;
      setError(e.message||"Could not load listings.");setVideos([]);setCatalogueFallback(bakedHome.listings);
    } finally { if(id===requestId.current)setLoading(false); }
  }
  async function loadCategories(){setCategoriesError("");try{const data=await getCategories();setCategories(data.categories||[]);if(!data.categories?.length)setCategoriesError("No categories were returned by the catalogue.");}catch(error){setCategoriesError(error.message||"Categories could not be loaded.");}}
  function browseCategory(term){const alreadyHome=window.location.pathname==="/";if(!alreadyHome){window.history.pushState({},"","/");setRoute({page:"home"});}setQuery(term);load({query:term,page:1,pushHistory:alreadyHome});window.scrollTo({top:520,behavior:"smooth"});}
  // Do not send live-directory visits (or query parameters) to the video API.
  // A direct deep link still needs to initialise Discover on its first visit.
  const homeStarted = useRef(false);
  useEffect(() => {
    if (!ageOk || route.page !== "home" || homeStarted.current) return;
    homeStarted.current = true;
    // The baked topics already seed the category state (top topics plus the
    // editorial collections), so the live /categories/ refresh is only
    // needed when the build baked none — or via the error panel's retry.
    if (!bakedHome.topics.length) loadCategories();
    if (requestId.current) return; // the search or history handler already started a request
    const params = new URLSearchParams(window.location.search);
    const term = (params.get("q") || "").trim();
    const initialPage = Math.max(1, Number(params.get("page")) || 1);
    const initialSort = SORTS.some(([v]) => v === params.get("sort")) ? params.get("sort") : DEFAULT_SORT;
    const initialDuration = ["short", "medium", "long"].includes(params.get("duration")) ? params.get("duration") : "all";
    const initialProduction = ["professional", "homemade"].includes(params.get("production")) ? params.get("production") : PRODUCTION.ALL;
    setQuery(term); setDuration(initialDuration); setProduction(initialProduction);
    load({ query: term || "all", page: initialPage, sort: initialSort, duration: initialDuration, production: initialProduction });
  }, [ageOk, route.page]);
  // JuicyAds popunder: injected only once the visitor has
  // confirmed they are 18+, so the age gate stays the first thing they see and
  // the "under 18" exit never carries an ad. Idempotent per page load; off in
  // dev/test builds (see src/ads.js).
  useEffect(()=>{if(ageOk)loadAds();},[ageOk]);
  function submitSearch(e){e.preventDefault();const term=query.trim()||"all";const alreadyHome=window.location.pathname==="/";if(!alreadyHome){window.history.pushState({},"","/");setRoute({page:"home"});}load({query:term,page:1,pushHistory:alreadyHome});}
  function toggleSave(video){setSaved(current=>current.some(v=>v.id===video.id)?current.filter(v=>v.id!==video.id):[video,...current]);}
  const heading=useMemo(()=>activeQuery==="all"?"Explore listings":`Results for “${activeQuery}”`,[activeQuery]);
  // One moderation rule for the generated pages, the sitemap and these chips.
  const topicSource=filterSafeTopics(categories.length?categories:(bakedHome.topics.length?bakedHome.topics:FALLBACK_CATEGORIES));
  const suggestedCategories=topicSource.filter(cat=>cat.name.toLowerCase().includes(categoryTerm.trim().toLowerCase()));
  const visibleCategories=showAllCategories||categoryTerm.trim()?suggestedCategories:suggestedCategories.slice(0,14);
  const matchingCollections=COLLECTIONS.filter(c=>!categoryTerm.trim()||c.name.toLowerCase().includes(categoryTerm.trim().toLowerCase())||c.keywords.some(k=>k.includes(categoryTerm.trim().toLowerCase())));
  // Counts come from the prerendered home data (stored archive): the live
  // category endpoint does not publish per-topic totals.
  const topicCounts=useMemo(()=>{
    const counts={};
    const source=bakedHome.topics;
    for(const c of source){
      const key=String(c.name||"").toLowerCase();
      if(!key||!c.count)continue;
      counts[key]=Number(c.count)||0;
    }
    return counts;
  },[bakedHome.topics]);
  return <div className="app-shell">
    <Header live={route.page === "live"} mobileMenu={mobileMenu} setMobileMenu={setMobileMenu} query={query} setQuery={setQuery} submitSearch={submitSearch} savedCount={saved.length}/>
    {/* Display slot: mounted once below the header and left mounted so the
        network keeps ownership of the <ins> it fills. Renders only after the
        gate is accepted, and only in production builds. */}
    {ageOk&&<AdBanner/>}
    {!ageOk&&<AgeGate live={route.page === "live"} check={route.check} onAccept={confirmAge}/>}
    {route.page === "live" && <LiveCams username={route.username} via={route.via} check={route.check} ageOk={ageOk} enabled={LIVE_AVAILABLE}/>}
    {route.page==="video"&&<VideoDetail key={route.id} id={route.id} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk} showLive={ageOk && LIVE_AVAILABLE}/>}
    {route.page==="performers"&&<PerformersPage/>}
    {route.page==="topic"&&<TopicPage key={route.slug} slug={route.slug} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>}
    {route.page==="performer"&&<PerformerProfile key={route.slug} slug={route.slug} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>}
    {route.page==="sort"&&<BrowsePage key={route.sort} initialSort={route.sort} sortPage savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>}
    {route.page==="browse"&&<BrowsePage key={route.topic} initialTopic={route.topic} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>}
    {route.page==="saved"&&<SavedPage saved={saved} savedIds={savedIds} toggleSave={toggleSave} ageOk={ageOk}/>}
    {route.page==="home"&&<div className="home-layout">
      <TopicSidebar topics={suggestedCategories.length?suggestedCategories:topicSource} counts={topicCounts} current={activeQuery==="all"?"":activeQuery} open={sidebarOpen} setOpen={setSidebarOpen} onPick={(name,sortValue)=>{ if(sortValue){load({sort:sortValue,page:1});return;} browseCategory(name); }} production={production} onProduction={v=>load({production:v,page:1})} sort={sort} onSort={v=>load({sort:v,page:1})}/>
      <main className="home-main">
      <section className="category-section" id="topics"><div className="section-heading"><div className="category-title"><span className="eyebrow">POPULAR TOPICS</span><div className="category-title-row"><h1>{SITE.homeH1}</h1>{suggestedCategories.length>12&&!categoryTerm.trim()&&<button className="show-categories" aria-controls="popular-topic-list" aria-expanded={showAllCategories} onClick={()=>setShowAllCategories(v=>!v)}>{showAllCategories?"Show fewer topics":"Show all topics"}</button>}</div></div><label className="category-search"><Search size={15}/><input value={categoryTerm} onChange={e=>setCategoryTerm(e.target.value)} placeholder="Find a category" aria-label="Find a category"/></label></div>
        {categoriesError&&<div className="category-load-error" role="status">Live topic list unavailable — showing saved topic keywords. <button onClick={loadCategories}>Retry</button></div>}
        <div className="category-row" id="popular-topic-list">{visibleCategories.map(cat=>{
          const count=topicCounts[String(cat.name).toLowerCase()];
          const slug=cat.slug || String(cat.name).toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
          // Chips are links to the topic page, so they can be opened in a new tab,
          // shared and crawled; the statically rendered homepage uses the same href.
          return <a key={cat.id||slug} className={`category-chip ${categories.length?"":"muted-chip"}`} href={`/category/${slug}/`} title={count?`${formatCount(count)} ${String(cat.name).toLowerCase()} listings at build time`:`Open the ${cat.name} topic page`}>
            {cat.name}{count?<span className="chip-count">{formatCount(count)}</span>:null}
          </a>;
        })}{visibleCategories.length===0&&matchingCollections.length===0&&<span className="subtle">No matching topics.</span>}</div>
        {matchingCollections.length>0&&<div className="collection-strip" id="curated-collections" aria-label="Curated collections">
          <span className="collection-strip-label">Curated collections:</span>
          <div className="category-row">{matchingCollections.map(c=>
            <a key={c.slug} className="category-chip collection-chip" href={`/category/${c.slug}/`} title={`Curated collection: ${c.keywords.join(", ")}`}>{c.name}</a>
          )}</div>
        </div>}
      </section>
      {ageOk && LIVE_AVAILABLE && <LiveEntry via="home"/>}
      {ageOk && <section className="home-live-embed" aria-labelledby="home-live-title">
        <div className="home-live-heading"><div><span className="eyebrow">LIVE CAMS</span><h2 id="home-live-title">Watch live</h2></div>
          <p className="sponsored-label">Sponsored</p></div>
        <iframe title="Chaturbate live cam" src="https://cbxyz.com/in/?tour=NxHf&campaign=xrPIB&track=embed&disable_sound=1&embed_video_only=0&target=_parent&mobileRedirect=auto"
          width="850" height="523" loading="lazy" allow="autoplay; fullscreen" allowFullScreen referrerPolicy="no-referrer"/>
      </section>}
      <Catalogue ageOk={ageOk} awaitingAgeGate={!ageOk && !hasLoadedLive && !error} browseTopics={topicSource} videos={videos} savedIds={savedIds} toggleSave={toggleSave} loading={loading} error={error} retry={()=>load()} page={page} totalPages={totalPages} totalCount={totalCount} sort={sort} setSort={s=>load({sort:s,page:1})} duration={duration} setDuration={d=>load({duration:d,page:1})} clearDuration={()=>load({duration:"all",page:1})} heading={heading} onPage={p=>{load({page:p});window.scrollTo({top:520,behavior:"smooth"});}} emptyAction={()=>{setQuery("");load({query:"all",page:1});}} fallback={catalogueFallback} production={production} setProduction={p=>load({production:p,page:1})} hiddenByProduction={hiddenByProduction}/>
      <ArchiveBrowseSection stats={bakedHome.stats} topics={bakedHome.topics}/>
      <EditorialSections/>
      <section className="safety" id="safety" style={{marginTop:40}}><div className="safety-icon"><ShieldCheck/></div><div><h3>Adults-only access</h3><p>This interface is intended for adults. Follow applicable local laws, platform terms, and content rights requirements. Do not upload, link to, or promote illegal, non-consensual, or underage material. Report and remove any content that violates the provider's policies.</p></div></section>
      </main>
    </div>}
    {/* Wide leaderboard slot (632x190), above the footer. It renders and bids
        only above 760px, where the creative actually fits. */}
    {ageOk&&<AdBanner slot="leaderboard"/>}
    <footer><a className="footer-brand" href="/">AFTER<span>DARK</span></a><span>Independent discovery interface · {route.page === "live" ? "Live Cams" : "Metadata supplied by Eporner API"}</span><div><a href="/category/">All topics</a><a href="/browse/">Browse</a><a href="/performers/">Pornstars</a><a href="#safety">Safety</a><a href="/about.html">About</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/contact.html">Contact</a><a href="/report.html">Report content</a>{route.page !== "live" && <a href="https://www.eporner.com/api/v2/#terms" target="_blank" rel="noreferrer">API terms</a>}</div></footer>
  </div>;
}
