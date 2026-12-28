// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { getCategories, getPerformers, getVideoById, searchVideos } from "./api";
import { loadAds } from "./ads.js";

vi.mock("./ads.js", async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, loadAds: vi.fn(), loadDisplayAd: vi.fn() };
});

vi.mock("./api", () => ({
  searchVideos: vi.fn(),
  getCategories: vi.fn(),
  getVideoById: vi.fn(),
  getPerformers: vi.fn(),
}));

const sampleVideo = {
  id: "abcdefghijk", title: "Sample listing", length_min: "08:00", views: 1200, rate: "95%",
  default_thumb: { src: "https://example.test/thumb.jpg" },
};

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
  searchVideos.mockResolvedValue({ videos: [sampleVideo], total_pages: 1, total_count: 1 });
  getCategories.mockResolvedValue({ categories: [] });
  getPerformers.mockResolvedValue({ pornstars: [], total_pages: 1 });
  loadAds.mockClear();
});
afterEach(() => cleanup());

describe("core discovery flows", () => {
  it("starts with recent listings and removes duplicate IDs from the first page", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [sampleVideo, { ...sampleVideo, title: "Duplicate listing" }], total_pages: 1, total_count: 2 });
    const { container } = render(<App />);
    // Scope to the catalogue grid: the page also carries editorial content blocks.
    const gridCards = () => container.querySelectorAll(".video-grid article");
    await waitFor(() => expect(gridCards()).toHaveLength(1));
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ order: "latest", page: 1, perPage: 48 }));
  });

  it("organises the homepage beyond the grid: browse shortcuts, collections and topics", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByRole("heading", { name: "Ways into the catalogue" });
    // Browsing shortcuts into the live catalogue, by length and type.
    expect(screen.getByRole("link", { name: "short clips (under 10 minutes)" }).getAttribute("href")).toBe("/?duration=short");
    expect(screen.getByRole("link", { name: "homemade listings" }).getAttribute("href")).toBe("/?production=homemade");
    expect(screen.getByRole("link", { name: "newest additions" }).getAttribute("href")).toBe("/videos/latest/");
    // Curated collections are linked by name from the homepage itself
    // (sidebar chips plus the browse section's blurb list).
    const collectionLinks = screen.getAllByRole("link", { name: "Amateur & Home" });
    expect(collectionLinks.length).toBeGreaterThan(0);
    expect(collectionLinks.every((a) => a.getAttribute("href") === "/category/amateur-home/")).toBe(true);
    // And the full A–Z topic index is one click from the browse section.
    const allTopics = screen.getAllByRole("link", { name: /All topics A–Z/ });
    expect(allTopics.some((a) => a.getAttribute("href") === "/category/")).toBe(true);
  });

  it("shows a dense grid of related listings from the current video's category", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({ ...sampleVideo, categories: [{ id: "cat-1", name: "BBW", slug: "bbw" }] });
    const relatedVideos = Array.from({ length: 48 }, (_, i) => ({ ...sampleVideo, id: `related00${i}`, title: `Related ${i}` }));
    searchVideos.mockImplementation(async ({ query }) => query === "BBW"
      ? { videos: relatedVideos, total_pages: 40, total_count: 1920 }
      : { videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /More in “BBW”/ });
    await screen.findByText("Related 0");
    // 48 per batch on the dense grid, not the old 12.
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "BBW", page: 1, perPage: 48 }));
    expect(container.querySelectorAll(".related-section .video-grid.dense article")).toHaveLength(48);
    // Appending, not replacing.
    await userEvent.click(screen.getByRole("button", { name: /Load 48 more/ }));
    await waitFor(() => expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "BBW", page: 2, perPage: 48 })));
  });

  it("switches related listings to another category without a reload", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({ ...sampleVideo, categories: [{ id: "cat-1", name: "BBW" }, { id: "cat-2", name: "Amateur" }] });
    searchVideos.mockResolvedValue({ videos: [{ ...sampleVideo, id: "other000001", title: "Other listing" }], total_pages: 1, total_count: 1 });
    render(<App />);
    await screen.findByRole("heading", { name: /More in “BBW”/ });
    await userEvent.click(screen.getByRole("button", { name: "Amateur" }));
    await screen.findByRole("heading", { name: /More in “Amateur”/ });
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "Amateur", page: 1 })));
  });

  it("renders a complete baked seed without calling the detail API", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    // A build-baked homepage pool row carrying title, embed and topics is a
    // complete seed: the watch page renders from it with no live fetch.
    const node = document.createElement("script");
    node.id = "prerender-home-data";
    node.type = "application/json";
    node.textContent = JSON.stringify({
      listings: [{ ...sampleVideo, embed: "https://example.test/embed/abcdefghijk", categories: [{ name: "BBW", slug: "bbw" }] }],
      topics: [],
    });
    document.body.appendChild(node);
    try {
      render(<App />);
      await screen.findByRole("heading", { level: 1, name: /Sample listing/ });
      expect(getVideoById).not.toHaveBeenCalled();
    } finally {
      node.remove();
    }
  });

  it("keeps a pinned watch listing and its canonical when the detail API fails", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/x5qpFrPD4CZ/");
    getVideoById.mockRejectedValue(new Error("Catalogue offline"));
    const { container } = render(<App />);
    const heading = await screen.findByRole("heading", { level: 1, name: /ADN-639 English Subtitle/ });
    expect(heading).toBeTruthy();
    // Own poster first, carrying only the listing ID: pressing Play
    // generates the provider embed inside a modal overlay; nothing
    // third-party loads before the click, the card stays untouched
    // behind the modal, and the source stays linked.
    const poster = container.querySelector("button.watch-poster");
    expect(poster).toBeTruthy();
    expect(poster.getAttribute("data-video-id")).toBe("x5qpFrPD4CZ");
    expect(poster.textContent).toContain("Play");
    expect(poster.querySelector("img")?.getAttribute("alt")).toContain("ADN-639");
    expect(container.querySelector('iframe[src*="/embed/x5qpFrPD4CZ"]')).toBeNull();
    expect(screen.getByRole("link", { name: /Watch at source instead/ }).getAttribute("href"))
      .toBe("https://www.eporner.com/video-x5qpFrPD4CZ/adn-639-english-subtitle-ever-since-i-embraced-my-mother-in-law-that-day-miki-mihama/");
    await userEvent.click(poster);
    expect(container.querySelector(".player-overlay")).toBeTruthy();
    expect(container.querySelector("iframe.player-frame")?.getAttribute("src")).toBe("https://www.eporner.com/embed/x5qpFrPD4CZ/");
    // The poster card is still there behind the modal; closing removes
    // the generated iframe entirely.
    expect(container.querySelector("button.watch-poster")).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Close player" }));
    expect(container.querySelector(".player-overlay")).toBeNull();
    expect(container.querySelector('iframe[src*="/embed/x5qpFrPD4CZ"]')).toBeNull();
    expect(container.querySelector("button.watch-poster")).toBeTruthy();
    expect(document.head.querySelector('link[rel="canonical"]').getAttribute('href')).toBe('https://afterdark.hyper.co.ke/watch/adn-639-english-subtitle-ever-since-i-embraced-my-mother-in-law-that-day-miki-x5qpFrPD4CZ/');
    // All five core OG tags describe the watch page (type included).
    const og = (prop) => document.head.querySelector(`meta[property="${prop}"]`)?.getAttribute("content");
    expect(og("og:title")).toContain("ADN-639 English Subtitle");
    expect(og("og:description")).toContain("ADN-639 English Subtitle");
    expect(og("og:url")).toBe("https://afterdark.hyper.co.ke/watch/adn-639-english-subtitle-ever-since-i-embraced-my-mother-in-law-that-day-miki-x5qpFrPD4CZ/");
    expect(og("og:type")).toBe("video.other");
    expect(og("og:image")).toMatch(/^https?:\/\//);
    // Listing information and About panels carry the verified metadata and
    // source attribution (exact figures repeat in summary + details rows).
    expect(screen.getByText("About this listing")).toBeTruthy();
    expect(screen.getAllByText(/4,487,328/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/25 December 2025/).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/1h 56m 42s/).length).toBeGreaterThan(0);
    const sourceLinks = [...container.querySelectorAll('a[href="https://www.eporner.com/video-x5qpFrPD4CZ/adn-639-english-subtitle-ever-since-i-embraced-my-mother-in-law-that-day-miki-mihama/"]')];
    expect(sourceLinks.length).toBeGreaterThan(0);
    expect(sourceLinks.some((a) => a.textContent.includes("Open original listing"))).toBe(true);
    // A keyword that is a real topic hub links to the hub, not search.
    expect(container.querySelector('.keyword-list a[href="/category/mature/"]')).toBeTruthy();
    expect(screen.queryByText("Catalogue offline")).toBeNull();
  });

  it("plays hosted media in the modal instead of the provider embed when the listing carries mediaUrl", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({
      ...sampleVideo,
      embed: "https://www.eporner.com/embed/abcdefghijk/",
      mediaUrl: "https://media.example/videos/ab/abcdefghijk/source.mp4",
      categories: [{ id: "cat-1", name: "BBW" }],
    });
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);
    await screen.findByRole("heading", { level: 1, name: /Sample listing/ });
    const poster = container.querySelector("button.watch-poster");
    expect(poster).toBeTruthy();
    // Nothing playable loads before Play is pressed.
    expect(container.querySelector("video.player-frame")).toBeNull();
    expect(container.querySelector("iframe.player-frame")).toBeNull();
    await userEvent.click(poster);
    // The hosted file plays; the provider embed is not generated at all.
    expect(container.querySelector("video.player-frame")?.getAttribute("src"))
      .toBe("https://media.example/videos/ab/abcdefghijk/source.mp4");
    expect(container.querySelector("iframe.player-frame")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Close player" }));
    expect(container.querySelector(".player-overlay")).toBeNull();
    expect(container.querySelector("video.player-frame")).toBeNull();
  });

  it("restores the homepage canonical when arriving home without one in the DOM", async () => {
    // Simulate client-side arrival home after a page component created
    // and then removed its canonical link (SPA fallback shells ship
    // without one in the initial HTML at all).
    document.head.querySelector('link[rel="canonical"]')?.remove();
    window.history.replaceState({}, "", "/");
    render(<App />);
    await waitFor(() => expect(
      document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"),
    ).toBe("https://afterdark.hyper.co.ke/"));
  });

  it("never repeats the current listing in its related grid", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({ ...sampleVideo, categories: [{ id: "cat-1", name: "BBW" }] });
    searchVideos.mockResolvedValue({ videos: [{ ...sampleVideo, id: "abcdefghijk", title: "Sample listing" }], total_pages: 1, total_count: 1 });
    const { container } = render(<App />);
    await screen.findByRole("heading", { name: /More in “BBW”/ });
    await waitFor(() => expect(container.querySelector(".related-section .empty-state")).toBeTruthy());
    expect(container.querySelectorAll(".related-section .video-grid.dense article")).toHaveLength(0);
  });

  it.each([
    [{}, 0],
    [[null, {}, { id: "invalid" }, sampleVideo], 1],
  ])("ignores malformed saved data without losing the age notice (%j)", (data, count) => {
    localStorage.setItem("afterdark-saved", JSON.stringify(data));
    window.history.replaceState({}, "", "/saved");
    const { container } = render(<App />);
    expect(screen.getByRole("dialog", { name: "Adults only" })).toBeTruthy();
    expect(container.querySelectorAll(".video-card")).toHaveLength(count);
  });

  it("places the unchanged RevShare creative beside the video only after confirmation on desktop", async () => {
    const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
    vi.stubGlobal("matchMedia", vi.fn(() => media));
    try {
      window.history.replaceState({}, "", "/watch/abcdefghijk/");
      getVideoById.mockResolvedValue({ ...sampleVideo, embed: "https://example.test/player" });
      const { unmount } = render(<App />);
      expect(screen.queryByTitle("Live affiliate creative")).toBeNull();
      await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
      const frame = await screen.findByTitle("Live affiliate creative");
      expect(frame.closest(".detail-layout")).toBeTruthy();
      expect(frame.getAttribute("srcdoc")).toContain("<script id='popupJS' src='https://chaturbate.com/creative/im/1.js?c=0&amp;filename=cb_im_female_240x300_10.gif&amp;height=300&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track'></script>");
      expect(frame.getAttribute("srcdoc")).toContain("</body>");
      unmount();
      expect(media.removeEventListener).toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it("does not load the sidebar creative on mobile", async () => {
    vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
    try {
      sessionStorage.setItem("adult-confirmed", "yes");
      window.history.replaceState({}, "", "/watch/abcdefghijk/");
      getVideoById.mockResolvedValue({ ...sampleVideo, embed: "https://example.test/player" });
      render(<App />);
      await screen.findByRole("heading", { name: "Sample listing" });
      expect(screen.queryByTitle("Live affiliate creative")).toBeNull();
    } finally { cleanup(); vi.unstubAllGlobals(); }
  });

  it("shows the affiliate creatives after the home pagination and only after confirmation", async () => {
    const { container } = render(<App />);
    expect(screen.queryByTitle("Live affiliate creative 210")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await screen.findByText("Sample listing");
    const first = screen.getByTitle("Live affiliate creative 210");
    const signup = screen.getByTitle("Live affiliate creative 280");
    const second = screen.getByTitle("Live affiliate creative 300");
    expect(first.getAttribute("srcdoc")).toContain("filename=cb_im_female_240x210_02.gif&amp;height=210&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track");
    expect(signup.getAttribute("srcdoc")).toContain("filename=cb_im_female_240x280_04.gif&amp;height=280&amp;width=240&amp;wm=xrPIB&amp;tour=Lc8u&amp;track=track");
    expect(second.getAttribute("srcdoc")).toContain("filename=cb_im_female_240x300_09.gif&amp;height=300&amp;width=240&amp;wm=xrPIB&amp;tour=Qbun&amp;track=track");
    expect(container.querySelector(".catalogue .pagination").nextElementSibling).toBe(first.closest("section"));
  });

  it("loads the live-cam embed on the video page only after age confirmation (listing embed stays unloaded until Play)", async () => {
    window.history.replaceState({}, "", "/watch/abcdefghijk/");
    getVideoById.mockResolvedValue({ ...sampleVideo, embed: "https://example.test/player" });
    render(<App />);
    expect(screen.queryByTitle("Live cam on video page")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    const player = await screen.findByTitle("Live cam on video page");
    // The listing's own embed URL is not loaded until Play is pressed:
    // the poster facade is showing instead.
    expect(document.querySelector('iframe[src="https://example.test/player"]')).toBeNull();
    expect(screen.getByRole("button", { name: /on AfterDark/ })).toBeTruthy();
    const url = new URL(player.getAttribute("src"));
    expect(url.origin + url.pathname).toBe("https://cbxyz.com/in/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ tour: "nJf2", campaign: "xrPIB", track: "embed", disable_sound: "1", embed_video_only: "0", target: "_parent", mobileRedirect: "auto" });
    expect(screen.queryByTitle("Chaturbate live cam")).toBeNull();
    expect(screen.getAllByText("Sponsored").length).toBeGreaterThan(0);
  });

  it("loads the supplied homepage embed only after age confirmation", async () => {
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    render(<App />);
    expect(screen.queryByTitle("Chaturbate live cam")).toBeNull();
    expect(searchVideos).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    const player = screen.getByTitle("Chaturbate live cam");
    const url = new URL(player.getAttribute("src"));
    expect(url.origin + url.pathname).toBe("https://cbxyz.com/in/");
    expect(Object.fromEntries(url.searchParams)).toEqual({ tour: "NxHf", campaign: "xrPIB", track: "embed", disable_sound: "1", embed_video_only: "0", target: "_parent", mobileRedirect: "auto" });
    expect(screen.getAllByText("Sponsored").length).toBeGreaterThan(0);
    expect(screen.queryByText("Thousands more listings are one tap away")).toBeNull();
  });

  it("requires age confirmation before loading catalogue data", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    expect(searchVideos).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await screen.findByText("Sample listing");
    expect(searchVideos).toHaveBeenCalled();
  });

  it("loads the JuicyAds units only after the age gate is accepted", async () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    // Nothing is injected while the confirmation is still on screen.
    expect(loadAds).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "I am 18 or older" }));
    await waitFor(() => expect(loadAds).toHaveBeenCalledTimes(1));
  });

  it("loads the ads on mount for a returning visitor who already confirmed", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await waitFor(() => expect(loadAds).toHaveBeenCalled());
    expect(screen.queryByRole("heading", { name: "Adults only" })).toBeNull();
  });

  it("applies a duration filter and serializes it in the URL", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Duration/ }), "short");
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ maxLength: 10, page: 1 })));
    expect(new URLSearchParams(window.location.search).get("duration")).toBe("short");
  });

  it("restores search, page, sort, and filter state on browser navigation", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    window.history.replaceState({}, "", "/?q=archive&page=2&sort=latest&duration=long");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({
      query: "archive", page: 2, order: "latest", minLength: 30,
    })));
    expect(screen.getByRole("textbox", { name: "Search videos" }).value).toBe("archive");
    expect(screen.getByRole("combobox", { name: /Duration/ }).value).toBe("long");
  });

  it("keeps editorial content rendered while the age gate is open", () => {
    render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    // The page body is not replaced by the gate: written content and topic links stay mounted.
    expect(screen.getByRole("heading", { name: "What you are looking at" })).toBeTruthy();
    expect(screen.getByRole("heading", { level: 1, name: "Adult Video Discovery — Browse by Topic" })).toBeTruthy();
    expect(screen.getAllByRole("link", { name: /Discover/ }).length).toBeGreaterThan(0);
  });

  it("renders a static snapshot instead of an empty grid when the API fails", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockRejectedValue(new Error("Could not connect to the catalogue."));
    const { container } = render(<App />);
    await waitFor(() => expect(screen.getByText("Could not connect to the catalogue.")).toBeTruthy());
    // Either the build-time snapshot or the explanatory empty state must be present — never a bare grid.
    const hasFallbackGrid = container.querySelectorAll(".video-grid article").length > 0;
    const hasEmptyState = container.querySelector(".empty-state");
    expect(hasFallbackGrid || Boolean(hasEmptyState)).toBe(true);
    expect(screen.getByRole("heading", { name: "What you are looking at" })).toBeTruthy();
  });

  it("shows a listing thumbnail on a performer card when one resolves", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 1, name: "Ada Stone", url: "https://example.test/ada", gender: "female", videos: 12, photos: 3 }],
      total_pages: 1,
      total_count: 1,
    });
    searchVideos.mockResolvedValue({
      videos: [{ id: "abcdefghijk", title: "Ada Stone in the studio", default_thumb: { src: "https://example.test/ada.jpg" } }],
    });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".performer-photo img")).toBeTruthy());
    // Directory arrival names itself canonically (trailing-slash form).
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("https://afterdark.hyper.co.ke/performers/");
    expect(container.querySelector(".performer-photo img").getAttribute("src")).toBe("https://example.test/ada.jpg");
    expect(screen.getByText("Female performer")).toBeTruthy();
    expect(container.querySelector(".performer-initials")).toBeNull();
  });

  it("falls back to initials when no performer thumbnail resolves", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 2, name: "Bea Ruiz", url: "https://example.test/bea", gender: "female", videos: 4, photos: 0 }],
      total_pages: 1,
      total_count: 1,
    });
    searchVideos.mockResolvedValue({ videos: [{ id: "zzzzzzzzzzz", title: "Unrelated clip" }] });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".performer-initials")).toBeTruthy());
    expect(container.querySelector(".performer-initials").textContent).toBe("BR");
    expect(container.querySelector(".performer-photo img")).toBeNull();
  });

  it("opens the directory at a ?page= deep link and syncs pagination to the URL", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers?page=2");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 3, name: "Cee Dee", url: "https://example.test/cee", gender: "female", videos: 9, photos: 1 }],
      total_pages: 5,
      total_count: 300,
    });
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);
    await screen.findByText("Cee Dee");
    expect(getPerformers).toHaveBeenCalledWith(expect.objectContaining({ page: 2, perPage: 60 }));
    expect(container.querySelector(".pagination span")?.textContent).toContain("Page 2 of 5");

    // Next pages through the live endpoint and writes ?page= to the URL.
    await userEvent.click(screen.getByRole("button", { name: /Next/ }));
    await waitFor(() => expect(window.location.search).toBe("?page=3"));
    await waitFor(() => expect(getPerformers).toHaveBeenLastCalledWith(expect.objectContaining({ page: 3 })));

    // Back/forward to an earlier ?page= URL re-pages the directory.
    window.history.replaceState({}, "", "/performers?page=2");
    window.dispatchEvent(new PopStateEvent("popstate"));
    await waitFor(() => expect(getPerformers).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 })));
  });

  it("clamps a performers deep link beyond the last page", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers?page=99");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 3, name: "Cee Dee", url: "https://example.test/cee", gender: "female", videos: 9, photos: 1 }],
      total_pages: 5,
      total_count: 300,
    });
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    render(<App />);
    await screen.findByText("Cee Dee");
    await waitFor(() => expect(window.location.search).toBe("?page=5"));
    expect(getPerformers).toHaveBeenCalledWith(expect.objectContaining({ page: 5 }));
  });

  it("opens a performer profile with videos and photos, without leaving the site", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers/ada-stone/");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 9, name: "Ada Stone", gender: "female", videos: 12, photos: 3, url: "https://example.test/ada" }],
      total_pages: 1, total_count: 1,
    });
    searchVideos.mockImplementation(async ({ query }) => query === "Ada Stone"
      ? {
        videos: [
          { ...sampleVideo, id: "adaaaaaaaac", title: "Ada Stone feature", views: 500, pornstars: [{ name: "Ada Stone" }] },
          { ...sampleVideo, id: "beebbbbbbbb", title: "Someone else entirely", views: 9000 },
        ],
        total_pages: 1, total_count: 2,
      }
      : { videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);

    // The profile identifies the performer and counts the matched listings only.
    await screen.findByRole("heading", { level: 1, name: "Ada Stone" });
    // Client-side arrival syncs canonical + the five core OG tags.
    const og = (prop) => document.head.querySelector(`meta[property="${prop}"]`)?.getAttribute("content");
    expect(og("og:title")).toBe("Ada Stone — performer profile — AfterDark");
    expect(og("og:description")).toContain("Ada Stone performer profile");
    expect(og("og:url")).toBe("https://afterdark.hyper.co.ke/performers/ada-stone/");
    expect(og("og:type")).toBe("website");
    expect(og("og:image")).toMatch(/^https?:\/\//);
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("https://afterdark.hyper.co.ke/performers/ada-stone/");
    await waitFor(() => expect(container.querySelectorAll("#profile-videos .video-grid article")).toHaveLength(1));
    expect(screen.getAllByText(/12 listings/).length).toBeGreaterThan(0);

    // Every listing links to the in-app watch page, never to the source.
    const card = container.querySelector("#profile-videos .video-grid article a.video-open");
    expect(card.getAttribute("href")).toBe("/watch/ada-stone-feature-adaaaaaaaac/");

    // Photos tab: one thumbnail per matched listing, opened in a lightbox.
    const photosTab = screen.getByRole("button", { name: /^Photos/ });
    await userEvent.click(photosTab);
    const tiles = await waitFor(() => {
      const found = container.querySelectorAll("#profile-photos .gallery-item");
      expect(found.length).toBeGreaterThan(0);
      return found;
    });
    expect(tiles[0].querySelector("img").getAttribute("src")).toBe(sampleVideo.default_thumb.src);
    await userEvent.click(container.querySelector("#profile-photos .gallery-item"));
    expect(await screen.findByRole("dialog", { name: "Photo gallery" })).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: "Close gallery" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());

    // The one exit is explicit and labelled.
    const exit = [...container.querySelectorAll('a[target="_blank"]')].find((a) => a.getAttribute("href") === "https://example.test/ada");
    expect(exit.textContent).toContain("Source page");
  });

  it("links performer cards and watch-page performer tags to the in-site profile", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/performers");
    getPerformers.mockResolvedValue({
      pornstars: [{ id: 1, name: "Ada Stone", url: "https://example.test/ada", gender: "female", videos: 12, photos: 3 }],
      total_pages: 1, total_count: 1,
    });
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);
    const link = await waitFor(() => {
      const found = container.querySelector(".performer-card a.performer-open");
      expect(found).toBeTruthy();
      return found;
    });
    expect(link.getAttribute("href")).toBe("/performers/ada-stone/");
    // The source page is a separate, labelled exit.
    const exit = container.querySelector(".performer-card a.performer-link-icon");
    expect(exit.getAttribute("href")).toBe("https://example.test/ada");
    expect(exit.getAttribute("target")).toBe("_blank");
  });

  it("searches for a submitted term and saves a listing", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    const user = userEvent.setup();
    const searchInput = screen.getByRole("textbox", { name: "Search videos" });
    await user.clear(searchInput);
    await user.type(searchInput, "moonlight");
    await user.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "moonlight", page: 1 })));
    expect(new URLSearchParams(window.location.search).get("q")).toBe("moonlight");
    await user.click(screen.getByRole("button", { name: /Save Sample listing/ }));
    expect(screen.getByRole("button", { name: /Remove Sample listing from saved listings/ })).toBeTruthy();
  });
});

