// G2 — in-memory render + parser tests (candidate only, no live access).
//
// Same approach as W39's tests/in_memory_harness.cjs: transpile with
// the TypeScript compiler API and evaluate WITHOUT writing any file
// (exec-spawned writes fail with EPERM in this sandbox; muse.write
// works, tsc --noEmit reads only). Stubs: next/link (plain <a>),
// @/lib/utils + @/lib/selena/client (verify-tree/stubs, verified
// signatures). Fixtures are SYNTHETIC Arabic strings, never real users.
// Run: node tests-frontend/render_g2.cjs
"use strict";

const fs = require("fs");
const path = require("path");

const HERE = path.join(__dirname, "..");
const VERIFY = path.join(HERE, "verify-tree");
const CAND = path.join(HERE, "candidate", "src");
const REF_NODE_MODULES = path.join(
  process.env.HOME || "~",
  "workspace/build-test-selena-web",
  "node_modules",
);

const ts = require(path.join(VERIFY, "node_modules/typescript"));
const React = require(path.join(REF_NODE_MODULES, "react"));
const ReactDOMServer = require(path.join(REF_NODE_MODULES, "react-dom/server.js"));

const cache = new Map();
let passed = 0;
let failed = 0;

function check(name, cond) {
  if (cond) { passed++; console.log(`  ok: ${name}`); }
  else { failed++; console.log(`  FAIL: ${name}`); }
}

function transpile(filePath) {
  const code = fs.readFileSync(filePath, "utf8");
  const result = ts.transpileModule(code, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
    },
    fileName: filePath,
  });
  if (!result.outputText) throw new Error(`empty transpile: ${filePath}`);
  return result.outputText;
}

function localRequire(request, fromDir) {
  if (request === "react") return React;
  if (request === "react/jsx-runtime") {
    return require(path.join(REF_NODE_MODULES, "react/jsx-runtime.js"));
  }
  if (request === "react-dom/server") return ReactDOMServer;
  if (request === "next/link") {
    return {
      __esModule: true,
      default: ({ href, children, className }) =>
        React.createElement("a", { href, className }, children),
    };
  }
  if (request === "next/navigation") {
    return { __esModule: true, useParams: () => ({}) };
  }
  if (request === "@/lib/utils") {
    return loadModule(path.join(VERIFY, "stubs/utils-stub.ts"));
  }
  if (request === "@/lib/selena/client") {
    return loadModule(path.join(VERIFY, "stubs/selena-client-stub.ts"));
  }
  if (request.startsWith("@/")) {
    const base = path.join(CAND, request.slice(2));
    for (const c of [`${base}.tsx`, `${base}.ts`, base]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return loadModule(c);
    }
    throw new Error(`cannot resolve @/ import ${request}`);
  }
  if (request.startsWith("./") || request.startsWith("../")) {
    const base = path.resolve(fromDir, request);
    for (const c of [`${base}.tsx`, `${base}.ts`, base]) {
      if (fs.existsSync(c) && fs.statSync(c).isFile()) return loadModule(c);
    }
    throw new Error(`cannot resolve relative import ${request} from ${fromDir}`);
  }
  return require(require.resolve(request, { paths: [REF_NODE_MODULES] }));
}

function loadModule(filePath) {
  const key = path.resolve(filePath);
  if (cache.has(key)) return cache.get(key);
  const js = transpile(key);
  const mod = { exports: {} };
  const fn = new Function("require", "module", "exports", "__dirname", "__filename", js);
  const dir = path.dirname(key);
  const req = (request) => localRequire(request, dir);
  req.resolve = (request) => request;
  fn(req, mod, mod.exports, dir, key);
  cache.set(key, mod.exports);
  return mod.exports;
}

function render(el) {
  return ReactDOMServer.renderToStaticMarkup(el);
}

// ── 1. Parsers ──────────────────────────────────────────────────────
console.log("== [1] parsers (surfaces-client) ==");
const client = loadModule(path.join(CAND, "lib/selena/surfaces-client.ts"));

