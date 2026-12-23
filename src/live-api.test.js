import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import handler from "../api/live.js";

const env = { CHATURBATE_WM: "testCampaign" };
const link = (tour, room = "test_host") => `https://chaturbate.com/affiliates/in/?tour=${tour}&campaign=testCampaign&room=${room}&track=default`;
const host = {
  username: "Test_Host", gender: "f", age: 35, current_show: "public", recorded: false,
  num_users: 31, num_followers: 1203, seconds_online: 120, is_hd: true, is_new: true,
  spoken_languages: "English, Swahili", birthday: "1991-01-01", country: "",
  tags: ["studio", "studio", "#", "chat"], room_subject: "Music and conversation", location: "not for display",
  image_url_360x270: "https://roomimg.stream.highwebmedia.com/ri/test_host.jpg",
  chat_room_url: link("signup"), chat_room_url_revshare: link("revenue"),
  iframe_embed_revshare: `<iframe src='${link("video").replaceAll("&", "&amp;")}' onload='unsafe()'></iframe>`,
};

// Anonymized Users Online v2 response shape; no live room data or assigned
// campaign. The adapter must keep the provider's tour, not hard-code one.
const v2Image = "https://thumb.live.mmcdn.com/ri/sample_streamer.jpg";
const v2Room = {
  username: "sample_streamer", gender: "f", current_show: "public", age: 25,
  spoken_languages: "English / Spanish", is_hd: true, is_new: true, seconds_online: 6000,
  tags: ["tag1", "tag2", "tag3"], room_subject: "#tag1 #tag2 #tag3", num_users: 80, num_followers: 154,
  image_url_360x270: v2Image, image_url: v2Image,
  chat_room_url_revshare: "https://chaturbate.com/in/?tour=LQps&campaign=testCampaign&track=default&room=sample_streamer",
  chat_room_url: "https://chaturbate.com/in/?tour=yiMH&campaign=testCampaign&track=default&room=sample_streamer",
  iframe_embed_revshare: `<iframe src='https://chaturbate.com/in/?tour=9oGW&amp;campaign=testCampaign&amp;track=embed&amp;room=sample_streamer&amp;bgcolor=white' height=528 width=850 style='border: none;'></iframe>`,
  iframe_embed: `<iframe src='https://chaturbate.com/in/?tour=Jrvi&amp;campaign=testCampaign&amp;track=embed&amp;room=sample_streamer&amp;bgcolor=white' height=528 width=850 style='border: none;'></iframe>`,
};

async function request(options = {}, config = env) {
  const req = { method: "GET", query: {}, socket: { remoteAddress: "::ffff:192.0.2.24" }, ...options,
    headers: { "x-afterdark-adult": "yes", ...options.headers } };
  const res = {
    headers: {}, setHeader(name, value) { this.headers[name] = value; },
    end(body) { this.data = JSON.parse(body); },
  };
  await handler(req, res, config);
  return res;
}

const feed = (results, count = results.length) => fetch.mockResolvedValue({ ok: true, json: async () => ({ count, results }) });
beforeEach(() => vi.stubGlobal("fetch", vi.fn()));
afterEach(() => vi.unstubAllGlobals());