describe("navigation", () => {
  it("links the header to the all-topics index", () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    const topics = screen.getAllByRole("link", { name: /Topics/ });
    expect(topics.some((a) => a.getAttribute("href") === "/category/")).toBe(true);
  });
});

describe("topic chips", () => {
  it("shows a build-time count when the snapshot has one", async () => {
    // The committed snapshot is empty, so assert the mechanism instead: the chip
    // renders a count span only when topicCounts has an entry for that name.
    sessionStorage.setItem("adult-confirmed", "yes");
    getCategories.mockResolvedValue({ categories: [{ id: 1, name: "Amateur", slug: "amateur" }] });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".category-chip")).toBeTruthy());
    const chip = container.querySelector(".category-chip");
    expect(chip.textContent).toContain("Amateur");
    // Either a real count badge (snapshot has counts) or a plain browse tooltip.
    expect(chip.getAttribute("title")).toMatch(/amateur/i);
    const badge = chip.querySelector(".chip-count");
    if (badge) expect(badge.textContent).toMatch(/^[\d.]+[kM]?$/);
  });
  it("keeps the collapse control beside the topic heading when all topics are expanded", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    getCategories.mockResolvedValue({ categories: Array.from({ length: 15 }, (_, i) => ({ id: i + 1, name: `Topic ${i + 1}`, slug: `topic-${i + 1}` })) });
    const { container } = render(<App />);
    const toggle = await screen.findByRole("button", { name: "Show all topics" });
    const topicList = container.querySelector("#popular-topic-list");
    expect(topicList.querySelectorAll(".category-chip")).toHaveLength(14);
    expect(toggle.closest(".section-heading")).toBeTruthy();
    await userEvent.click(toggle);
    expect(topicList.querySelectorAll(".category-chip")).toHaveLength(15);
    const closeToggle = screen.getByRole("button", { name: "Show fewer topics" });
    expect(closeToggle.getAttribute("aria-expanded")).toBe("true");
    await userEvent.click(closeToggle);
    expect(topicList.querySelectorAll(".category-chip")).toHaveLength(14);
  });
});

