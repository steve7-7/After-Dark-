// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App from "./App";
import { getCategories, getPerformers, searchVideos } from "./api";
import { nameFromTopicSlug } from "./TopicPage";

vi.mock("./api", () => ({
  searchVideos: vi.fn(),
  getCategories: vi.fn(),
  getPerformers: vi.fn(),
  getVideoById: vi.fn(),
}));

const listing = (n) => ({
  // The app only accepts the provider's 11-character ids.
  id: `topicvid${String(n).padStart(3, "0")}`,
  title: `Topic listing ${n}`,
  views: 1000 - n,
  rate: "4.2",
  length_min: "10:00",
  default_thumb: { src: `https://cdn.test/topic-${n}.jpg` },
});

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  sessionStorage.setItem("adult-confirmed", "yes");
  searchVideos.mockReset();
  getCategories.mockReset();
  getPerformers.mockReset();
  getCategories.mockResolvedValue({ categories: [{ id: 1, name: "Amateur", slug: "amateur" }] });
  getPerformers.mockResolvedValue({ pornstars: [], total_pages: 1 });
  searchVideos.mockResolvedValue({ videos: [listing(1), listing(2)], total_pages: 3, total_count: 72 });
});
afterEach(() => cleanup());

describe("topic page routing", () => {
  it("turns a slug back into the catalogue's own label", () => {
    expect(nameFromTopicSlug("big-tits")).toBe("Big Tits");
    expect(nameFromTopicSlug("amateur")).toBe("Amateur");
    expect(nameFromTopicSlug("")).toBe("");
  });

  it("renders /category/<slug>/ in the app, with live listings and its own URL", async () => {
    window.history.replaceState({}, "", "/category/amateur/");
    const { container } = render(<App />);

    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    await waitFor(() => expect(container.querySelectorAll(".video-grid article")).toHaveLength(2));
    // The topic is searched for by name, not by the raw slug.
    expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "Amateur", page: 1, perPage: 60 }));
    expect(screen.getByText(/72 listings/)).toBeTruthy();
    // Cards open the in-app watch page.
    expect(container.querySelector(".video-grid a.video-open").getAttribute("href")).toBe("/watch/topicvid001/");
    // Related topics and the index stay one click away.
    expect(container.querySelectorAll('a[href^="/category/"]').length).toBeGreaterThan(0);
    expect(container.querySelector('a[href="/category/"]')).toBeTruthy();
  });

  it("pages through a topic and pushes each page into history", async () => {
    window.history.replaceState({}, "", "/category/amateur/");
    const { container } = render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    await waitFor(() => expect(container.querySelectorAll(".video-grid article")).toHaveLength(2));

    searchVideos.mockResolvedValue({ videos: [listing(3)], total_pages: 3, total_count: 72 });
    await userEvent.click(screen.getByRole("button", { name: /Next/ }));
    await waitFor(() => expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "Amateur", page: 2 })));
    expect(window.location.pathname).toBe("/category/amateur/");
    expect(new URLSearchParams(window.location.search).get("page")).toBe("2");
  });

  it("points the canonical at the topic while it is open and restores it on exit", async () => {
    document.head.innerHTML = `<title>AfterDark — Video Discovery</title>
      <link rel="canonical" href="https://afterdark.hyper.co.ke/">
      <meta name="robots" content="index,follow,max-image-preview:large">
      <meta name="description" content="Home description">`;
    window.history.replaceState({}, "", "/category/amateur/");
    const { container } = render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    await waitFor(() => expect(document.head.querySelector('link[rel="canonical"]').href).toBe("https://afterdark.hyper.co.ke/category/amateur/"));
    expect(document.title).toBe("Amateur listings — AfterDark");
    expect(document.head.querySelector('meta[name="robots"]').content).toMatch(/^index,/);
    await userEvent.click(container.querySelector(".back-link"));
    await waitFor(() => expect(document.head.querySelector('link[rel="canonical"]').href).toBe("https://afterdark.hyper.co.ke/"));
  });

  it("keeps the page useful when the live request fails, instead of emptying it", async () => {
    // No snapshot listings for this topic in a clean checkout, so the failure is
    // reported rather than silently swallowed.
    window.history.replaceState({}, "", "/category/amateur/");
    searchVideos.mockRejectedValue(new Error("Could not connect to the catalogue."));
    render(<App />);
    expect(await screen.findByText("Could not connect to the catalogue.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  });

  it("links homepage topic chips and sidebar rows to the topic page", async () => {
    window.history.replaceState({}, "", "/");
    const { container } = render(<App />);
    await waitFor(() => expect(container.querySelectorAll("#popular-topic-list .category-chip").length).toBeGreaterThan(0));
    const chips = container.querySelectorAll("#popular-topic-list .category-chip");
    expect(chips[0].tagName).toBe("A");
    expect(chips[0].getAttribute("href")).toBe("/category/amateur/");

    const sidebar = await screen.findByRole("complementary", { name: "Topics" });
    const row = sidebar.querySelector('.sidebar-list a[href="/category/amateur/"]');
    expect(row).toBeTruthy();
    expect(row.textContent).toContain("Amateur");
    // The in-app row and the "search inside" jump are different destinations.
    expect(sidebar.querySelector('.sidebar-jump[href="/browse/amateur/"]')).toBeTruthy();
  });

  it("navigates to a topic page from a chip without a reload, and back again", async () => {
    window.history.replaceState({}, "", "/");
    const { container } = render(<App />);
    // Query through the container: the chip is re-rendered once the topic list
    // resolves, so a node looked up by document.querySelector can go stale.
    await waitFor(() => expect(container.querySelector('#popular-topic-list a[href="/category/amateur/"]')).toBeTruthy());
    await userEvent.click(container.querySelector('#popular-topic-list a[href="/category/amateur/"]'));
    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    expect(window.location.pathname).toBe("/category/amateur/");
    expect(searchVideos).toHaveBeenLastCalledWith(expect.objectContaining({ query: "Amateur" }));
  });

  it("leaves the static /category/ index to a normal browser navigation", async () => {
    window.history.replaceState({}, "", "/");
    render(<App />);
    await waitFor(() => expect(document.querySelector('a[href="/category/"]')).toBeTruthy());
    const allTopics = document.querySelector('a[href="/category/"]');
    // /category/ is a static, prerendered directory page, not an SPA route.
    const event = new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 });
    const notPrevented = allTopics.dispatchEvent(event);
    expect(notPrevented).toBe(true);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("topic page deep links", () => {
  it("starts on the page a shared link names", async () => {
    window.history.replaceState({}, "", "/category/amateur/?page=2");
    const { container } = render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    await waitFor(() => expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ query: "Amateur", page: 2 })));
    expect(container.querySelector(".pagination b").textContent).toBe("2");
  });

  it("falls back to page 1 for a nonsense page value", async () => {
    window.history.replaceState({}, "", "/category/amateur/?page=not-a-number");
    render(<App />);
    await screen.findByRole("heading", { level: 1, name: "Amateur" });
    await waitFor(() => expect(searchVideos).toHaveBeenCalledWith(expect.objectContaining({ page: 1 })));
  });
});