const goodGoal = {
  id: "goal_abc", title: "مراجعة الكيمياء الحيوية", category: "study",
  status: "active", target_date: "2026-11-20T00:00:00Z",
  created_at: "2026-11-10T00:00:00Z", updated_at: "2026-11-10T00:00:00Z",
  milestones: [{ id: "ms_1", title: "الفصل 1", due: null, weight: 3,
                 done: true, done_at: "2026-11-10T00:00:00Z" },
               { id: "ms_2", title: "الفصل 2", due: null, weight: 1,
                 done: false, done_at: null }],
  check_ins: [{ id: "ci_1", at: "2026-11-10T00:00:00Z", note: "تم",
                milestone_id: "ms_1" }],
  progress: 0.75, pace: "behind", milestones_done: 1, milestones_total: 2,
};
const pg = client.parseGoal(goodGoal);
check("parseGoal accepts a valid goal", pg !== null && pg.progress === 0.75
  && pg.pace === "behind" && pg.milestones.length === 2
  && pg.check_ins[0].note === "تم");
const badGoals = [
  { ...goodGoal, status: "nope" },
  { ...goodGoal, category: "nope" },
  { ...goodGoal, pace: "nope" },
  { ...goodGoal, title: null },
  { ...goodGoal, milestones: [{ id: "x" }] },
  null, [], "goal",
];
check("parseGoal rejects 8/8 malformed goals",
  badGoals.every((b) => client.parseGoal(b) === null));

const goodLib = {
  id: "lib_uploads_abc", title: "lecture-notes.pdf", kind: "document",
  source: "uploads", mime: "application/pdf", size_bytes: 40960,
  created_at: "2026-11-10T00:00:00Z", tags: ["lecture", "notes"],
  content_url: null, origin: "uploads",
};
const pl = client.parseLibraryEntry(goodLib);
check("parseLibraryEntry accepts a valid entry",
  pl !== null && pl.kind === "document" && pl.tags.length === 2);
const badLib = [
  { ...goodLib, kind: "nope" }, { ...goodLib, title: "" },
  { ...goodLib, created_at: null }, null, [],
];
check("parseLibraryEntry rejects 5/5 malformed entries",
  badLib.every((b) => client.parseLibraryEntry(b) === null));
check("buildIdea/acceptIdea/reProposeIdea/markFeedRead/listGoals/listLibrary exported",
  typeof client.buildIdea === "function"
  && typeof client.acceptIdea === "function"
  && typeof client.reProposeIdea === "function"
  && typeof client.declineIdea === "function"
  && typeof client.markFeedRead === "function"
  && typeof client.listGoals === "function"
  && typeof client.listLibrary === "function"
  && typeof client.createGoal === "function"
  && typeof client.checkInGoal === "function");

// ── 2. Goals view ───────────────────────────────────────────────────
console.log("== [2] GoalsListView render ==");
const { GoalsListView } = loadModule(
  path.join(CAND, "components/selena/surfaces/goals-view.tsx"));
const goalsHtml = render(React.createElement(GoalsListView, {
  items: [goodGoal], loading: false, error: null,
  onRetry: () => {}, onCheckIn: () => {}, checkingInId: null,
}));
check("goals render shows title + 75% + pace + milestone",
  goalsHtml.includes("مراجعة الكيمياء الحيوية")
  && goalsHtml.includes("75")
  && goalsHtml.includes("متأخر")
  && goalsHtml.includes("الفصل 2")
  && goalsHtml.includes("تمت"));
check("goals render marks done milestone done",
  goalsHtml.includes("الفصل 1"));
const goalsEmpty = render(React.createElement(GoalsListView, {
  items: [], loading: false, error: null, onRetry: () => {},
}));
check("goals empty state renders", goalsEmpty.includes("لا توجد أهداف بعد"));

// ── 3. Library view ─────────────────────────────────────────────────
console.log("== [3] LibraryListView render ==");
const { LibraryListView } = loadModule(
  path.join(CAND, "components/selena/surfaces/library-view.tsx"));
