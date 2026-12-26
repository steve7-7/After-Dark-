// Performer profile page.
//
// The point of this page is that a visitor can see a performer's listings and
// pictures without leaving the site: the videos play in the in-app watch page,
// and the gallery opens in a lightbox here. The one deliberate exit — the
// performer's page at the source — is labelled as an exit.
//
// Data rules are documented in ./performer-profile.js: every listing shown has
// been matched to the performer by the provider's own signals, and every image
// is a listing thumbnail or a frame the provider sampled from a listing.

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft, ArrowUpRight, CalendarDays, ChevronLeft, ChevronRight, Eye, Film,
  ExternalLink, Heart, ImageOff, Images, Loader2, Play, Star, X,
} from "lucide-react";
import VideoCard from "./VideoCard";
import ListingCreatives from "./ListingCreatives";
import {
  fetchPerformerRecord, fetchPerformerVideos, performerCopy, topicsFor,
} from "./performer-profile";
import {
  hueOf, initialsOf, nameFromSlug, performerSlug, resolvePerformerImage, sourcePerformerUrl,
} from "./performers";
import { galleryFromVideos, loadFramesForVideos } from "./photos";
import { SITE, readPrerenderProfileData } from "./content";
import { watchPath } from "./watch-index.js";

const compact = (n = 0) => Intl.NumberFormat("en", { notation: Number(n) >= 10000 ? "compact" : "standard", maximumFractionDigits: 1 }).format(Number(n) || 0);

const TABS = [
  ["videos", "Videos"],
  ["photos", "Photos"],
];

function ProfileCover({ name, cover, onOpen }) {
  const [src, setSrc] = useState(cover || "");
  const [failed, setFailed] = useState(false);
  const hue = hueOf(name);
  useEffect(() => {
    setSrc(cover || "");
    setFailed(false);
    if (cover) return undefined;
    let active = true;
    resolvePerformerImage({ name }).then((url) => { if (active && url) setSrc(url); }).catch(() => {});
    return () => { active = false; };
  }, [name, cover]);
  const show = src && !failed;
  return <button
    type="button"
    className={`profile-cover ${show ? "has-photo" : "no-photo"}`}
    onClick={onOpen}
    title={show ? "View the photo gallery" : "No picture resolved for this performer yet"}
    style={show ? undefined : { background: `linear-gradient(150deg,hsl(${hue} 45% 32%),hsl(${(hue + 40) % 360} 40% 18%))` }}
  >
    {show
      ? <img src={src} alt={`${name} — listing thumbnail`} onError={() => setFailed(true)} />
      : <span className="profile-initials" aria-hidden="true">{initialsOf(name)}</span>}
    {show && <span className="profile-cover-hint"><Images size={14}/> Gallery</span>}
  </button>;
}

function Lightbox({ items, index, onClose, onIndex }) {
  const closeRef = useRef(null);
  const item = items[index];
  const step = useCallback((delta) => {
    if (items.length < 2) return;
    onIndex((index + delta + items.length) % items.length);
  }, [index, items.length, onIndex]);

  useEffect(() => {
    const onKey = (event) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowRight") step(1);
      else if (event.key === "ArrowLeft") step(-1);
    };
    document.addEventListener("keydown", onKey);
    closeRef.current?.focus();
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = previous;
    };
  }, [onClose, step]);

  if (!item) return null;
  return <div className="lightbox" role="dialog" aria-modal="true" aria-label="Photo gallery" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="lightbox-bar">
      <span>{index + 1} / {items.length}</span>
      <button ref={closeRef} type="button" className="lightbox-close" onClick={onClose} aria-label="Close gallery"><X size={18}/></button>
    </div>
    <div className="lightbox-stage">
      {items.length > 1 && <button type="button" className="lightbox-step prev" onClick={() => step(-1)} aria-label="Previous image"><ChevronLeft size={22}/></button>}
      <img src={item.src} alt={item.label} />
      {items.length > 1 && <button type="button" className="lightbox-step next" onClick={() => step(1)} aria-label="Next image"><ChevronRight size={22}/></button>}
    </div>
    <div className="lightbox-caption">
      <span>{item.label}</span>
      {item.videoId && <a href={watchPath(item.videoId, item.title)} onClick={onClose}>Open the listing <ArrowUpRight size={13}/></a>}
    </div>
  </div>;
}

