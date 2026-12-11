// Fictional, illustrated rooms for the unconfigured Vite dev server only.
// No tracking links, embeds, API snapshots or production fallbacks.
export const previewRooms = [
  ["mira", "mira_fm", "f", 2418, 37600, 4980, true, ["music", "vinyl", "chat"], "English, Swahili"],
  ["ren", "ren_at_night", "m", 1852, 12500, 2040, true, ["lofi", "city", "chill"], "English, Japanese", true],
  ["sol", "sol_radio", "f", 1316, 49100, 780, false, ["indie", "requests", "music"], "Spanish, English"],
  ["echo", "echo_duo", "c", 1028, 21400, 6780, true, ["couple", "talk", "podcast"], "English"],
  ["sage", "sage_studio", "f", 824, 34500, 3120, true, ["relax", "chat", "plants"], "English, French"],
  ["nova", "nova_plays", "t", 730, 8700, 5460, true, ["gaming", "arcade", "chat"], "English", true],
  ["orion", "orion_onair", "m", 518, 5340, 1320, false, ["beats", "music", "requests"], "Portuguese, English"],
  ["cielo", "cielo_club", "f", 392, 6800, 420, true, ["sunset", "dance", "dj"], "Spanish, English"],
].map(([art, username, group, viewers, followers, seconds, hd, tags, languages, isNew = false]) => ({
  username, group, viewers, followers, seconds, hd, tags, languages, isNew, image: `/dev/live/${art}.webp`,
}));
