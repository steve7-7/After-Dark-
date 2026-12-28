// Build-time SEO gate: audit the generated dist/ against the indexing
// invariants in scripts/lib/seo-checks.mjs and fail the build on any
// violation (multiple/missing/wrong canonicals, noindex leaking onto
// canonical or sitemap pages, category pages canonicalising to the
// homepage, sitemap URLs with no generated HTML). Runs last in
// `npm run build`, after both generators have written dist/.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { SITE } from "../src/content.js";
import { collectSeoViolations } from "./lib/seo-checks.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const distDir = process.env.AFTERDARK_DIST || path.join(ROOT, "dist");

const { violations, stats } = await collectSeoViolations({ distDir, baseUrl: SITE.baseUrl });

if (violations.length) {
  console.error(`SEO checks FAILED (${violations.length} violation${violations.length === 1 ? "" : "s"}):`);
  for (const violation of violations.slice(0, 50)) console.error(`  - ${violation}`);
  if (violations.length > 50) console.error(`  … and ${violations.length - 50} more`);
  process.exit(1);
}

console.log(
  `SEO checks passed: ${stats.sitemapUrls} sitemap URLs, ${stats.watchPages} watch pages, ${stats.categoryPages} category pages verified.`,
);
