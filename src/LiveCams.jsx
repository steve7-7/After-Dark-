import { useEffect, useState } from "react";
import {
  ArrowLeft, ArrowRight, ArrowUpDown, ChevronDown, ChevronLeft, ChevronRight,
  Clock3, ExternalLink, Eye, Languages, Play, Radio, RefreshCw, Search, ShieldCheck, Shuffle,
  Signal, Users, VideoOff, X,
} from "lucide-react";
import { SITE } from "./content.js";
import { LIVE_DIRECTORY, LIVE_PATH, LIVE_ROOM, ROOM_NAME, liveLink } from "./live.js";
import { roomFeedUrl } from "./chaturbate.js";
import useLiveRooms from "./useLiveRooms.js";

const FEED_ERRORS = {
  connection: "Your browser couldn’t read the Chaturbate feed. A network problem, privacy setting or cross-site restriction may be blocking the request.",
  format: "The browser reached Chaturbate, but the response wasn’t a readable room list.",
  rate: "Chaturbate has limited requests for now. Please wait a moment before trying again.",
  timeout: "The live feed took too long to respond. Please try again shortly.",
};
const GROUPS = [["", "All rooms"], ["f", "Women"], ["m", "Men"], ["c", "Couples"], ["t", "Trans"]];
const PAGE_SIZE = 16;
const INITIAL_FILTERS = { group: "", term: "", order: "viewers", hd: false, page: 1 };
const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const duration = seconds => seconds >= 3600
  ? `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`
  : `${Math.floor(seconds / 60)}m`;

// An internal doorway, not an ad request. Opening a catalogue or watch page
// alone must not load the affiliate feed, player, or partner images.
export function LiveEntry({ via }) {
  return <a className="live-entry" href={liveLink(null, via)}>
    <span className="live-entry-icon"><Radio size={23}/></span>
    <span><strong>Live Cams</strong><small>{import.meta.env.LIVE_CAMS_CONFIGURED
      ? "Explore live rooms"
      : "Chaturbate integration preview"}</small></span>
    <span className="live-entry-link">Browse rooms <ArrowRight size={16}/></span>
  </a>;
}

function Cover({ room }) {
  const [failed, setFailed] = useState(false);
  if (!room.image || failed) return <span className="live-fallback"><Radio size={36}/></span>;
  return <img src={room.image} alt={`${room.username || "Live room"} live cam preview`} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setFailed(true)}/>;
}

