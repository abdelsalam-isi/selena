import type { NextConfig } from "next";

// BUILD STAMP — حارس الإصدارات (2026-10-18): قيمة واحدة لكل نشرة،
// بتتحقن في المتصفح والسيرفر مع بعض عشان العميل يكتشف النسخة القديمة
// ويعمل reload تلقائي بدل خطأ (مشكلة مؤقتة).
const APP_BUILD = process.env.SELENA_BUILD_ID || String(Date.now());

const nextConfig: NextConfig = {
  output: "standalone",
  // Disk-drain fix 2026-11-10: per-tree Turbopack root. The value used to be
  // "/opt/selena-webapp-merge-cand" (copied in from the merge candidate); in
  // THIS tree that path is outside the project, so every Turbopack build
  // panicked instantly (Invalid distDirRoot: ".next") and fell back to a
  // ~5 min cold webpack rebuild that wrote a fresh 1.65 GiB cache into the
  // live tree and drained sda1 6.3 -> 4.6 GiB (2026-11-10 20:29-20:43 UTC).
  // NEVER copy this file between trees: each tree sets its own path, and the
  // deploy flow must NOT overwrite it (see selena-build-guard.sh `check`).
  // Removal was considered and rejected: /opt/package-lock.json (a stray
  // parent lockfile, name "opt", 2026-11-04) lets Next infer /opt as the
  // workspace root, so an absent root risks a mis-inferred root. The
  // merge-cand tree keeps its own value (already correct there).
  turbopack: { root: "/opt/selena-web" },
  env: { NEXT_PUBLIC_APP_BUILD: APP_BUILD },
  // Gate 2026-10-31: build-error ignoring removed — no technical necessity:
  // tsc --noEmit was already 0 errors in prior gate runs, so the build
  // must now fail honestly on any type error instead of hiding it.
  reactStrictMode: false,
  // Phase 1 (selena-webapp-merge): productionBrowserSourceMaps was tried
  // 2026-11-08 and REVERTED — it OOMs the build on this host (heap 3072
  // OOM, heap 5120 OOM-killed, system swap 100% full). The getSnapshot
  // loop is located by code analysis + route tests instead.
  // Phase 0 (selena-webapp-merge): NO react/react-dom alias. An earlier
  // version aliased both onto node_modules/react(-dom); that bypassed Next's
  // conditional-exports handling, so the server bundle got the CLIENT React
  // build and prerendering died at the first hook call ("Cannot read
  // properties of null (reading 'useContext')", build 17, page /_global-error).
  // A single copy is already guaranteed: `npm ls react react-dom` shows one
  // deduped 19.3.1, and Next aliases react to the project root itself.
  webpack: (config) => {
    // Phase 0: the vendored @hermes/shared package and parts of the Webapp
    // tree import sibling TS modules with ESM `.js` extensions
    // (e.g. `from './billing-policy.js'`). Webpack must map those onto the
    // .ts sources; the donor's Vite build did this natively.
    config.resolve.extensionAlias = {
      ...config.resolve.extensionAlias,
      ".js": [".ts", ".tsx", ".js", ".jsx"],
      ".mjs": [".mts", ".mjs"],
    };
    return config;
  },
};

export default nextConfig;