describe("Users Online v2 bridge", () => {
  it("allows only a configured server-side GET", async () => {
    expect((await request({ method: "POST" })).statusCode).toBe(405);
    expect((await request({ headers: { "x-afterdark-adult": undefined } })).statusCode).toBe(403);
    expect((await request({}, {})).statusCode).toBe(503);
    expect((await request({}, { CHATURBATE_WM: "a&b" })).statusCode).toBe(503);
    expect((await request({}, { ...env, CHATURBATE_PROGRAM: "unknown" })).statusCode).toBe(503);
    expect((await request({}, { ...env, CHATURBATE_MODE: "browser" })).statusCode).toBe(503);
    expect((await request({}, { ...env, CHATURBATE_MODE: "unknown" })).statusCode).toBe(503);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("fixes the upstream, ignores client overrides and emits a no-store, minimal response", async () => {
    feed([host, { ...host, username: "test_host" }], 834);
    const res = await request({
      query: { wm: "other", client_ip: "request_ip", format: "xml", limit: "9999", via: "watch", user: "not used", tag: "not sent" },
      headers: { "x-forwarded-for": "192.0.2.10", "x-vercel-forwarded-for": "192.0.2.11" },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers["Cache-Control"]).toContain("no-store");
    expect(res.headers["X-Robots-Tag"]).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(1);
    const [address, options] = fetch.mock.calls[0];
    const endpoint = new URL(address);
    expect(endpoint.origin + endpoint.pathname).toBe("https://chaturbate.com/api/public/affiliates/onlinerooms/");
    expect(Object.fromEntries(endpoint.searchParams)).toEqual({ wm: "testCampaign", client_ip: "192.0.2.24", format: "json", limit: "200" });
    expect(options).toMatchObject({ cache: "no-store", redirect: "error" });
    expect(res.data.program).toBe("revshare");
    expect(res.data).not.toHaveProperty("count"); // unfiltered provider count isn't a public-room count
    expect(res.data.rooms).toHaveLength(1);
    const [room] = res.data.rooms;
    expect(room).toEqual({ username: "test_host", group: "f", tags: ["studio", "chat"], viewers: 31, followers: 1203,
      seconds: 120, hd: true, isNew: true, languages: "English, Swahili",
      image: host.image_url_360x270, url: expect.any(String), player: expect.any(String) });
    expect(Object.fromEntries(new URL(room.url).searchParams)).toEqual({ tour: "revenue", campaign: "testCampaign", room: "test_host", track: "afterdark_watch" });
    expect(Object.fromEntries(new URL(room.player).searchParams)).toEqual({ tour: "video", campaign: "testCampaign", room: "test_host", track: "afterdark_player" });
  });

  it("uses the trusted viewer address on the hosted function or fails closed", async () => {
    const platform = { ...env, VERCEL: "1" };
    feed([]);
    expect((await request({}, platform)).statusCode).toBe(503);
    for (const remoteAddress of ["127.0.0.1", "::1", "::ffff:10.10.0.2", "172.16.0.1", "fd00::1"]) {
      expect((await request({ socket: { remoteAddress } })).statusCode).toBe(503);
    }
    expect(fetch).not.toHaveBeenCalled();
    await request({ headers: { "x-vercel-forwarded-for": "2001:db8::1" } }, platform);
    expect(new URL(fetch.mock.calls[0][0]).searchParams.get("client_ip")).toBe("2001:db8::1");
  });

  it.each([
    ["signup", "yiMH", "Jrvi"],
    ["revshare", "LQps", "9oGW"],
  ])("keeps v2 %s referral and iframe fields paired", async (program, referral, player) => {
    feed([v2Room]);
    const { data } = await request({ query: { via: "home", program: "other" } }, { ...env, CHATURBATE_PROGRAM: program });
    expect(data.program).toBe(program);
    const [room] = data.rooms;
    expect(room).toMatchObject({ username: "sample_streamer", image: v2Image, languages: "English, Spanish" });
    const params = { campaign: "testCampaign", room: "sample_streamer" };
    expect(new URL(room.url).pathname).toBe("/in/");
    expect(Object.fromEntries(new URL(room.url).searchParams)).toEqual({ ...params, tour: referral, track: "afterdark_home" });
    expect(Object.fromEntries(new URL(room.player).searchParams)).toEqual({ ...params, tour: player, track: "afterdark_player", bgcolor: "white" });
  });

  it("keeps the RevShare click-through when its iframe is incomplete, never the signup embed", async () => {
    feed([{ ...v2Room, iframe_embed_revshare: "</iframe>", image_url_360x270: "..." }]);
    const { data } = await request();
    expect(data.rooms).toHaveLength(1);
    expect(data.rooms[0]).toMatchObject({ player: "", image: v2Image, url: expect.stringContaining("tour=LQps") });
  });

  it("does not turn the dashboard's ellipses into rooms, images or referrals", async () => {
    feed([{ ...v2Room, chat_room_url: "...", chat_room_url_revshare: "...", image_url: "...",
      image_url_360x270: "...", iframe_embed: "...", iframe_embed_revshare: "..." }]);
    for (const program of ["signup", "revshare"]) {
      expect((await request({}, { ...env, CHATURBATE_PROGRAM: program })).data.rooms).toEqual([]);
    }
  });

  it("never uses a referral or another host's thumbnail as an automatic image request", async () => {
    feed([{ ...v2Room, image_url_360x270: v2Room.chat_room_url, image_url: v2Image.replace("sample_streamer", "other_host") }]);
    expect((await request()).data.rooms[0].image).toBe("");
  });

  it("accepts the documented v2 lengths and drops overlong or unsafe values", async () => {
    const row = n => ({ ...host, username: "r".repeat(n), chat_room_url_revshare: link("revenue", "r".repeat(n)) });
    feed([{ ...row(111), tags: ["t".repeat(50), "s".repeat(51)], room_subject: "🎙".repeat(200),
      spoken_languages: "<script>unsafe()</script>", is_new: "true" }, row(112), { ...row(7), room_subject: "x".repeat(201) }]);
    const { data } = await request();
    expect(data.rooms).toHaveLength(1);
    expect(data.rooms[0]).toMatchObject({ username: "r".repeat(111), tags: ["t".repeat(50)],
      languages: "", isNew: false, player: "" });
  });

  it("never substitutes a different program, room or campaign", async () => {
    const overrides = [
      { chat_room_url_revshare: undefined }, { chat_room_url_revshare: link("other", "other_room") },
      { chat_room_url_revshare: link("other").replace("testCampaign", "foreign") },
      { chat_room_url_revshare: link("other").replace("testCampaign", "testcampaign") },
      { chat_room_url_revshare: link("other") + "&campaign=other" },
      { chat_room_url_revshare: link("other").replace("chaturbate.com", "chaturbate.com.example.org") },
      { chat_room_url_revshare: link("other").replace("https:", "http:") }, { chat_room_url_revshare: "javascript:alert(1)" },
    ];
    feed(overrides.map(override => ({ ...host, ...override })));
    expect((await request()).data.rooms).toEqual([]);
    const res = await request({ query: { via: "custom_id" } }, { ...env, CHATURBATE_PROGRAM: "signup" });
    expect(res.data.rooms[0].url).toContain("tour=signup");
    expect(res.data.rooms[0].url).toContain("track=afterdark_live");
    expect(res.data.rooms[0].player).toBe("");
  });

  it("withholds non-public, recorded, unsafe and ambiguous rooms, and strips hostile media", async () => {
    feed([{ current_show: "hidden" }, { current_show: "offline" }, { current_show: "private" },
      { current_show: "group" }, { current_show: "away" }, { age: 17 }, { age: null }, { age: undefined }, { is_age_verified: false }, { tags: ["teen"] },
      { room_subject: "school" }, { recorded: true }, { is_password_protected: true }, { is_online: false },
    ].map(override => ({ ...host, ...override })));
    expect((await request()).data.rooms).toEqual([]);
    feed([{ ...host, iframe_embed_revshare: '<iframe src="https://example.com/in/?campaign=testCampaign"></iframe>',
      image_url_360x270: "https://notmmcdn.com/m.jpg", image_url: "data:text/html,bad" }]);
    expect((await request()).data.rooms[0]).toMatchObject({ image: "", player: "" });
  });

  it("never relays provider errors or retains an earlier batch after failure", async () => {
    feed([host]);
    expect((await request()).data.rooms.length).toBe(1);
    fetch.mockRejectedValueOnce(new Error("private upstream error"));
    const res = await request();
    expect(res.statusCode).toBe(502);
    expect(res.data).toEqual({ error: "Rooms unavailable." });
    fetch.mockResolvedValueOnce({ ok: true, json: async () => ({}) });
    expect((await request()).statusCode).toBe(502);
    fetch.mockResolvedValueOnce({ ok: false, status: 429 });
    expect((await request()).statusCode).toBe(429);
  });
});