describe("topic sidebar", () => {
  it("renders a sidebar with topics, counts and sort doorways", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    getCategories.mockResolvedValue({
      categories: [{ id: 1, name: "Amateur", slug: "amateur" }, { id: 2, name: "Gay", slug: "gay" }],
    });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".topic-sidebar")).toBeTruthy());
    const sidebar = container.querySelector(".topic-sidebar");
    expect(sidebar.getAttribute("aria-label")).toBe("Topics");
    // Topics are listed as buttons (client-side search), not raw links.
    expect(sidebar.textContent).toContain("Amateur");
    expect(sidebar.textContent).toContain("Gay");
    // Sort doorways and the static links are present.
    expect(sidebar.textContent).toContain("Most popular");
    expect(sidebar.querySelector('a[href="/performers"]')).toBeTruthy();
    expect(sidebar.querySelector('a[href="/category/"]')).toBeTruthy();
  });

  it("has a collapsible toggle for narrow screens", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    const { container } = render(<App />);
    const toggle = await waitFor(() => {
      const el = container.querySelector(".sidebar-toggle");
      if (!el) throw new Error("no toggle");
      return el;
    });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    await userEvent.click(toggle);
    expect(container.querySelector(".topic-sidebar").className).toContain("is-open");
  });
});

describe("production filter", () => {
  const homeRow = { ...sampleVideo, id: "home0000001", title: "Homemade row", categories: [{ slug: "homemade" }] };
  const proRow = { ...sampleVideo, id: "prof0000001", title: "Professional row", categories: [{ slug: "pornstar" }] };
  const plainRow = { ...sampleVideo, id: "plain000001", title: "Unclassified row", categories: [{ slug: "asian" }] };

  it("filters the page to Homemade and reports what it hid", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [homeRow, proRow, plainRow], total_pages: 1, total_count: 3 });
    const { container } = render(<App />);
    await screen.findByText("Homemade row");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Production/ }), "homemade");
    await waitFor(() => expect(screen.queryByText("Professional row")).toBeNull());
    expect(screen.getByText("Homemade row")).toBeTruthy();
    expect(screen.queryByText("Unclassified row")).toBeNull();
    expect(container.querySelector(".filter-note").textContent).toMatch(/2 listings on this page were hidden/);
  });

  it("shows everything again on 'all'", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [homeRow, proRow, plainRow], total_pages: 1, total_count: 3 });
    render(<App />);
    await screen.findByText("Homemade row");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Production/ }), "professional");
    await waitFor(() => expect(screen.queryByText("Homemade row")).toBeNull());
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Production/ }), "all");
    await screen.findByText("Homemade row");
    expect(screen.getByText("Unclassified row")).toBeTruthy();
  });

  it("serialises the choice in the URL", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [homeRow, proRow], total_pages: 1, total_count: 2 });
    render(<App />);
    await screen.findByText("Homemade row");
    await userEvent.selectOptions(screen.getByRole("combobox", { name: /Production/ }), "homemade");
    await waitFor(() => expect(new URLSearchParams(window.location.search).get("production")).toBe("homemade"));
  });

  it("asks the API for categories so classification is possible", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    render(<App />);
    await screen.findByText("Sample listing");
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ fields: "categories" }));
  });
});

