import { describe, expect, it } from "vitest";
import { findIndexNowKeyFile, selectPingUrls } from "../scripts/ping-indexnow.mjs";

const BASE = "https://afterdark.hyper.co.ke";
const sitemap = `<?xml version="1.0"?><urlset>
<loc>${BASE}/</loc>
<loc>${BASE}/watch/newest-clip-aaaaaaaaaa1/</loc>
<loc>${BASE}/category/amateur/</loc>
<loc>${BASE}/watch/old-clip-bbbbbbbbb12/</loc>
<loc>${BASE}/performers/ada-stone/</loc>
<loc>${BASE}/watch/second-newest-cccccccc3/</loc>
</urlset>`;

const feed = `<?xml version="1.0"?><rss><channel>
<link>${BASE}/</link>
<item><title>Newest</title><link>${BASE}/watch/newest-clip-aaaaaaaaaa1/</link><guid>${BASE}/watch/newest-clip-aaaaaaaaaa1/</guid></item>
<item><title>Second</title><link>${BASE}/watch/second-newest-cccccccc3/</link></item>
</channel></rss>`;

describe("IndexNow ping selection", () => {
  it("pings non-watch URLs plus only the newest feed watch URLs, in sitemap order", () => {
    const { urls, total } = selectPingUrls(sitemap, feed);
    expect(total).toBe(6);
    expect(urls).toEqual([
      `${BASE}/`,
      `${BASE}/watch/newest-clip-aaaaaaaaaa1/`,
      `${BASE}/category/amateur/`,
      `${BASE}/performers/ada-stone/`,
      `${BASE}/watch/second-newest-cccccccc3/`,
    ]);
  });

  it("falls back to non-watch URLs only when the feed is missing", () => {
    const { urls } = selectPingUrls(sitemap);
    expect(urls).toEqual([`${BASE}/`, `${BASE}/category/amateur/`, `${BASE}/performers/ada-stone/`]);
  });

  it("tolerates junk input without throwing", () => {
    expect(selectPingUrls("", "")).toEqual({ urls: [], total: 0 });
    expect(selectPingUrls("not xml at all")).toEqual({ urls: [], total: 0 });
  });

  it("chooses the IndexNow key file deterministically", () => {
    const files = [
      "ea71ca6b838074d35953e7d94d97a27941fb6f90.txt",
      "CNAME",
      "927b39da44c5e216e849e634e486d0f0cc9aaa2f.txt",
      "179d992d3028a5c02a7eafac926af66e.txt",
      "about.html",
    ];
    expect(findIndexNowKeyFile(files)).toBe("179d992d3028a5c02a7eafac926af66e.txt");
    expect(findIndexNowKeyFile([...files].reverse())).toBe("179d992d3028a5c02a7eafac926af66e.txt");
    expect(findIndexNowKeyFile(["CNAME", "about.html"])).toBeUndefined();
  });
});
