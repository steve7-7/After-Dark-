// Two static entry points for a changing directory. A room is a query, not a
// page generated for a broadcaster who might have left by the next build.
export const LIVE_DIRECTORY = {
  path: "/live/",
  title: "Live Cams",
  description: "Browse public live rooms by name, tag or language on AfterDark. Rooms change as hosts go online and offline. Adults only, 18+.",
};
export const LIVE_ROOM = {
  path: "/live/room/",
  title: "Live room",
  description: "Check the availability of a live room on AfterDark. No recordings or replays. Adults only, 18+.",
};
export const LIVE_PATH = /^\/live(?:\/(room))?\/?$/;
// Users Online v2 allows up to 111 characters. Validate links and feed rows alike.
export const ROOM_NAME = /^[a-z0-9_]{1,111}$/i;

// Never carry a search, video ID, or other visitor data into affiliate reports.
export const placement = (via) => ["home", "watch"].includes(via) ? via : "live";

export function liveLink(username, via) {
  const params = new URLSearchParams();
  if (username) params.set("user", username);
  if (placement(via) !== "live") params.set("via", via);
  const page = username ? LIVE_ROOM : LIVE_DIRECTORY;
  return page.path + (params.size ? `?${params}` : "");
}