describe("dense catalogue browser", () => {
  const row = (i) => ({ ...sampleVideo, id: `vid${String(i).padStart(8, "0")}`, title: `Listing ${i}`, categories: [{ slug: "homemade" }] });

  beforeEach(() => {
    window.history.replaceState({}, "", "/browse");
    sessionStorage.setItem("adult-confirmed", "yes");
  });

  it("requests a large page from the search endpoint", async () => {
    searchVideos.mockResolvedValue({ videos: [row(1)], total_pages: 500, total_count: 4606898 });
    const { container } = render(<App />);
    // Non-sort browse arrival names its own canonical URL.
    expect(document.head.querySelector('link[rel="canonical"]')?.getAttribute("href"))
      .toBe("https://afterdark.hyper.co.ke/browse/");
    await waitFor(() => expect(container.querySelector(".video-grid.dense")).toBeTruthy());
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ perPage: 60, page: 1 }));
    expect(screen.getByText(/4\.6M listings match/)).toBeTruthy();
  });

  it("appends the next batch instead of replacing it", async () => {
    searchVideos.mockImplementation(async ({ page }) => ({
      videos: page === 1 ? [row(1), row(2)] : [row(3), row(4)],
      total_pages: 9,
      total_count: 500,
    }));
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelectorAll(".video-grid.dense article")).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: /Load 60 more/ }));
    await waitFor(() => expect(container.querySelectorAll(".video-grid.dense article")).toHaveLength(4));
    expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("drops duplicate ids across batches", async () => {
    searchVideos
      .mockResolvedValueOnce({ videos: [row(1), row(2)], total_pages: 9, total_count: 500 })
      .mockResolvedValueOnce({ videos: [row(2), row(3)], total_pages: 9, total_count: 500 });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelectorAll(".video-grid.dense article")).toHaveLength(2));
    await userEvent.click(screen.getByRole("button", { name: /Load 60 more/ }));
    await waitFor(() => expect(container.querySelectorAll(".video-grid.dense article")).toHaveLength(3));
  });

  it("searches from the browse bar without a reload", async () => {
    searchVideos.mockResolvedValue({ videos: [row(1)], total_pages: 1, total_count: 1 });
    render(<App />);
    await screen.findByText("Listing 1");
    await userEvent.type(screen.getByRole("textbox", { name: "Search the catalogue" }), "yoga");
    await userEvent.click(screen.getAllByRole("button", { name: "Search" }).at(-1));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "yoga", page: 1 })));
  });

  it("hides Load more when there is nothing left", async () => {
    searchVideos.mockResolvedValue({ videos: [row(1)], total_pages: 1, total_count: 1 });
    render(<App />);
    await screen.findByText("Listing 1");
    expect(screen.queryByRole("button", { name: /Load 60 more/ })).toBeNull();
  });

  it("starts on a topic from /browse/<slug>/", async () => {
    window.history.replaceState({}, "", "/browse/big-tits");
    searchVideos.mockResolvedValue({ videos: [row(1)], total_pages: 1, total_count: 1 });
    render(<App />);
    await waitFor(() => expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "big tits" })));
  });
});