function RoomGrid({ rooms, preview, via }) {
  return <div className="live-grid">
    {rooms.map(room => <a className="live-card" key={room.username} href={liveLink(room.username, via)}
      aria-label={`View ${room.username}'s room${room.isNew ? " · New" : ""}`}>
      <div className="live-thumb">
        <Cover room={room} key={room.image}/>
        <span className="live-stats">
          {!preview && <span className="live-badge">Live</span>}
          <span className="live-count"><Eye size={13}/> {compact.format(room.viewers)}</span>
        </span>
        {room.hd && <span className="live-hd">HD</span>}
        <span className="live-hover"><ArrowRight size={18}/></span>
      </div>
      <div className="live-card-name">
        <strong>{room.username}</strong>{room.isNew && <span className="live-new">New</span>}
        <small><Clock3 size={12}/>{duration(room.seconds)}</small>
      </div>
      <div className="live-tags">{room.tags.slice(0, 3).map(tag => <span key={tag}>#{tag}</span>)}</div>
    </a>)}
  </div>;
}

function RoomFilters({ filters, change }) {
  return <div className="live-controls">
    <div className="live-groups" role="group" aria-label="Room categories">
      {GROUPS.map(([value, label]) => <button key={value} aria-pressed={filters.group === value}
        onClick={() => change({ group: value })}>{label}</button>)}
    </div>
    <div className="live-tools">
      <label className="live-search"><Search size={16}/>
        <input type="search" placeholder="Name, tag or language" aria-label="Search rooms by name, tag or language"
          value={filters.term} onChange={e => change({ term: e.target.value })}/>
      </label>
      <button className="live-hd-filter" aria-pressed={filters.hd} onClick={() => change({ hd: !filters.hd })}>HD only</button>
      <label className="live-order"><ArrowUpDown size={14}/>
        <select aria-label="Sort rooms" value={filters.order} onChange={e => change({ order: e.target.value })}>
          <option value="viewers">Most viewers</option><option value="recent">Just started</option><option value="followers">Most followed</option>
        </select><ChevronDown size={14}/>
      </label>
    </div>
  </div>;
}

function Directory({ feed, filters, setFilters, via }) {
  const { rooms, preview, retry } = feed;
  const term = filters.term.trim().toLowerCase().replace(/^#/, "");
  const matches = rooms.filter(room => (!filters.group || room.group === filters.group) && (!filters.hd || room.hd) &&
    [room.username, room.languages || "", ...room.tags].some(value => value.toLowerCase().includes(term)));
  matches.sort((a, b) => filters.order === "recent" ? a.seconds - b.seconds : b[filters.order] - a[filters.order]);
  const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE));
  const page = Math.min(filters.page, pages);
  const shown = matches.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  const change = patch => setFilters(current => ({ ...current, page: 1, ...patch }));
  const goto = page => { change({ page }); window.scrollTo(0, 0); };
  const random = matches[Math.floor(Math.random() * matches.length)];

  return <>
    <header className="live-heading">
      <div>
        <div className="live-title"><h1>Live Cams</h1>
          <span role="status">{matches.length} {matches.length === 1 ? "room" : "rooms"}</span>
        </div>
        {preview ? <p><b>Preview</b> · Fictional rooms and viewer counts. No Chaturbate streams or referrals.</p> :
          <p>Sponsored</p>}
      </div>
      <div className="live-actions">
        {!preview && <button className="live-button" onClick={retry} aria-label="Refresh rooms" title="Refresh rooms"><RefreshCw size={16}/></button>}
        {random && <a className="live-button live-primary" href={liveLink(random.username, via)}><Shuffle size={16}/> Random room</a>}
      </div>
    </header>
    <RoomFilters filters={filters} change={change}/>
    {shown.length ? <RoomGrid rooms={shown} preview={preview} via={via}/> :
      <div className="live-empty" role="status"><Search/><h2>No rooms match your filters</h2>
        <button className="live-button" onClick={() => setFilters(INITIAL_FILTERS)}>Clear filters</button>
      </div>}
    {pages > 1 && <div className="pagination">
      <button disabled={page === 1} onClick={() => goto(page - 1)}><ChevronLeft size={16}/> Previous</button>
      <span>Page <b>{page}</b> of {pages}</span>
      <button disabled={page === pages} onClick={() => goto(page + 1)}>Next <ChevronRight size={16}/></button>
    </div>}
  </>;
}

function LiveRoom({ room, feed, via }) {
  const { preview, rooms } = feed;
  const [playing, setPlaying] = useState(() => !preview && Boolean(room.player));
  const others = rooms.filter(other => other.username !== room.username).slice(0, 4);
  return <>
    <a className="back-link" href={liveLink(null, via)}><ArrowLeft size={16}/> Back to Live Cams</a>
    <section className="live-detail">
      <div className="live-stage">
        {playing ? <>
          <iframe title={`${room.username} on Chaturbate`} src={room.player} allow="autoplay; fullscreen" allowFullScreen
            referrerPolicy="no-referrer" sandbox="allow-scripts allow-same-origin allow-forms allow-popups"/>
          <button className="live-stop" onClick={() => setPlaying(false)} aria-label="Close player"><X size={18}/></button>
        </> : <>
          <Cover room={room} key={room.image}/>
          {!preview && room.player && <button className="live-play" onClick={() => setPlaying(true)}>
            <Play size={20} fill="currentColor"/> Load Chaturbate player
          </button>}
        </>}
      </div>
      <div className="live-info">
        <div className="live-kicker">
          <Radio size={17}/>{preview ? "Room preview" : "Live on Chaturbate"}
          {room.isNew && <span className="live-new">New</span>}
        </div>
        <h1>{room.username}</h1>
        <div className="live-tags">{room.tags.map(tag => <span key={tag}>#{tag}</span>)}</div>
        <dl>
          <div><dt><Eye size={16}/> Viewers</dt><dd>{room.viewers.toLocaleString("en")}</dd></div>
          <div><dt><Users size={16}/> Followers</dt><dd>{room.followers.toLocaleString("en")}</dd></div>
          <div><dt><Clock3 size={16}/> Time online</dt><dd>{duration(room.seconds)}</dd></div>
          <div><dt><Signal size={16}/> Stream quality</dt><dd>{room.hd ? "HD" : "Standard"}</dd></div>
          {room.languages && <div><dt><Languages size={16}/> Languages</dt><dd>{room.languages}</dd></div>}
        </dl>
        {preview ? <>
          <p>This is a fictional room with example stats. Chaturbate video and affiliate links are off in this preview.</p>
          {others.length > 0 && <a className="live-button live-primary" href={liveLink(rooms[(rooms.indexOf(room) + 1) % rooms.length].username, via)}>Next room <ArrowRight size={16}/></a>}
        </> : <>
          {!room.player && <p className="live-outbound-note">This room opens on Chaturbate. No in-page player is available.</p>}
          <p>Sponsored</p>
          <a className="live-button live-primary" href={room.url} target="_blank" rel="sponsored nofollow noopener noreferrer">Open on Chaturbate <ExternalLink size={16}/></a>
        </>}
      </div>
    </section>
    {others.length > 0 && <section className="live-others">
      <h2>{preview ? "More sample rooms" : "More live rooms"}</h2>
      <RoomGrid rooms={others} preview={preview} via={via}/>
    </section>}
  </>;
}

function Empty({ title, children, via, retry }) {
  return <div className="live-empty" role="status"><VideoOff size={30}/><h1>{title}</h1><p>{children}</p>
    <div className="live-actions">
      {retry && <button className="live-button" onClick={retry}><RefreshCw size={16}/> Try again</button>}
      {via ? <a className="live-button" href={liveLink(null, via)}>All live cams</a> : <a className="live-button" href="/">Discover videos</a>}
    </div>
  </div>;
}

function Rooms({ username, via, check }) {
  const feed = useLiveRooms(via, check);
  // Keep the selection when opening a room and returning via Back.
  const [filters, setFilters] = useState(INITIAL_FILTERS);
  if (feed.status === "loading") return <div className="live-loading" role="status">
    <Radio size={20}/> {check ? "Checking browser access…" : "Checking room availability…"}
  </div>;
  if (feed.status === "waiting") return <div className="live-loading" role="status">
    <RefreshCw size={20}/> The feed is unavailable (HTTP 503). We’ll retry once after a {feed.seconds}-second wait.
  </div>;
  if (feed.httpStatus === 503) return <Empty title="Live Cams unavailable" retry={feed.hold ? null : feed.retry}>
    The feed returned HTTP 503{feed.kind && ` (${feed.kind})`}. {feed.hold
      ? "The service asked us to wait before trying again."
      : "Please try again later."}
    {(import.meta.env.DEV || import.meta.env.MODE === "live") && check && !feed.hold && <a className="live-api-test"
      href={roomFeedUrl(import.meta.env.LIVE_CAMS_BROWSER_WM, "request_ip", 1)}
      target="_blank" rel="noopener noreferrer nofollow">Open the API test in a new tab <ExternalLink size={14}/></a>}
  </Empty>;
  if (feed.status === "error") return <Empty title="Live Cams unavailable" retry={feed.retry}>
    {feed.httpStatus ? `The feed returned HTTP ${feed.httpStatus} instead of a room list.`
      : FEED_ERRORS[feed.reason] || "We couldn’t refresh the live directory. Please try again in a moment."}
  </Empty>;
  if (feed.status === "connected") return <section className="live-empty live-check" role="status">
    <ShieldCheck size={32}/>
    <h1>Direct feed connected</h1>
    <p>Your browser read the room list directly from Chaturbate. No room images or players were loaded.</p>
    <a className="live-button live-primary" href={liveLink(username, via)}>
      {username ? "View room" : "Browse live rooms"} <ArrowRight size={16}/>
    </a>
  </section>;
  if (username !== null) {
    const room = feed.rooms.find(item => item.username === username);
    if (!room) return <Empty title="Room unavailable" via={via} retry={feed.retry}>
      This room isn’t in the current selection. The host may have gone offline.
    </Empty>;
    return <LiveRoom key={`${username}-${room.player}`} room={room} feed={feed} via={via}/>;
  }
  if (!feed.rooms.length) return <Empty title="No live rooms right now" retry={feed.retry}>
    No public rooms are available in this selection. Check again later.
  </Empty>;
  return <Directory feed={feed} via={via} filters={filters} setFilters={setFilters}/>;
}

export default function LiveCams({ username, via, ageOk, enabled, check = false }) {
  const page = username === null ? LIVE_DIRECTORY : LIVE_ROOM;
  useEffect(() => {
    let canonical = document.head.querySelector('link[rel="canonical"]');
    const createdCanonical = !canonical;
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.setAttribute("rel", "canonical");
      document.head.appendChild(canonical);
    }
    // When arriving via a built /live/ document the initial head belongs to
    // Live Cams, not Discover. Restore Discover's metadata when leaving it.
    const direct = !createdCanonical && LIVE_PATH.test(new URL(canonical.href, document.baseURI).pathname);
    const homeTitle = SITE.homeTitle;
    const title = `${page.title} — ${SITE.name}`;
    const url = SITE.baseUrl + page.path;
    const robotsContent = username !== null || page === LIVE_ROOM ? "noindex,follow" : "index,follow,max-image-preview:large";
    const changes = [];
    function update(node, key, value, home) {
      if (!node) return;
      const previous = direct ? home : node[key];
      changes.push(() => { node[key] = previous; });
      node[key] = value;
    }
    update(document, "title", title, homeTitle);
    update(canonical, "href", url, `${SITE.baseUrl}/`);
    update(document.head.querySelector('meta[name="robots"]'), "content", robotsContent, "index,follow,max-image-preview:large");
    update(document.head.querySelector('meta[name="description"]'), "content", page.description, SITE.description);
    update(document.head.querySelector('meta[property="og:title"]'), "content", title, homeTitle);
    update(document.head.querySelector('meta[property="og:url"]'), "content", url, `${SITE.baseUrl}/`);
    update(document.head.querySelector('meta[property="og:description"]'), "content", page.description, SITE.description);
    update(document.head.querySelector('meta[property="og:type"]'), "content", "website", "website");
    update(document.head.querySelector('meta[property="og:image"]'), "content", `${SITE.baseUrl}/og-cover.jpg`, `${SITE.baseUrl}/og-cover.jpg`);
    return () => {
      changes.forEach(restore => restore());
      if (createdCanonical) canonical.remove();
    };
  }, [page]);

  return <main className="live-page">
    {!ageOk ? <h1>{page.title}</h1>
      : !enabled ? <Empty title="Live Cams unavailable">The live directory isn’t available on this site yet.</Empty>
      : username !== null && !ROOM_NAME.test(username) ? <Empty title="Room unavailable" via={via}>Choose a room from the live directory.</Empty>
      : check && !import.meta.env.LIVE_CAMS_BROWSER_WM ? <Empty title="Browser check unavailable">Direct browser access isn’t configured on this site.</Empty>
      : <Rooms key={check ? "check" : via} username={username} via={via} check={check}/>}
    <section id="safety" className="live-safety">
      <ShieldCheck size={17}/><span>Adults only · Public rooms only. AfterDark does not record broadcasts.</span>
      <a href="/privacy.html#live">Privacy</a><a href="/report.html#live">Report a room</a>
    </section>
  </main>;
}
