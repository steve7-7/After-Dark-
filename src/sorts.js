// Sort orders supported by the catalogue API. Shared with the prerenderer so
// the generated markup and the app agree on labels.
export const SORTS = [
  ["latest", "Recently added"],
  ["most-popular", "Most popular"],
  ["top-rated", "Top rated"],
  ["top-weekly", "Trending this week"],
  ["top-monthly", "Trending this month"],
  ["longest", "Longest"],
  ["shortest", "Shortest"],
];

export const DEFAULT_SORT = "latest";