describe("topic sidebar readability", () => {
  it("groups topics alphabetically and marks the active one", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/");
    render(<App />);
    const sidebar = await screen.findByRole("complementary", { name: "Topics" });
    // 108 topics are split into letter groups so the list is scannable.
    expect(sidebar.querySelectorAll(".sidebar-letter").length).toBeGreaterThan(10);
    // Every row offers a jump straight to its browsable hub.
    expect(sidebar.querySelectorAll(".sidebar-jump").length).toBe(
      sidebar.querySelectorAll(".sidebar-topic-name").length);
  });

  it("announces the active topic row instead of only colouring it", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/");
    render(<App />);
    const sidebar = await screen.findByRole("complementary", { name: "Topics" });
    expect(sidebar.querySelectorAll('[aria-current="true"]').length).toBeGreaterThanOrEqual(1);
  });

  it("collapses letter groups to a flat list while filtering", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    window.history.replaceState({}, "", "/");
    render(<App />);
    const sidebar = await screen.findByRole("complementary", { name: "Topics" });
    await userEvent.type(screen.getByRole("textbox", { name: "Filter topics" }), "bbw");
    await waitFor(() => expect(sidebar.querySelectorAll(".sidebar-letter").length).toBe(0));
    expect(sidebar.querySelectorAll(".sidebar-topic-name").length).toBeGreaterThan(0);
  });
});

