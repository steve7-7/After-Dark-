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
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(response(previewRooms, true)));
  searchVideos.mockResolvedValue({ videos: [] });
  getCategories.mockResolvedValue({ categories: [] });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

  it.each([
    ["signup", /eligible free registrations/, /share of eligible purchases/],
    ["revshare", /share of eligible purchases/, /eligible free registrations/],
  ])("matches the disclosure to %s on a full-length room link", async (program, included, excluded) => {
    const username = "h".repeat(111);
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({ program, rooms: [{ ...live, username }] }) });
    start(`/live/room/?user=${username}`);
    expect(await screen.findByRole("heading", { name: username })).toBeTruthy();
    expect(screen.getByText(included)).toBeTruthy();
    expect(screen.queryByText(excluded)).toBeNull();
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

  it("only loads an embed on request and removes the player and referral when the room disappears", async () => {
    vi.useFakeTimers();
    fetch.mockResolvedValueOnce(response([live])).mockResolvedValueOnce(response([{ ...live, username: "another_host" }]));
    const { container } = start("/live/room/?user=mira_fm");
    await act(() => vi.advanceTimersByTimeAsync(1));
    const link = screen.getByRole("link", { name: "Open on Chaturbate" });
    expect(link.href).toBe(live.url);
    expect(link.rel).toContain("sponsored");
    expect(link.rel).toContain("noopener");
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
    act(() => screen.getByRole("button", { name: "Load Chaturbate player" }).click());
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
        <meta name="robots" content="noindex,follow"><meta property="og:title" content="Live room — AfterDark">`;
      const { container } = start("/live/room/?user=mira_fm");
      await userEvent.click(await screen.findByRole("link", { name: "Back to Live Cams" }));
      expect(document.head.querySelector('meta[property="og:title"]').content).toBe("Live Cams — AfterDark");
      await userEvent.click(container.querySelector(".brand"));
      expect(document.title).toBe("AfterDark — Video Discovery");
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
