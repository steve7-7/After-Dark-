import { useEffect, useMemo, useState } from "react";
import {
  Search, Play, Flame, Clock3, Star, ChevronLeft, ChevronRight,
  Menu, X, ShieldCheck, RefreshCw, ArrowLeft, Heart, Users, ExternalLink,
  Eye, CalendarDays, Film, BookmarkCheck
} from "lucide-react";
import { searchVideos, getCategories, getVideoById, getPerformers } from "./api";

const SORTS = [
  ["most-popular", "Most popular"], ["latest", "Recently added"],
  ["top-rated", "Top rated"], ["top-weekly", "Trending this week"],
  ["top-monthly", "Trending this month"], ["longest", "Longest"], ["shortest", "Shortest"],
];
const compact = (n = 0) => Intl.NumberFormat("en", { notation: n >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

const SPA_PATH = /^\/watch\/[A-Za-z0-9]{11}\/?$/;
function isSpaPath(pathname) {
  return pathname === "/" || pathname === "/performers" || pathname === "/saved" || SPA_PATH.test(pathname);
}
function routeFromPath() {
  const path = window.location.pathname || "/";
  const detail = path.match(/^\/watch\/([A-Za-z0-9]{11})\/?$/);
  if (detail) return { page: "video", id: detail[1] };
  if (path.startsWith("/performers")) return { page: "performers" };
  if (path.startsWith("/saved")) return { page: "saved" };
  return { page: "home" };
}
// Legacy hash links (#/video/<id>) -> real paths
function legacyHashTarget() {
  const hash = window.location.hash || "";
  const detail = hash.match(/^#\/video\/([A-Za-z0-9]{11})/);
  if (detail) return `/watch/${detail[1]}/`;
  if (hash.startsWith("#/performers")) return "/performers";
  if (hash.startsWith("#/saved")) return "/saved";
  if (hash === "#/" || hash === "#") return "/";
  return null;
}

function AgeGate({ onAccept }) {
  return <div className="gate"><div className="gate-card">
    <div className="brand-mark">AD</div><p className="eyebrow">AGE-RESTRICTED WEBSITE</p>
    <h1>Adults only</h1>
    <p className="gate-copy">This website is intended only for adults who are at least 18 years old, or the age of majority where they live.</p>
    <div className="gate-actions"><button className="primary-btn" onClick={onAccept}>I am 18 or older</button><button className="quiet-btn" onClick={() => window.location.href = "https://www.google.com/"}>I am under 18</button></div>
    <p className="gate-note"><ShieldCheck size={14}/> Age confirmation is a basic front-end gate, not legally sufficient age verification.</p>
  </div></div>;
}

function VideoCard({ video, saved, onToggleSave }) {
  const thumb = video.default_thumb?.src;
  return <article className="video-card">
    <a className="video-open" href={`/watch/${video.id}/`} aria-label={`Open details for ${video.title}`}>
      <div className="thumb-wrap">
        {thumb ? <img src={thumb} alt="" loading="lazy"/> : <div className="thumb-placeholder"><Play/></div>}
        <span className="duration">{video.length_min || "—"}</span><span className="play-overlay"><Play fill="currentColor" size={25}/></span>
      </div>
      <div className="video-info"><h3 title={video.title}>{video.title}</h3>
        <div className="video-meta"><span><Eye size={13}/> {compact(video.views)} views</span><span><Star size={13}/> {video.rate || "—"}</span></div>
      </div>
    </a>
    <button className={`save-btn ${saved ? "is-saved" : ""}`} onClick={() => onToggleSave(video)} aria-label={saved ? "Remove saved video" : "Save video"}><Heart size={15} fill={saved ? "currentColor" : "none"}/></button>
  </article>;
}

function Header({ mobileMenu, setMobileMenu, query, setQuery, submitSearch, savedCount }) {
  return <>
    <div className="notice"><ShieldCheck size={14}/> Adults only · Browse responsibly · <a href="#safety">Safety information</a></div>
    <header className="topbar">
      <a className="brand" href="/"><span className="brand-mark">AD</span><span>AFTER<span className="brand-accent">DARK</span><small>VIDEO DISCOVERY</small></span></a>
      <nav className={mobileMenu ? "nav open" : "nav"}>
        <a href="/" onClick={() => setMobileMenu(false)}><Flame size={16}/> Discover</a>
        <a href="/performers" onClick={() => setMobileMenu(false)}><Users size={15}/> Performers</a>
        <a href="/saved" onClick={() => setMobileMenu(false)}><Heart size={15}/> Saved ({savedCount})</a>
      </nav>
      <form className="searchbar" onSubmit={submitSearch}><Search size={18}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search videos..." aria-label="Search videos"/><button type="submit">Search</button></form>
      <button className="mobile-menu" onClick={() => setMobileMenu(v => !v)} aria-label="Toggle menu">{mobileMenu ? <X/> : <Menu/>}</button>
    </header>
  </>;
}

function Catalogue({ videos, savedIds, toggleSave, loading, error, retry, page, totalPages, totalCount, sort, setSort, heading, onPage, emptyAction }) {
  return <section className="catalogue" id="popular">
    <div className="section-heading catalogue-heading"><div><span className="eyebrow">THE COLLECTION</span><h2>{heading}</h2><p className="subtle">{compact(totalCount)} listings available</p></div>
      <label className="sort-control">Sort by <select value={sort} onChange={e => setSort(e.target.value)}>{SORTS.map(([v,label]) => <option value={v} key={v}>{label}</option>)}</select></label>
    </div>
    {error && <div className="error-panel"><p>{error}</p><button onClick={retry}>Try again</button></div>}
    {loading && <div className="loading-grid">{Array.from({length:8}).map((_,i)=><div className="skeleton" key={i}><div/><span/><span/></div>)}</div>}
    {!loading && !error && videos.length > 0 && <div className="video-grid">{videos.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>}
    {!loading && !error && videos.length === 0 && <div className="empty-state"><Search size={28}/><h3>No listings found</h3><p>Try another search phrase or browse the catalogue.</p><button className="primary-btn" onClick={emptyAction}>Show all listings</button></div>}
    <div className="pagination"><button disabled={page<=1 || loading} onClick={()=>onPage(page-1)}><ChevronLeft size={17}/> Previous</button><span>Page <b>{page}</b> of {Math.max(totalPages,1)}</span><button disabled={page>=totalPages || loading} onClick={()=>onPage(page+1)}>Next <ChevronRight size={17}/></button></div>
  </section>;
}

function VideoDetail({ id, savedIds, toggleSave }) {
  const [video,setVideo]=useState(null), [loading,setLoading]=useState(true), [error,setError]=useState("");
  useEffect(()=>{let active=true; setLoading(true); getVideoById(id).then(v=>{if(active){setVideo(v);setError(v?"":"This listing is unavailable or has been removed.");}}).catch(e=>active&&setError(e.message)).finally(()=>active&&setLoading(false)); return ()=>{active=false;};},[id]);
  if(loading) return <div className="detail-loading"><div className="skeleton-player"/><p>Loading listing details…</p></div>;
  if(error || !video) return <div className="detail-empty"><a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a><h2>Listing unavailable</h2><p>{error || "This listing could not be found."}</p></div>;
  const saved=savedIds.includes(video.id);
  return <main className="detail-page">
    <a className="back-link" href="/"><ArrowLeft size={16}/> Back to discover</a>
    <div className="detail-layout">
      <div className="player-column">
        <div className="player-frame"><iframe src={video.embed} title={video.title} allow="autoplay; fullscreen; picture-in-picture" allowFullScreen referrerPolicy="strict-origin-when-cross-origin"/></div>
        <h1>{video.title}</h1>
        <div className="detail-actions"><span><Eye size={15}/> {compact(video.views)} views</span><span><Star size={15}/> {video.rate || "—"}</span><span><Clock3 size={15}/> {video.length_min || "—"}</span><button className={saved?"is-saved":""} onClick={()=>toggleSave(video)}><Heart size={15} fill={saved?"currentColor":"none"}/>{saved?"Saved":"Save listing"}</button></div>
        <section className="detail-panel"><h3>Listing information</h3><p><CalendarDays size={15}/> Added: {video.added || "Not provided"}</p><p><Film size={15}/> ID: {video.id}</p>{video.quality && <p><Star size={15}/> Quality: {video.quality.hd ? "HD" : "Standard"}{video.quality.fps ? ` · ${video.quality.fps} FPS` : ""}</p>}
          {video.keywords && <div className="keyword-list">{video.keywords.split(",").map(k=><a rel="nofollow" key={k} href={`/?q=${encodeURIComponent(k.trim())}`}>{k.trim()}</a>)}</div>}
        </section>
        {video.categories?.length>0 && <section className="detail-panel"><h3>Appears in</h3><div className="category-row">{video.categories.map(c=><a className="category-chip" key={c.id} href={c.slug?`/category/${encodeURIComponent(c.slug)}/`:`/?q=${encodeURIComponent(c.name)}`}>{c.name}</a>)}</div></section>}
        {video.pornstars?.length>0 && <section className="detail-panel"><h3>Performers</h3><div className="performer-tags">{video.pornstars.map(p=><span key={p.id}>{p.name}</span>)}</div></section>}
      </div>
      <aside className="detail-sidebar"><div className="side-note"><ShieldCheck/><h3>Browse responsibly</h3><p>Only access lawful material involving consenting adults. Use the provider's reporting and removal processes for policy violations.</p></div><a className="external-link" href={video.url} target="_blank" rel="noreferrer">Open source page <ExternalLink size={14}/></a></aside>
    </div>
  </main>;
}

function PerformersPage() {
  const [items,setItems]=useState([]),[page,setPage]=useState(1),[totalPages,setTotalPages]=useState(1),[loading,setLoading]=useState(true),[error,setError]=useState("");
  useEffect(()=>{let active=true;setLoading(true);getPerformers({page,perPage:36}).then(d=>{if(active){setItems(d.pornstars||[]);setTotalPages(d.total_pages||1);}}).catch(e=>active&&setError(e.message)).finally(()=>active&&setLoading(false));return()=>{active=false;};},[page]);
  return <main className="directory-page"><div className="section-heading"><div><span className="eyebrow">DIRECTORY</span><h1>Performers</h1><p className="subtle">Browse the public performer index returned by the API.</p></div></div>
    {error&&<div className="error-panel">{error}</div>}
    {loading?<div className="loading-grid">{Array.from({length:12}).map((_,i)=><div className="skeleton" key={i}><div/><span/></div>)}</div>:<div className="performer-grid">{items.map(p=><a className="performer-card" key={p.id} href={p.url} target="_blank" rel="noreferrer"><span className="performer-avatar"><Users/></span><strong>{p.name}</strong><small>{compact(p.videos)} listings · {compact(p.photos)} photos</small><ExternalLink size={13}/></a>)}</div>}
    <div className="pagination"><button disabled={page<=1||loading} onClick={()=>setPage(p=>p-1)}><ChevronLeft size={17}/> Previous</button><span>Page <b>{page}</b> of {totalPages}</span><button disabled={page>=totalPages||loading} onClick={()=>setPage(p=>p+1)}>Next <ChevronRight size={17}/></button></div>
  </main>;
}

function SavedPage({ saved, savedIds, toggleSave }) {
  return <main className="directory-page"><div className="section-heading"><div><span className="eyebrow">YOUR LIBRARY</span><h1>Saved listings</h1><p className="subtle">Saved locally in this browser on this device.</p></div></div>
    {saved.length ? <div className="video-grid">{saved.map(v=><VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div> : <div className="empty-state"><BookmarkCheck size={28}/><h3>No saved listings yet</h3><p>Use the heart icon on any listing to add it here.</p><a className="primary-btn" href="/">Explore listings</a></div>}
  </main>;
}

export default function App() {
  const [ageOk,setAgeOk]=useState(()=>sessionStorage.getItem("adult-confirmed")==="yes");
  const [route,setRoute]=useState(routeFromPath);
  const [videos,setVideos]=useState([]),[categories,setCategories]=useState([]);
  const [query,setQuery]=useState(""),[activeQuery,setActiveQuery]=useState("all"),[sort,setSort]=useState("most-popular");
  const [page,setPage]=useState(1),[totalPages,setTotalPages]=useState(1),[totalCount,setTotalCount]=useState(0);
  const [loading,setLoading]=useState(false),[error,setError]=useState(""),[mobileMenu,setMobileMenu]=useState(false);
  const [saved,setSaved]=useState(()=>{try{return JSON.parse(localStorage.getItem("afterdark-saved")||"[]");}catch{return[];}});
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
      if (url.search || url.hash) return; // other query/fragment links: let the browser navigate
      if (!isSpaPath(url.pathname)) return; // static pages, legal pages, /category/*, external: normal navigation
      e.preventDefault();
      window.history.pushState({}, "", url.pathname);
      window.scrollTo(0, 0);
      setRoute(routeFromPath());
      setMobileMenu(false);
    };
    const onPop = () => {
      setRoute(routeFromPath());
      setMobileMenu(false);
      const q = new URLSearchParams(window.location.search).get("q");
      if (q !== null) { const term = q.trim(); setQuery(term); load({ query: term || "all", page: 1 }); }
    };
    document.addEventListener("click", onClick);
    window.addEventListener("popstate", onPop);
    return () => { document.removeEventListener("click", onClick); window.removeEventListener("popstate", onPop); };
  },[]);
  useEffect(()=>{localStorage.setItem("afterdark-saved",JSON.stringify(saved));},[saved]);
  async function load(next={}) {
    const q=next.query??activeQuery,p=next.page??page,s=next.sort??sort;
    setLoading(true);setError("");
    try {const d=await searchVideos({query:q,page:p,order:s,perPage:24});setVideos(d.videos||[]);setTotalPages(d.total_pages||1);setTotalCount(d.total_count||0);setActiveQuery(q);setPage(p);setSort(s);}
    catch(e){setError(e.message||"Could not load listings.");setVideos([]);}finally{setLoading(false);}
  }
  useEffect(()=>{if(!ageOk)return;const q=new URLSearchParams(window.location.search).get("q");const initial=q&&q.trim()?q.trim():"all";if(q){window.history.replaceState({},"","/");setQuery(initial==="all"?"":initial);}load({query:initial,page:1});getCategories().then(d=>setCategories(d.categories||[])).catch(()=>{});},[ageOk]);
  function submitSearch(e){e.preventDefault();load({query:query.trim()||"all",page:1});if(window.location.pathname!=="/"){window.history.pushState({},"","/");setRoute({page:"home"});}}
  function toggleSave(video){setSaved(current=>current.some(v=>v.id===video.id)?current.filter(v=>v.id!==video.id):[video,...current]);}
  const heading=useMemo(()=>activeQuery==="all"?"Explore listings":`Results for “${activeQuery}”`,[activeQuery]);
  if(!ageOk)return <AgeGate onAccept={()=>{sessionStorage.setItem("adult-confirmed","yes");setAgeOk(true);}}/>;
  return <div className="app-shell">
    <Header mobileMenu={mobileMenu} setMobileMenu={setMobileMenu} query={query} setQuery={setQuery} submitSearch={submitSearch} savedCount={saved.length}/>
    {route.page==="video"&&<VideoDetail id={route.id} savedIds={savedIds} toggleSave={toggleSave}/>}
    {route.page==="performers"&&<PerformersPage/>}
    {route.page==="saved"&&<SavedPage saved={saved} savedIds={savedIds} toggleSave={toggleSave}/>}
    {route.page==="home"&&<main>
      <section className="hero" id="discover"><div className="hero-content"><span className="hero-kicker"><span className="live-dot"/> VIDEO DISCOVERY</span><h1>Find what you're<br/><em>looking for.</em></h1><p>Explore a searchable catalogue with popular, newly added and highly rated listings.</p>
        <form className="hero-search" onSubmit={submitSearch}><Search size={20}/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search the catalogue..." aria-label="Search catalogue"/><button type="submit"><Search size={17}/> Explore</button></form>
        <div className="hero-foot"><span><ShieldCheck size={14}/> 18+ audience</span><span><RefreshCw size={14}/> Live catalogue results</span></div></div>
        <div className="hero-art" aria-hidden="true"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-core"><Play fill="currentColor" size={42}/></div><div className="art-tag tag-one">DISCOVER</div><div className="art-tag tag-two">EXPLORE</div></div>
      </section>
      <section className="category-section"><div className="section-heading"><div><span className="eyebrow">BROWSE BY TOPIC</span><h2>Popular categories</h2></div><span className="subtle">Choose a category to explore</span></div>
        <div className="category-row">{categories.slice(0,12).map(cat=>cat.slug?<a key={cat.id} className="category-chip" href={`/category/${encodeURIComponent(cat.slug)}/`}>{cat.name}<span>↗</span></a>:<button key={cat.id} className="category-chip" onClick={()=>{setQuery(cat.name);load({query:cat.name,page:1});}}>{cat.name}</button>)}{categories.length===0&&["Trending","Popular","New releases","Top rated"].map(x=><span className="category-chip muted-chip" key={x}>{x}</span>)}</div>
      </section>
      <Catalogue videos={videos} savedIds={savedIds} toggleSave={toggleSave} loading={loading} error={error} retry={()=>load()} page={page} totalPages={totalPages} totalCount={totalCount} sort={sort} setSort={s=>load({sort:s,page:1})} heading={heading} onPage={p=>{load({page:p});window.scrollTo({top:520,behavior:"smooth"});}} emptyAction={()=>{setQuery("");load({query:"all",page:1});}}/>
      <section className="safety" id="safety"><div className="safety-icon"><ShieldCheck/></div><div><h3>Adults-only access</h3><p>This interface is intended for adults. Follow applicable local laws, platform terms, and content rights requirements. Do not upload, link to, or promote illegal, non-consensual, or underage material. Report and remove any content that violates the provider's policies.</p></div></section>
    </main>}
    <footer><a className="footer-brand" href="/">AFTER<span>DARK</span></a><span>Independent discovery interface · Metadata supplied by Eporner API</span><div><a href="/category/">All categories</a><a href="#safety">Safety</a><a href="/about.html">About</a><a href="/privacy.html">Privacy</a><a href="/terms.html">Terms</a><a href="/contact.html">Contact</a><a href="/report.html">Report content</a><a href="https://www.eporner.com/api/v2/#terms" target="_blank" rel="noreferrer">API terms</a></div></footer>
  </div>;
}