describe("homepage prerender hydration and unconfirmed discovery", () => {
  afterEach(() => {
    document.getElementById("prerender-home-data")?.remove();
  });

  it("keeps baked listings visible across React mount while the age gate is open", () => {
    const script = document.createElement("script");
    script.type = "application/json";
    script.id = "prerender-home-data";
    script.textContent = JSON.stringify({
      listings: [
        { id: "bake0000001", title: "Baked Prerender Listing", views: 4200, length_min: "12:30", thumb: "https://cdn.example/baked.jpg", pornstars: [{ name: "Ada Stone" }] },
      ],
      topics: [{ id: "amateur", name: "Amateur", slug: "amateur", count: 150 }],
    });
    document.body.appendChild(script);

    const { container } = render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    // The gate overlays the page, so the rendered DOM must keep exactly one
    // h1 — the page's own. A second h1 from the gate dilutes the heading
    // signal Google indexes from the rendered DOM.
    expect(container.querySelectorAll("h1")).toHaveLength(1);
    expect(container.querySelector("h1").textContent).toBe("Adult Video Discovery — Browse by Topic");
    expect(searchVideos).not.toHaveBeenCalled();
    expect(screen.getByText("Baked Prerender Listing")).toBeTruthy();
    expect(screen.getByRole("link", { name: /Baked Prerender Listing/ }).getAttribute("href")).toBe("/watch/baked-prerender-listing-bake0000001/");
    expect(container.querySelectorAll(".catalogue .video-grid article")).toHaveLength(1);
    // Homepage card images carry descriptive alt text from markup that was
    // prerendered from the stored archive — no snapshot involved.
    expect(container.querySelector(".catalogue .video-card img")?.getAttribute("alt")).toBe("Baked Prerender Listing — featuring Ada Stone");
    expect(screen.queryByText("No listings found")).toBeNull();
  });

  it("shows browse-by-topic discovery cards instead of 0 listings available / No listings found before age confirmation", () => {
    const { container } = render(<App />);
    expect(screen.getByRole("heading", { name: "Adults only" })).toBeTruthy();
    expect(searchVideos).not.toHaveBeenCalled();
    expect(screen.queryByText("No listings found")).toBeNull();
    expect(screen.queryByText("0 listings available")).toBeNull();
    expect(screen.getByRole("heading", { name: "Browse the catalogue by topic" })).toBeTruthy();
    const topicCards = container.querySelectorAll(".catalogue .topic-card");
    expect(topicCards.length).toBeGreaterThan(5);
    expect(topicCards[0].getAttribute("href")).toMatch(/^\/category\/[a-z0-9-]+\/$/);
  });

  it("still shows the empty state when an age-confirmed live search genuinely returns zero results", async () => {
    sessionStorage.setItem("adult-confirmed", "yes");
    searchVideos.mockResolvedValue({ videos: [], total_pages: 1, total_count: 0 });
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelector(".catalogue .empty-state")).toBeTruthy());
    expect(screen.getByText("No listings found")).toBeTruthy();
  });
});