function ProfileLoading() {
  return <main className="profile-page">
    <div className="profile-loading">
      <div className="skeleton-profile-cover"/>
      <div><div className="skeleton-line wide"/><div className="skeleton-line"/><div className="skeleton-line short"/></div>
    </div>
    <div className="loading-grid dense">{Array.from({ length: 12 }).map((_, i) => <div className="skeleton" key={i}><div/><span/><span/></div>)}</div>
  </main>;
}

export default function PerformerProfile({ slug, savedIds = [], toggleSave = () => {}, ageOk = false }) {
  const initialName = useMemo(() => nameFromSlug(slug), [slug]);
  // A profile embedded in the prerendered document paints immediately and
  // still works offline; the live request below then replaces it when it
  // succeeds.
  const baked = useMemo(() => readPrerenderProfileData(slug), [slug]);
  const [record, setRecord] = useState(baked
    ? { id: baked.id, name: baked.name, gender: baked.gender, videos: baked.videos, photos: baked.photos, url: baked.url, found: true }
    : null);
  const [name, setName] = useState(baked?.name || initialName);
  const [videos, setVideos] = useState(baked?.listings || []);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [frames, setFrames] = useState([]);
  const [tab, setTab] = useState("videos");
  const [loading, setLoading] = useState(!baked);
  const [stale, setStale] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(0);
  const [lightbox, setLightbox] = useState(-1);
  const seen = useRef(new Set());
  const requestId = useRef(0);

  // The directory record (counts, stated gender) — best effort, never blocking.
  useEffect(() => {
    let active = true;
    if (!baked) setRecord(null);
    fetchPerformerRecord(initialName).then((found) => {
      if (!active) return;
      setRecord(found);
      if (found?.name) setName(found.name);
    }).catch(() => {});
    return () => { active = false; };
  }, [initialName, baked]);

  // First batch of listings, then frames for the lead ones.
  useEffect(() => {
    const id = ++requestId.current;
    let active = true;
    seen.current = new Set(baked?.listings?.map((v) => v.id) || []);
    setVideos(baked?.listings || []);
    setFrames([]);
    setPage(1);
    setLoading(!baked);
    setStale(false);
    setError("");
    fetchPerformerVideos(initialName, { page: 1 })
      .then((data) => {
        if (!active || id !== requestId.current) return;
        data.videos.forEach((v) => seen.current.add(v.id));
        setVideos(data.videos);
        setStale(false);
        setTotalPages(data.totalPages);
        setPage(1);
        loadFramesForVideos(data.videos).then((found) => { if (active) setFrames(found); }).catch(() => {});
      })
      .catch((err) => {
        if (!active || id !== requestId.current) return;
        // With baked listings the page is still useful; say so instead of failing.
        if (baked?.listings?.length) { setStale(true); return; }
        setError(err.message || "Could not load this performer's listings.");
      })
      .finally(() => { if (active && id === requestId.current) setLoading(false); });
    return () => { active = false; };
  }, [initialName, reload, baked]);

  async function loadMore() {
    const id = ++requestId.current;
    setLoadingMore(true);
    setError("");
    try {
      const data = await fetchPerformerVideos(initialName, { page: page + 1 });
      if (id !== requestId.current) return;
      const fresh = data.videos.filter((v) => !seen.current.has(v.id));
      fresh.forEach((v) => seen.current.add(v.id));
      setVideos((prev) => [...prev, ...fresh]);
      setPage(page + 1);
      setTotalPages(data.totalPages);
    } catch (err) {
      if (id === requestId.current) setError(err.message || "Could not load more listings.");
    } finally {
      if (id === requestId.current) setLoadingMore(false);
    }
  }

  const cover = useMemo(() => videos[0]?.default_thumb?.src || "", [videos]);
  const gallery = useMemo(() => galleryFromVideos(videos, { frames, fallback: cover, subject: name }), [videos, frames, cover, name]);
  const topics = useMemo(() => topicsFor(videos), [videos]);
  const copy = useMemo(() => performerCopy({
    name, gender: record?.gender, videos: record?.videos, photos: record?.photos,
    listed: videos.length, topics,
  }), [name, record, videos.length, topics]);
  const source = sourcePerformerUrl({ name, url: record?.url });
  const canLoadMore = page < totalPages && !loadingMore && videos.length > 0;

  // A profile that is only reachable behind a JavaScript push should still say
  // who it is in the tab title, and keep robots accurate for client-side crawls.
  const validSlug = Boolean(slug && performerSlug(initialName));
  useEffect(() => {
    const previous = document.title;
    const title = `${name} — performer profile — AfterDark`;
    document.title = title;
    if (typeof document === "undefined") return () => { document.title = previous; };
    // Keep canonical and the five core OG tags in sync for client-side
    // arrivals (created if missing, restored on unmount — WatchPage pattern).
    const descriptionText = `${name} performer profile on AfterDark: videos and pictures from the catalogue. Adults only, 18+.`;
    const profileUrl = `${SITE.baseUrl}/performers/${String(slug).toLowerCase()}/`;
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
      changes.push({ node, attribute, old: node.getAttribute(attribute), created });
      node.setAttribute(attribute, value);
    };
    update('link[rel="canonical"]', "href", profileUrl);
    update('meta[property="og:title"]', "content", title);
    update('meta[property="og:description"]', "content", descriptionText);
    update('meta[property="og:url"]', "content", profileUrl);
    update('meta[property="og:type"]', "content", "website");
    update('meta[property="og:image"]', "content", cover || `${SITE.baseUrl}/og-cover.jpg`);
    return () => {
      document.title = previous;
      changes.forEach(({ node, attribute, old, created }) => {
        if (created) node.remove();
        else if (old == null) node.removeAttribute(attribute);
        else node.setAttribute(attribute, old);
      });
    };
  }, [name, slug, cover]);
  useEffect(() => {
    if (typeof document === "undefined") return undefined;
    let node = document.querySelector('meta[name="robots"]');
    const created = !node;
    if (!node) {
      node = document.createElement("meta");
      node.setAttribute("name", "robots");
      document.head.appendChild(node);
    }
    const previous = node.getAttribute("content");
    if (!validSlug) node.setAttribute("content", "noindex,follow");
    else if (!loading && (videos.length > 0 || record?.name)) node.setAttribute("content", "index,follow");
    return () => {
      if (created) node.remove();
      else if (previous == null) node.removeAttribute("content");
      else node.setAttribute("content", previous);
    };
  }, [validSlug, loading, videos.length, record?.name]);

  if (!slug || !performerSlug(initialName)) {
    return <main className="profile-page"><div className="empty-state"><ImageOff size={28}/><h2>Unknown performer</h2><p>That profile link is not valid.</p><a className="primary-btn" href="/performers">Back to performers</a></div></main>;
  }

  return <main className="profile-page">
    <a className="back-link" href="/performers"><ArrowLeft size={16}/> All performers</a>

    {loading && !record && <div className="profile-loading">
      <div className="skeleton-profile-cover"/>
      <div><div className="skeleton-line wide"/><div className="skeleton-line"/><div className="skeleton-line short"/></div>
    </div>}

    <header className="profile-head">
      <ProfileCover name={name} cover={cover} onOpen={() => setLightbox(0)}/>
      <div className="profile-identity">
        <span className="eyebrow">PERFORMER PROFILE</span>
        <h1>{name}</h1>
        <div className="profile-facts">
          {record?.gender && <span className="profile-chip">{record.gender === "male" ? "Male performer" : "Female performer"}</span>}
          {record?.videos ? <span className="profile-chip"><Film size={12}/> {compact(record.videos)} listings</span> : null}
          {record?.photos ? <span className="profile-chip"><Images size={12}/> {compact(record.photos)} photo sets</span> : null}
          {videos.length ? <span className="profile-chip"><Eye size={12}/> {compact(videos.reduce((sum, v) => sum + (Number(v.views) || 0), 0))} views on this page</span> : null}
        </div>
        <p className="profile-lede">{loading && !videos.length ? "Loading this performer's listings…" : copy.intro}</p>
        {!loading && <p className="profile-context">{copy.context}</p>}
        {record && record.found === false && <p className="profile-note">The directory index did not return a record for this name, so the counts above are limited to the listings shown here.</p>}
        <div className="profile-actions">
          <a className="primary-btn" href="#profile-videos">Watch {videos.length ? compact(videos.length) : "the"} listings</a>
          {source && <a className="quiet-link-btn" href={source} target="_blank" rel="noreferrer nofollow" title="This leaves AfterDark">Source page <ExternalLink size={13}/></a>}
        </div>
      </div>
    </header>

    <nav className="profile-tabs" aria-label="Performer content">
      {TABS.map(([value, label]) => {
        const count = value === "videos" ? videos.length : gallery.length;
        return <button key={value} type="button" className={tab === value ? "is-active" : ""} aria-pressed={tab === value} onClick={() => setTab(value)}>
          {label} {!loading && <small>{count}</small>}
        </button>;
      })}
    </nav>

    {error && <div className="error-panel"><p>{error}</p><button type="button" onClick={() => setReload((n) => n + 1)}>Try again</button></div>}
    {stale && <p className="profile-stale">Live results are unavailable right now, so the listings below are the ones captured when this site was last built. They still open in full. <button type="button" onClick={() => setReload((n) => n + 1)}>Retry</button></p>}

    {tab === "videos" && <section id="profile-videos" className="profile-panel" aria-labelledby="profile-videos-title">
      <div className="section-heading">
        <div><span className="eyebrow">FILMOGRAPHY</span><h2 id="profile-videos-title">Videos</h2>
          <p className="subtle">Each listing plays on this site. Ordered by views across the current page.</p></div>
      </div>
      {loading
        ? <div className="loading-grid dense">{Array.from({ length: 12 }).map((_, i) => <div className="skeleton" key={i}><div/><span/><span/></div>)}</div>
        : videos.length > 0
          ? <div className="video-grid dense">{videos.map((v) => <VideoCard key={v.id} video={v} saved={savedIds.includes(v.id)} onToggleSave={toggleSave}/>)}</div>
          : !error && <div className="empty-state"><Film size={26}/><h3>No listings matched this performer</h3><p>The catalogue search for “{name}” returned results, but none of them name {name} in the title or tags, so nothing is shown here rather than showing someone else's listings.</p></div>}
      {canLoadMore && <div className="browse-more">
        <button type="button" className="primary-btn" disabled={loadingMore} onClick={loadMore}>
          {loadingMore ? "Loading…" : "Load more videos"}
        </button>
        <span className="subtle">Page {page} of {compact(totalPages)} of the name search</span>
      </div>}
      <ListingCreatives enabled={ageOk && !loading && videos.length > 0}/>
      {topics.length > 0 && <div className="profile-topics">
        <span className="subtle">Recurring topics</span>
        <div className="category-row">{topics.map((t) => <a key={t.name} className="category-chip" href={`/browse/${encodeURIComponent(t.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""))}/`}>{t.name}<span>{t.count}</span></a>)}</div>
      </div>}
    </section>}

    {tab === "photos" && <section id="profile-photos" className="profile-panel" aria-labelledby="profile-photos-title">
      <div className="section-heading">
        <div><span className="eyebrow">GALLERY</span><h2 id="profile-photos-title">Photos</h2>
          <p className="subtle">Listing thumbnails and frames sampled from those listings, shown from the publisher's own servers. Click any image to open the gallery.</p></div>
      </div>
      {loading
        ? <div className="gallery-grid">{Array.from({ length: 8 }).map((_, i) => <div className="skeleton gallery-skeleton" key={i}><div/></div>)}</div>
        : gallery.length > 0
          ? <div className="gallery-grid">{gallery.map((item, i) => <button type="button" className={`gallery-item kind-${item.kind}`} key={item.src} onClick={() => setLightbox(i)} title={item.label}>
            <img src={item.src} alt={item.label} loading="lazy" decoding="async"/>
            <span className="gallery-badge">{item.kind === "frame" ? "Frame" : item.kind === "cover" ? "Cover" : "Thumbnail"}</span>
          </button>)}</div>
          : !error && <div className="empty-state"><ImageOff size={26}/><h3>No pictures yet</h3><p>This performer's listings did not return thumbnails. The provider publishes no profile albums through its API, so the gallery is limited to images attached to listings.</p></div>}
      <p className="profile-note">{copy.note}</p>
    </section>}

    <section className="profile-about" aria-labelledby="profile-about-title">
      <h2 id="profile-about-title">About this page</h2>
      <p>Listings are matched to {name} by the provider's own tags: a listing appears only when its performer list names {name} exactly, or its title does. That is stricter than a keyword search, which is why a page can be shorter than the search total.</p>
      <p>Watching a listing plays the provider's player on its detail page here; AfterDark does not host or re-encode the file itself. Pictures are the thumbnails and sampled frames the provider attaches to those listings; they are loaded from the publisher and are never copied, hosted or re-encoded here. If a picture or a credit is wrong, use the <a href="/report.html">report page</a>.</p>
      <div className="profile-about-meta">
        <span><CalendarDays size={13}/> Counts come from the source index, refreshed on each visit.</span>
        <span><Heart size={13}/> Save any listing to keep it in this browser.</span>
      </div>
    </section>

    {lightbox >= 0 && <Lightbox items={gallery} index={lightbox} onClose={() => setLightbox(-1)} onIndex={setLightbox}/>}
  </main>;
}