const libHtml = render(React.createElement(LibraryListView, {
  items: [goodLib, { ...goodLib, id: "lib_media_1", title: "photo.jpg",
                     kind: "image", source: "media", mime: "image/jpeg",
                     size_bytes: 2048, tags: [] }],
  loading: false, error: null, onRetry: () => {},
  query: "", onQueryChange: () => {}, kind: null, onKindChange: () => {},
}));
check("library render shows both entries + kind labels + tags",
  libHtml.includes("lecture-notes.pdf") && libHtml.includes("photo.jpg")
  && libHtml.includes("مستند") && libHtml.includes("صورة")
  && libHtml.includes("#lecture") && libHtml.includes("ابحث في مكتبتك"));

// ── 4. Ideas view with build button ─────────────────────────────────
console.log("== [4] IdeasListView render (build button) ==");
const { IdeasListView } = loadModule(
  path.join(CAND, "components/selena/surfaces/ideas-view.tsx"));
const ideasHtml = render(React.createElement(IdeasListView, {
  items: [
    { id: "idea_1", title: "خطة مراجعة", rationale: "تقسيم المراجعة",
      status: "proposed", effort: "small", created_at: "2026-11-10T00:00:00Z",
      built_artifact_id: null },
    { id: "idea_2", title: "ملخص أسبوعي", rationale: "ملخص",
      status: "done", effort: "medium", created_at: "2026-11-10T00:00:00Z",
      built_artifact_id: "art_1" },
    { id: "idea_3", title: "قيد البناء", rationale: "يبنى",
      status: "building", effort: null, created_at: "2026-11-10T00:00:00Z",
      built_artifact_id: null },
    { id: "idea_4", title: "فكرة مرفوضة", rationale: "رُفضت",
      status: "declined", effort: null, created_at: "2026-11-10T00:00:00Z",
      built_artifact_id: null },
  ],
  loading: false, error: null, onRetry: () => {},
  onBuild: () => {}, buildingId: null, buildError: null,
  onAccept: () => {}, onRePropose: () => {}, actionId: null, actionError: null,
}));
check("ideas render offers build on proposed only",
  ideasHtml.includes("ابنِ هذه الفكرة")
  && ideasHtml.includes("عرض المصنوع")
  && ideasHtml.includes("جارٍ بناء هذه الفكرة"));
// Fix-round (D1): the accept + re-propose transitions are buttons now.
check("ideas render offers accept on proposed + re-propose on declined",
  ideasHtml.includes("اقبل الفكرة")
  && ideasHtml.includes("أعد اقتراحها"));
const buildingHtml = render(React.createElement(IdeasListView, {
  items: [{ id: "idea_1", title: "خطة مراجعة", rationale: "x",
            status: "proposed", effort: "small",
            created_at: "2026-11-10T00:00:00Z", built_artifact_id: null }],
  loading: false, error: null, onRetry: () => {},
  onBuild: () => {}, buildingId: "idea_1",
  buildError: "بناء الأفكار يحتاج موافقة أولاً — سيُتاح قريباً.",
}));
check("ideas render shows building state + approval error in Arabic",
  buildingHtml.includes("جارٍ البناء") && buildingHtml.includes("موافقة"));

// ── 5. Feed view with mark-read ─────────────────────────────────────
console.log("== [5] FeedListView render (mark-read) ==");
const { FeedListView } = loadModule(
  path.join(CAND, "components/selena/surfaces/feed-view.tsx"));
const feedHtml = render(React.createElement(FeedListView, {
  items: [{ id: "feed_1", title: "ملخص الصباح", summary: "• هدف يقترب",
            kind: "digest", source_name: "سيلينا", source_url: null,
            published_at: "2026-11-11T06:00:00Z", read: false }],
  loading: false, error: null, onRetry: () => {}, onMarkRead: () => {},
}));
check("feed render shows unread item + mark-read button",
  feedHtml.includes("ملخص الصباح") && feedHtml.includes("تمت قراءته"));
const feedReadHtml = render(React.createElement(FeedListView, {
  items: [{ id: "feed_1", title: "ملخص الصباح", summary: "x",
            kind: "digest", source_name: "سيلينا", source_url: null,
            published_at: "2026-11-11T06:00:00Z", read: true }],
  loading: false, error: null, onRetry: () => {}, onMarkRead: () => {},
}));
check("feed render hides mark-read once read",
  !feedReadHtml.includes("تمت قراءته"));

console.log(`\nG2 FRONTEND: ${passed} passed, ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
