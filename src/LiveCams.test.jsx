// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App.jsx";
import LiveCams from "./LiveCams.jsx";
import { getCategories, getVideoById, searchVideos } from "./api.js";
import { previewRooms } from "../dev/live/rooms.js";

vi.mock("./api.js", () => ({ searchVideos: vi.fn(), getCategories: vi.fn(), getVideoById: vi.fn(), getPerformers: vi.fn() }));

const live = { ...previewRooms[0], image: "https://roomimg.stream.highwebmedia.com/ri/mira_fm.jpg",
  url: "https://chaturbate.com/in/?campaign=test&tour=link&room=mira_fm&track=afterdark_live",
  player: "https://chaturbate.com/in/?campaign=test&tour=video&room=mira_fm&track=afterdark_player" };
const response = (rooms, preview = false) => ({ ok: true, json: async () => ({ rooms, preview }) });
function start(path, confirmed = true) {
  if (confirmed) sessionStorage.setItem("adult-confirmed", "yes");
  window.history.replaceState({}, "", path);
  return render(<App/>);
}

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  vi.clearAllMocks();
  vi.stubEnv("LIVE_CAMS_BROWSER_WM", "");
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(previewRooms, true)));
  searchVideos.mockResolvedValue({ videos: [] });
  getCategories.mockResolvedValue({ categories: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("live directory and room pages", () => {
  it("waits for age confirmation even on shared room links and never sends room queries to the video API", async () => {
    const { container } = start("/live/room/?user=Mira_FM&via=watch&q=private", false);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(container.querySelector("img,iframe,a[rel~=sponsored]")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await screen.findByRole("heading", { name: "mira_fm" });
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/live?via=watch", expect.objectContaining({
      cache: "no-store", referrerPolicy: "no-referrer", headers: expect.objectContaining({ "X-AfterDark-Adult": "yes" }),
    }));
    expect(searchVideos).not.toHaveBeenCalled();
    expect(getCategories).not.toHaveBeenCalled();
    expect(container.querySelector("iframe,a[rel~=sponsored]")).toBeNull();
    expect(localStorage.getItem("afterdark-saved")).toBe("[]");
    expect(sessionStorage.length).toBe(1);
  });

  it("makes a local directory preview navigable and retains filters when coming back", async () => {
    const user = userEvent.setup();
    const { container } = start("/");
    expect(screen.getByRole("link", { name: "Live Cams" }).getAttribute("href")).toBe("/live/");
    expect(fetch).not.toHaveBeenCalled();
    await user.click(container.querySelector(".live-entry"));
    expect(await screen.findByText(/Fictional rooms/)).toBeTruthy();
    expect(container.querySelectorAll(".live-card")).toHaveLength(8);
    expect(container.querySelector(".live-badge,iframe,a[rel~=sponsored]")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Women" }));
    await user.click(screen.getByRole("button", { name: "HD only" }));
    expect(container.querySelectorAll(".live-card")).toHaveLength(3);
    await user.selectOptions(screen.getByRole("combobox", { name: "Sort rooms" }), "recent");
    expect(container.querySelector(".live-card strong").textContent).toBe("cielo_club");
    await user.type(screen.getByRole("searchbox"), "#vinyl");
    expect(container.querySelectorAll(".live-card")).toHaveLength(1);
    await user.click(screen.getByRole("link", { name: /View mira_fm/ }));
    expect(window.location.pathname + window.location.search).toBe("/live/room/?user=mira_fm&via=home");
    expect(document.title).toBe("Live room — AfterDark");
    expect(screen.getByText(/fictional room with example stats/)).toBeTruthy();
    await user.click(screen.getByRole("link", { name: /Back to Live Cams/ }));
    expect(screen.getByRole("searchbox").value).toBe("#vinyl");
    await user.type(screen.getByRole("searchbox"), "none");
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(container.querySelectorAll(".live-card")).toHaveLength(8);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("matches spoken languages locally and shows new hosts without sending searches upstream", async () => {
    const user = userEvent.setup();
    const { container } = start("/live/");
    const search = await screen.findByRole("searchbox", { name: /language/ });
    await user.type(search, "japanese");
    expect(container.querySelectorAll(".live-card")).toHaveLength(1);
    expect(screen.getByText("New")).toBeTruthy();
    await user.click(screen.getByRole("link", { name: /View ren_at_night/ }));
    expect(screen.getByText("English, Japanese")).toBeTruthy();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/live?via=live", expect.anything());
  });

  it.each(["signup", "revshare"])("shows a sponsored label on a %s room link", async (program) => {
    const username = "h".repeat(111);
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ program, rooms: [{ ...live, username }] }) });
    start(`/live/room/?user=${username}`);
    expect(await screen.findByRole("heading", { name: username })).toBeTruthy();
    expect(screen.getByText("Sponsored")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open on Chaturbate" }).rel).toContain("sponsored");
  });

  it("does not load any live resources on a watch page until the internal link is followed", async () => {
    getVideoById.mockResolvedValue({ id: "abcdefghijk", title: "Video", categories: [] });
    const { container } = start("/watch/abcdefghijk/");
    await screen.findByRole("heading", { name: "Video" });
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(container.querySelector(".live-entry"));
    await screen.findByText(/Fictional rooms/);
    expect(fetch).toHaveBeenCalledWith("/api/live?via=watch", expect.anything());
  });

  it("pages through the current batch only and handles an empty or failed refresh", async () => {
    const user = userEvent.setup();
    fetch.mockResolvedValueOnce(response(Array.from({ length: 17 }, (_, i) => ({ ...live, username: `host_${i}` }))))
      .mockRejectedValueOnce(new Error("upstream unavailable"))
      .mockResolvedValueOnce(response([]));
    const { container } = start("/live/?via=untrusted");
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(container.querySelectorAll(".live-card")).toHaveLength(1);
    expect(screen.getByText("host_16")).toBeTruthy();
    expect(fetch).toHaveBeenCalledExactlyOnceWith("/api/live?via=live", expect.anything());
    await user.click(screen.getByRole("button", { name: "Refresh rooms" }));
    await screen.findByRole("heading", { name: "Live Cams unavailable" });
    expect(container.querySelector(".live-card,img,iframe")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No live rooms right now")).toBeTruthy();
  });

  it("does not load a live player before age confirmation", async () => {
    fetch.mockResolvedValue(response([live]));
    const { container } = start("/live/room/?user=mira_fm", false);
    expect(container.querySelector("iframe")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await screen.findByRole("heading", { name: "mira_fm" });
    expect(container.querySelector("iframe").src).toBe(live.player);
  });

  it("loads the player automatically and removes it and the referral when the room disappears", async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(response([live])).mockResolvedValueOnce(response([{ ...live, username: "another_host" }]));
    const { container } = start("/live/room/?user=mira_fm");
    await act(() => vi.advanceTimersByTimeAsync(1));
    const link = screen.getByRole("link", { name: "Open on Chaturbate" });
    expect(link.href).toBe(live.url);
    expect(link.rel).toContain("sponsored");
    expect(link.rel).toContain("noopener");
    expect(container.querySelector("iframe").src).toBe(live.player);
    expect(container.querySelector("iframe").getAttribute("allow")).toContain("autoplay");
    act(() => screen.getByRole("button", { name: "Close player" }).click());
    expect(container.querySelector("iframe")).toBeNull();
    act(() => screen.getByRole("button", { name: "Load Chaturbate player" }).click());
    expect(container.querySelector("iframe").src).toBe(live.player);
    await act(() => vi.advanceTimersByTimeAsync(45000));
    expect(screen.getByText("Room unavailable")).toBeTruthy();
    expect(container.querySelector("iframe,img,a[rel~=sponsored]")).toBeNull();
    expect(screen.queryByText("another_host")).toBeNull();
  });

  it("closes an active player when only the affiliate link is still available", async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(response([live])).mockResolvedValueOnce(response([{ ...live, player: "" }]));
    const { container } = start("/live/room/?user=mira_fm");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(container.querySelector("iframe").src).toBe(live.player);
    await act(() => vi.advanceTimersByTimeAsync(45000));
    expect(container.querySelector("iframe, .live-play")).toBeNull();
    expect(screen.getByText(/No in-page player/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open on Chaturbate" }).href).toBe(live.url);
  });

  it("clears the feed on tab hide, rechecks visibility on return and cancels outstanding requests on exit", async () => {
    fetch.mockResolvedValueOnce(response([live])).mockReturnValueOnce(new Promise(() => {}));
    const { container, unmount } = start("/live/");
    await screen.findByText("mira_fm");
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(container.querySelector(".live-card,img")).toBeNull();
    hidden.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    unmount();
    expect(fetch.mock.calls[1][1].signal.aborted).toBe(true);
  });

  it("restores Discover metadata when leaving a directly opened live document", async () => {
    const previous = document.head.innerHTML;
    try {
      document.head.innerHTML = `<title>Live room — AfterDark</title>
        <link rel="canonical" href="https://afterdark.hyper.co.ke/live/room/">
        <meta name="robots" content="noindex,follow"><meta property="og:title" content="Live room — AfterDark">
        <meta property="og:type" content="video.other"><meta property="og:image" content="https://cdn.test/stale-thumb.jpg">`;
      const { container } = start("/live/room/?user=mira_fm");
      expect(document.head.querySelector('meta[name="robots"]').content).toBe("noindex,follow");
      await userEvent.click(await screen.findByRole("link", { name: "Back to Live Cams" }));
      expect(document.head.querySelector('meta[property="og:title"]').content).toBe("Live Cams — AfterDark");
      // Stale watch-page OG values are replaced with the directory defaults.
      expect(document.head.querySelector('meta[property="og:type"]').content).toBe("website");
      expect(document.head.querySelector('meta[property="og:image"]').content).toBe("https://afterdark.hyper.co.ke/og-cover.jpg");
      expect(document.head.querySelector('meta[name="robots"]').content).toBe("index,follow,max-image-preview:large");
      await userEvent.click(container.querySelector(".brand"));
      expect(document.title).toBe("Adult Video Discovery — Browse by Topic & Sort | AfterDark");
      expect(document.head.querySelector('meta[name="robots"]').content).toMatch(/^index,/);
      expect(document.head.querySelector('link[rel="canonical"]').href).toBe("https://afterdark.hyper.co.ke/");
      expect(searchVideos).toHaveBeenCalledTimes(1);
    } finally {
      cleanup();
      document.head.innerHTML = previous;
    }
  });

  it("keeps disabled production and invalid room links inert", () => {
    const { rerender } = render(<LiveCams ageOk enabled={false} via="live" username={null}/>);
    expect(screen.getByText("Live Cams unavailable")).toBeTruthy();
    rerender(<LiveCams ageOk enabled via="live" username="../bad"/>);
    expect(screen.getByText("Room unavailable")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("direct browser feed on a static site", () => {
  const endpoint = "https://chaturbate.com/api/public/affiliates/onlinerooms/?wm=test&client_ip=request_ip&format=json&limit=";
  const row = {
    username: "mira_fm", age: 35, current_show: "public", image_url: live.image,
    chat_room_url_revshare: live.url, iframe_embed_revshare: `<iframe src="${live.player}"></iframe>`,
    chat_room_url: live.url.replace("tour=link", "tour=signup"),
  };
  const provider = (...results) => ({ ok: true, json: async () => ({ count: 5000, results }) });
  function configure(program = "revshare") {
    vi.stubEnv("LIVE_CAMS_BROWSER_WM", "test");
    vi.stubEnv("LIVE_CAMS_BROWSER_PROGRAM", program);
  }

  it.each(["blocked storage", "read-only storage"])("keeps the check gated and usable with %s", async (restriction) => {
    configure();
    if (restriction === "blocked storage") {
      const deny = () => { throw new DOMException("Access denied", "SecurityError"); };
      vi.spyOn(window, "sessionStorage", "get").mockImplementation(deny);
      vi.spyOn(window, "localStorage", "get").mockImplementation(deny);
    } else {
      vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
        throw new DOMException("Storage full", "QuotaExceededError");
      });
    }
    fetch.mockResolvedValueOnce(provider(row));
    const { unmount } = start("/live/?check=1", false);
    expect(screen.getByRole("dialog", { name: "Adults only" })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    expect(await screen.findByText("Direct feed connected")).toBeTruthy();
    expect(fetch).toHaveBeenCalledExactlyOnceWith(endpoint + "1", expect.anything());
    unmount();
    start("/live/?check=1", false);
    expect(screen.getByRole("dialog", { name: "Adults only" })).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("checks one result after confirmation with no cookies, bridge, polling, or room media", async () => {
    configure();
    vi.useFakeTimers();
    const hidden = { ...row, username: "hidden", current_show: "private", chat_room_url_revshare: live.url.replace("mira_fm", "hidden") };
    fetch.mockResolvedValueOnce(provider(row)).mockResolvedValueOnce(provider(row, hidden));
    const { container } = start("/live/?check=1&via=home&wm=other&client_ip=192.0.2.1&q=private", false);
    expect(screen.getByText(/Chaturbate connection check/)).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(fetch).not.toHaveBeenCalled();
    act(() => screen.getByRole("button", { name: "I am 18 or older" }).click());
    await act(() => vi.advanceTimersByTimeAsync(60000));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(fetch).toHaveBeenCalledExactlyOnceWith(endpoint + "1", {
      mode: "cors", credentials: "omit", redirect: "error", cache: "no-store", referrerPolicy: "no-referrer",
      headers: { Accept: "application/json" }, signal: expect.any(AbortSignal),
    });
    expect(screen.getByText("Direct feed connected")).toBeTruthy();
    expect(container.querySelector("img, iframe, a[rel~=sponsored], .live-card")).toBeNull();
    expect(container.textContent).not.toContain("mira_fm");
    act(() => screen.getByRole("link", { name: "Browse live rooms" }).click());
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(fetch).toHaveBeenLastCalledWith(endpoint + "200", expect.anything());
    expect(screen.getByText("1 room")).toBeTruthy();
    act(() => screen.getByRole("link", { name: /View mira_fm/ }).click());
    const url = new URL(screen.getByRole("link", { name: "Open on Chaturbate" }).href);
    expect(Object.fromEntries(url.searchParams)).toEqual({ tour: "link", campaign: "test", track: "afterdark_home", room: "mira_fm" });
    expect(container.querySelector("iframe").src).toContain("track=afterdark_player");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(searchVideos).not.toHaveBeenCalled();
  });

  it("clears a room on a blocked refresh and retries only the direct, selected program", async () => {
    configure("signup");
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(provider(row)).mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce({ ok: false, status: 429 }).mockResolvedValueOnce(provider(row));
    const { container } = start("/live/room/?user=mira_fm&via=watch&program=revshare");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText("Sponsored")).toBeTruthy();
    expect(screen.getByRole("link", { name: "Open on Chaturbate" }).href).toContain("tour=signup");
    expect(screen.queryByRole("button", { name: "Load Chaturbate player" })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(45000));
    expect(screen.getByText(/browser couldn’t read/)).toBeTruthy();
    expect(container.querySelector("img, iframe, a[rel~=sponsored]")).toBeNull();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText(/limited requests/)).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByRole("link", { name: "Open on Chaturbate" }).href).toContain("track=afterdark_watch");
    expect(fetch).toHaveBeenCalledTimes(4);
    for (const [url] of fetch.mock.calls) expect(url).toBe(endpoint + "200");
  });

  it("doesn't report success on a timeout or a non-v2 response", async () => {
    configure();
    vi.useFakeTimers();
    fetch.mockReturnValueOnce(new Promise(() => {})).mockResolvedValueOnce(response([live]));
    const { container } = start("/live/?check=1");
    await act(() => vi.advanceTimersByTimeAsync(12001));
    expect(fetch.mock.calls[0][1].signal.aborted).toBe(true);
    expect(screen.getByText(/too long/)).toBeTruthy();
    act(() => screen.getByRole("button", { name: "Try again" }).click());
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText(/wasn’t a readable room list/)).toBeTruthy();
    expect(container.querySelector("img, iframe, .live-check")).toBeNull();
  });

  it("distinguishes a readable HTTP error from a blocked request without exposing the error body", async () => {
    configure();
    const json = vi.fn();
    fetch.mockResolvedValueOnce({ ok: false, status: 403, json });
    start("/live/?check=1");
    expect(await screen.findByText(/HTTP 403/)).toBeTruthy();
    expect(json).not.toHaveBeenCalled();
  });

  it("recovers from a transient 503 with one delayed request to the same URL", async () => {
    configure();
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce({ status: 503, ok: false }).mockResolvedValueOnce(provider(row));
    const { container } = start("/live/?check=1");
    await act(() => vi.advanceTimersByTimeAsync(9999));
    expect(screen.getByText(/retry once after a 10-second wait/)).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(60000));
    expect(screen.getByText("Direct feed connected")).toBeTruthy();
    expect(fetch.mock.calls.map(([url]) => url)).toEqual([endpoint + "1", endpoint + "1"]);
    expect(container.querySelector("img, iframe, a[rel~=sponsored], .live-api-test")).toBeNull();
  });

  it("stops after a second 503 and offers the identical preview test without reading an error page", async () => {
    configure();
    vi.useFakeTimers();
    const json = vi.fn();
    fetch.mockResolvedValue({ ok: false, status: 503, json, headers: new Headers({ "Content-Type": "text/html; charset=utf-8" }) });
    start("/live/?check=1&wm=other&client_ip=other");
    await act(() => vi.advanceTimersByTimeAsync(120000));
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(json).not.toHaveBeenCalled();
    expect(screen.getByText(/HTTP 503 \(HTML\)/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /Open the API test/ });
    expect(link.href).toBe(endpoint + "1");
    expect(link.target).toBe("_blank");
    expect(link.rel).toContain("noreferrer");
  });

  it("removes stale rooms while honoring Retry-After across a hidden tab", async () => {
    configure();
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(provider(row))
      .mockResolvedValueOnce({ status: 503, ok: false, headers: new Headers({ "Retry-After": "25" }) })
      .mockResolvedValueOnce(provider(row));
    const { container } = start("/live/room/?user=mira_fm");
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(container.querySelector("iframe")).toBeTruthy();
    await act(() => vi.advanceTimersByTimeAsync(45000));
    expect(container.querySelector("iframe,img,a[rel~=sponsored],.live-api-test")).toBeNull();
    const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(true);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await act(() => vi.advanceTimersByTimeAsync(10000));
    hidden.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event("visibilitychange")));
    await act(() => vi.advanceTimersByTimeAsync(14990));
    expect(fetch).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(10));
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(screen.getByRole("link", { name: "Open on Chaturbate" })).toBeTruthy();
    expect(container.querySelector("iframe")).toBeTruthy();
  });

  it("waits out a long HTTP-date Retry-After without sending additional requests", async () => {
    configure();
    vi.useFakeTimers();
    const later = new Date(Date.now() + 120000).toUTCString();
    fetch.mockResolvedValueOnce({ status: 503, ok: false, headers: new Headers({ "Retry-After": later }) });
    start("/live/?check=1");
    await act(() => vi.advanceTimersByTimeAsync(90000));
    expect(screen.getByText(/asked us to wait/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(screen.queryByRole("link", { name: /Open the API test/ })).toBeNull();
    await act(() => vi.advanceTimersByTimeAsync(31000));
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("does not let a URL activate an unconfigured campaign or check the demo", () => {
    start("/live/?check=1&wm=test&mode=browser");
    expect(screen.getByText("Browser check unavailable")).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  });
});
