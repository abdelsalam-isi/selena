# Selena Native Android App — DESIGN

**Status:** DESIGN PHASE ONLY — no code, no build, no store submission.
**Owner order:** 2026-11-13 ~18:00 EET, refined ~18:01 EET (Google Play target; show the design first as a tappable prototype; scope = everything, more than the web app; pages must be REAL navigable screens, not a merged tree).
**Work dir:** `~/workspace/selena-native-app-20261113/`
**Companion files:** `prototype/index.html` (tappable mockup of all 27 screens), `BUILD-PLAN.md`.

**Claim key (used throughout):** ✅ Verified · ◐ Partially Verified · ◇ Inferred · ❓ Unknown.
Every capability claim cites a real source in §10. Nothing here is invented.

---

## 1. Recommendation — one stack

### Recommended: **Native Kotlin + Jetpack Compose, Android-only, one codebase**

| Decision | Choice | Why (one line) |
|---|---|---|
| Language/UI | Kotlin + Jetpack Compose, Material 3 Expressive | First-day access to every Android API the owner wants; Compose is the default Android UI toolkit in 2026 ✅ |
| Target | Android only (Google Play) | The owner asked for Android only. No iOS cost, no iOS review risk |
| Backend | Same gateway/dashboard APIs as the web app (see §4) | No new backend. The app is a client, not a new system |
| Sharing later | KMP shared-logic module as a **Phase-2 option only** | Keeps the door open if iOS ever comes, without paying the toolchain cost now |
| Explicitly NOT | WebView shell as the app | Would repeat the merged-tree sin the owner banned; see §3.5 |

**Why native wins for THIS app specifically** (not in general):

1. **The whole point is Android integration.** Assistant role (`VoiceInteractionService`), exact alarms (`AlarmManager.setAlarmClock`), Quick Settings tile (`TileService`), home-screen widget (Glance), foreground service with typed `foregroundServiceType`, FCM push, lock-screen shortcut (manual/OEM-guided setup — no AOSP API adds one, see §2) — every one of these is a native API with zero bridge, except the lock-screen shortcut, which is a guided manual setup in every stack. In Flutter/RN each of them is a plugin (or custom native module written in Kotlin anyway), so the "cross-platform saves effort" argument collapses: the differentiating features are native either way, and only the 22 chat/settings screens would be shared.
2. **Live Mode voice + live Screen are media paths.** Voice (Gemini Live) needs low-latency audio + mic; Screen needs a live remote view. Native owns both; a WebView adds a render layer and a failure mode the owner has already banned ("Temporary error, try again" must never happen again).
3. **Play policy.** Exact alarms and foreground services are policy-gated (core-use-case justification). A native app declares and justifies them directly; a hybrid app must justify the same permissions through a plugin layer, with more review surface.
4. **Team fit.** The Selena/Hermes stack is already Kotlin-adjacent (Hermes Desktop is Electron/JS, the web app is TypeScript/React) — but the Android surface is small and specific; one Kotlin developer (or agent team) owns it end to end. The 22 screens are mostly lists, forms, and a chat stream — Compose handles them with far less code than the web tree they mirror.

**What native costs:** Android-only means no iOS later without a second build — accepted, because the owner asked for Android/Play only. Hiring/knowledge is Kotlin-specific — accepted, because the native surface is the product.

---

## 2. Stack comparison (researched by meaning, 2026-11-13)

Sources: §10. All rows grounded in the cited comparisons or Android documentation.

| Capability | Native Kotlin + Compose ✅ RECOMMENDED | Flutter | React Native | Kotlin Multiplatform (KMP + CMP) | Native shell + WebView (Capacitor-style) |
|---|---|---|---|---|---|
| Play Store path | AAB + Play App Signing, targetSdk 36 ✅ | Same AAB path ✅ | Same AAB path ✅ | Same AAB path ✅ | Same AAB path, but Play/App Store review risk if the app is "just a website" (App Store Guideline 4.2; Play has no identical rule, but a thin wrapper is a weak product) ◐ |
| Alarm / Clock (exact) | `AlarmManager.setAlarmClock` / `setExactAndAllowWhileIdle`, direct ✅ | Via plugin; exact-alarm permission flow must be bridged ◐ | Via library (e.g. Notifee); same bridging ◐ | Native Android code via `actual` ✅ | Plugin + native code; WebView timers freeze in background — must use FGS anyway ◐ |
| Background work | `WorkManager` (deferrable) + typed foreground service (live) ✅ | WorkManager plugin; FGS via plugin ◐ | Same, via libraries ◐ | Same as native on Android ✅ | FGS required; WebView suspended when backgrounded ✅ (documented) |
| Default-assistant role (long-press Home) | `VoiceInteractionService` + `RoleManager.ROLE_ASSISTANT`, direct ✅ — **already proven by Hermes Mobile** (Hy4ri/hermes-mobile PR #758, verified on Android 16 emulator) ✅ — **with the C3 correction:** PR #758's own notes record its in-app role-request row **failed** ("Package name cannot be null or empty" → silent no-op) and was removed; setup happens in **system Settings** (Settings → Apps → Default apps → Digital assistant app). The app attempts `RoleManager.createRequestRoleIntent(ROLE_ASSISTANT)` but the primary onboarding flow is a deep link to system Settings with the manual path. PR #758's proof used a **shell force-grant** (`cmd role add-role-holder`) on an emulator, not a normal user tap-through — the retail-device tap flow is still unproven. ✅ | Needs custom native module — Dart cannot do it alone ◐ | Needs custom native module ◐ | Native Android module ✅ | Needs custom native module ◐ |
| Lock-screen shortcut | Manual / OEM-guided ◐ — **no standard AOSP API adds a shortcut to the lock screen**; `ShortcutManager` covers launcher/app shortcuts (`requestPinShortcut`, dynamic shortcuts) only. The app guides the user through the device's own lock-screen settings. ✅ | Via plugin ◐ | Via plugin ◐ | Native ✅ (launcher shortcuts; lock-screen placement still manual/OEM-guided) | Plugin ◐ |
| Quick Settings tile | `TileService`, direct; `requestAddTileService` (API 33) ✅ | Custom native module ◐ | Custom native module ◐ | Native ✅ | Custom native module ◐ |
| Widget | Jetpack Glance (Compose) ✅ | Plugin, limited Glance interop ◐ | Plugin ◐ | Native ✅ | Plugin ◐ |
| Deep links | App Links / intent filters, direct ✅ | Supported ✅ | Supported ✅ | Supported ✅ | Supported ✅ |
| Push | FCM `FirebaseMessagingService`, direct ✅ | FCM plugin ✅ | FCM library ✅ | Native ✅ | Push plugin ✅ |
| Offline behavior | Room + DataStore, full control ✅ | Good ✅ | Good ✅ | Shared data layer (SQLDelight/Room) ✅ | WebView cache; offline = cached web ✅/◐ |
| Live stream + Screen | Native rendering, lowest latency ✅ | Good, but voice/screen need platform channels ◐ | New Architecture closed most gaps; media still native modules ◐ | Native UI ✅ | WebView is the performance ceiling; animation-heavy stream feels like a website in a frame ◐ |
| Maintenance cost | One codebase, one release track; yearly Android SDK bumps | One codebase + Flutter SDK + plugin upgrades | One codebase + RN + library upgrades (noted as higher year-1 maintenance in 2026 comparisons) | Shared logic + native UIs; most toolchain surface (Gradle + Xcode if iOS added later) | One web codebase + shell; cheapest to start, highest UX debt; every new native feature = new plugin |
| Time to first Play release | Medium (22 screens are real work in any stack) | Fast | Fastest for a web/JS team | Medium | Fastest — but ships the web app in a frame, which the owner explicitly rejected as the shape |

**Prior art found (someone built the same idea):**
- **Hermes Mobile (Hy4ri/hermes-mobile)** — an Android client for Hermes, with the default-assistant registration (`AssistantService : VoiceInteractionService`, verified on an Android 16 emulator, long-press Home → chat). This proves the assistant-role path end to end and gives the build phase a reference implementation to study — not to copy blindly (Selena's app is bigger: 22 interfaces + Play + full Selena identity). ✅ (source: github.com/Hy4ri/hermes-mobile/pull/758, issues/757)
- **Eliza (elizaOS/eliza #12185)** — an AI-agent app that already ships an Android assist activity, Quick Settings tile, home-screen widget, app shortcuts, and share handling; its own research notes the missing piece is exactly `VoiceInteractionService` + runtime role request. Confirms the entry-point checklist used in §6. ✅
- **Glass (jtwolfe/glass)** — a stopgap default-assistant shell for an AI assistant: `VoiceInteractionService` + `RoleManager.ROLE_ASSISTANT`, long-press Home opens chat and starts listening. Same pattern, third independent implementation. ✅

**Verdict:** native Kotlin is the only option where *every* owner requirement is a first-class API with no bridge, no plugin, and no second codebase. Flutter/RN/KMP are all legitimate, production-grade 2026 stacks — they lose here on the specific requirement list, not on quality.

---

## 3. The 22-interface map — grounded in the real tree

**Method:** read-only SSH to the host, read `/opt/selena-web/src/webapp/app/routes.ts` (the merged tree served on :3100) plus directory listings. ✅

**Finding — the count reconciles exactly:** `APP_ROUTES` in `routes.ts` defines **20 routes**. `KNOWN_PLUGIN_PATHS` adds **2 plugin pages** (`/groups`, `/kanban`). **20 + 2 = 22 interfaces.** `/onboarding` is a trigger route (not an interface) and `/memory-graph` is a legacy alias that redirects to `/starmap` — neither counts. `/blueprints` opens the Cron overlay and `/generation-tree` opens the Agents "Spawn tree" — they are views inside Cron/Agents, not separate interfaces. ✅

| # | Interface | Route (web) | Purpose in the app | Prototype |
|---|---|---|---|---|
| 1 | Chat | `/` (new chat / session) | The heart: conversation + live work-stream display | `chat` |
| 2 | Command Center | `/command-center` | All sessions + running tasks at a glance | `command-center` |
| 3 | Capabilities | `/capabilities` | Catalog + 7 sub-tabs: catalog · plugins · skills · connectors · mcp · toolsets · ui (verified as directories on disk ✅) | `capabilities` |
| 4 | Messaging | `/messaging` | Connected channels (WhatsApp etc.) | `messaging` |
| 5 | Webhooks | `/webhooks` | Inbound event hooks | `webhooks` |
| 6 | Artifacts | `/artifacts` | Files the agent built (presentations, docs, images) | `artifacts` |
| 7 | Media | `/media` | User's own media (delivered + uploaded) | `media` |
| 8 | Files | `/files` | User's own files list | `files` |
| 9 | Cron | `/cron` (+ `/blueprints` view) | Scheduled tasks + Blueprints | `cron` |
| 10 | Profiles | `/profiles` | User profiles / identities | `profiles` |
| 11 | Agents | `/agents` (+ `/generation-tree` view) | Agent roster + Spawn tree | `agents` |
| 12 | Starmap | `/starmap` (alias `/memory-graph`) | Memory map, per user | `starmap` |
| 13 | Projects | `/projects` | Projects | `projects` |
| 14 | Kanban | `/kanban` (plugin page) | Project board — **per-user scoping required (§36)** | `kanban` |
| 15 | Groups | `/groups` (plugin page) | Group chats with Selena | `groups` |
| 16 | Leaderboard | `/leaderboard` | Activity ranking | `leaderboard` |
| 17 | Usage | `/usage` | Plan, consumption, quota meter (300,000/300,000) | `usage` |
| 18 | Settings | `/settings` | All settings incl. appearance, models, memory, billing, connections, delegation | `settings` |
| 19 | Calls | `/calls` | **Reserved, NOT built** — honest not-built state in the web tree; the app shows the same honest state, not a fake loader | `calls` |
| 20 | Session Import | `/session-import` | Import a session | `session-import` |
| 21 | Live Mode | (chat overlay in web; own screen in app) | Live voice — Gemini Live, 1 free minute per user | `live` |
| 22 | Screen (live) | (chat/screen in web) | Watch the agent work on a site — own Screen only | `screen` |

**Notes on the count:** Live Mode and Screen are not separate `APP_ROUTES` entries — in the web tree they live inside chat (`app/chat/screen/`, Live overlay). They are counted here as interfaces 21–22 because the owner requires them as visible, reachable screens in the app, and the prototype gives each its own screen. If the owner counts strictly by `APP_ROUTES` + plugins, the list is 1–20; either way every destination exists as a real screen in the prototype. ◐ (counting convention — flagged, not hidden)
**Supporting surfaces that are NOT separate interfaces** (components/overlays in the tree, kept as in-app UI not nav destinations): command palette, context menu, right sidebar (files/review/terminal), HUD, quick-entry, wake indicator, overlays, shell, pet-generate/pet-overlay, session picker. ✅ (verified as directories under `app/`)
**Login** is the entry screen, not one of the 22. ✅

### Navigation map (the app must show this — and the prototype does)

- **Bottom nav (always visible):** Chat · Live · Files · Command Center · More (drawer).
- **Drawer ("More"):** all 22 interfaces grouped (Core / Hermes interfaces / Android-native), plus Login. Every row tappable → deep link (`selena://…` + matching `https://selena.example.com/…` App Link).
- **Inside Chat:** Live Mode button (top, next to subscriptions — owner's placement), Screen button, Artifacts shortcut.
- **Inside Capabilities:** 7 tabs (catalog/plugins/skills/connectors/mcp/toolsets/ui).
- **Inside Cron:** Tasks tab + Blueprints tab. **Inside Agents:** Agents tab + Spawn-tree tab.
- **Inside Settings:** sections incl. an "Android" section linking to the 4 native screens (Assistant, Alarms, Widgets & Tile, Notifications).
- **Native screens (beyond the web app):** Alarms, Default Assistant, Widgets & Tile, Notifications — grouped under "Android-native" in the drawer and linked from Settings → Android.
- **Deep links:** every screen has a route; a notification, widget, tile, alarm, or assistant invocation lands on the exact screen (e.g. alarm → chat with the reminder context; FCM "turn finished" → that session).

**Anti-merge rule (owner requirement):** each interface is a real Compose destination in the navigation graph with its own route, ViewModel, and data source. No screen may exist only as a file in a merged tree with no route. The prototype demonstrates this: 27 screens, all reachable by tapping, hash-routed (`#/chat`, `#/kanban`, …). ✅ (prototype is a standalone HTML page; render-proven under jsdom — all 27 hash routes render their own screen, zero JS errors, choice tap + composer send verified; proof commands + output in `FIX-REPORT.md` §C1)

---

## 4. Architecture — how the app talks to the backend

```
Android app (Kotlin + Compose)
  │  HTTPS + WSS, same origin as the web app
  ▼
selena.example.com (:3100, merged web tree / dashboard)
  │  session cookie + short-lived WS ticket (socket-ticket)
  ▼
Hermes gateway + dashboard (existing)
  │  (quota 300K/day fail-closed, authority-path gate, per-user scoping)
  ▼
state.db / models / skills / MCP / connectors (existing, unchanged)
```

- **Transport: the SAME as the web app.** The app logs in the same way, holds the same session, calls the same REST endpoints under `/app/selena/api/…` and opens the same WebSocket with the same ticket pattern (`/api/webapp/socket-ticket` exists in the tree ✅). No new backend is built for the app. ◐ (endpoint paths verified on disk; the exact session-cookie flow for a native client is to be confirmed against the live login during build — flagged in BUILD-PLAN)
- **Phase B / API-server state — decisive for auth (read the migration report):** Phase A verdict was **NO-GO as a transport swap** (`~/workspace/api-server-migration-20261109/COVERAGE-REPORT.md` ✅): the API server has **no per-user auth and no per-user scoping** — one shared operator Bearer key, unscoped session/job reads, no free-tier quota enforcement. The flip-to-GO path is: (1) server-side per-user proxy minting short-lived per-user tokens, (2) handler-side row-level scoping, (3) per-user quota on API turns, (4) two-user own-only proof. **Therefore the app MUST NOT authenticate against the raw API server.** It authenticates through the dashboard/web path (per-user session + ticket) until the Phase B scoping work lands and is proven; only then may chat turns migrate, and only chat turns. This is a hard constraint, not a preference. ✅
- **Per-user scoping (§36):** enforced server-side (Round 2 allow-list work), never trusted to the client. The app must never receive another user's data to filter locally. Kanban, Starmap, Profiles, and Groups are the §36-sensitive screens — each needs a two-user own-only proof before its Play release (same bar as the API-server flip). ✅
- **Offline behavior:** Room cache for sessions, messages, files metadata, usage meter; DataStore for settings. Reads work offline; sends queue and sync on reconnect. **Honest rule:** anything not yet synced is labelled "not sent yet" — no fake success. Live Mode and Screen require connectivity (stated in-app). ◇ (design decision, standard Room/DataStore pattern)
- **Push:** FCM data messages (high priority, sparingly) → `FirebaseMessagingService.onMessageReceived` → local notification; tapping deep-links to the session. A data message that needs work starts a short foreground service or defers to WorkManager; heavy work never runs inside the FCM callback. ✅ (standard FCM model)
- **Voice:** Live Mode uses the same Gemini Live path as the web; audio via native mic/speaker, first audio target ≤2s (owner's bar). ◐ (web Live Mode is live-proven; the native audio path is unproven until build)

---

## 5. Display-stream UI (Hermes-style live work-stream)

**Alignment checkpoint: CLOSED (2026-11-13, fix round).** The sibling spec has landed: `~/workspace/hermes-display-stream-20261113/SPEC.md` (written 2026-11-13 16:05 — i.e. before this DESIGN.md was written; the original "folder does not exist yet" claim was already stale when written and is now removed). This section is aligned to that SPEC; the build phase consumes it, and the two tracks must not duplicate F7-G3 work. ✅

**Diff — brief-only contract vs the SPEC (what changed):**
1. **Block types (SPEC §2):** the brief's 9-beat sequence becomes **15 typed stream items**: `talk`, `think`, `tool`, `action`, `search-progress`, `choice`, `login`/`plugin-connect`, `input-prompt`, `file`, `error`, `subagent`, `status`/`todo`, plus the **Screen item** (§5). Each has a defined payload, emitter, renderer, and styling rule — the app implements exactly these, no invented item type.
2. **Choice / clarify (SPEC §2.6, ownership C9):** invocation, structured payload production, and `clarify.lock`/`clarify.respond` are **owned by the front-agent expansion track (F7-G3)** — the app only *renders* the payload (`request_id`, `session_id`, 1–5 questions, `timeout_s` default 300). Desktop rules apply: **no countdown, no composer lock, submit-while-pending skips the choice, card settles in place (D-1), per-session parking + sidebar "needs input" badge**. The renderer **NEVER fakes tappable options from a text-only ask** (D-5). The app's choice rendering waits on the expansion track's frozen payload shape (SPEC Q1) and adapts via an adapter — it designs no competing clarify mechanism.
3. **Approval (SPEC §2.6 pattern):** same plumbing as choice; choices `once | session | always | deny`; queue + 300 s timeout + fail-closed expiry are **gateway-side** (exist); the app renders the card and answers `approval.respond`.
4. **Todo (SPEC §2.12):** full snapshots `{todos, revision}` — **REPLACE, never merge**; stale revisions dropped; checklist renders in the one composer status stack with `X/Y` progress.
5. **Tool card — normative visual (SPEC §2.3, D-4):** red left border `#E5484D` + red-tinted leading edge, **shine sweep 1.2 s, single-pass, opacity ≤ 0.10**, `prefers-reduced-motion` disables it; status glyphs (running = pulsing gold dot, done = ✓, failed = ✕); a failed tool settles with a plain-Arabic failure **and the next card narrates the pivot** — never a silent approach swap.
6. **Think / robot (SPEC §2.2):** `RobotPhase = thinking | working | waiting | done | error`; the robot stays visible for the **whole reply** (waiting included) and settles to `happy` on done / `upset` on failed. Thinking text, if any, renders in the existing collapsible `ThinkingBlock` — never as the main reply, never fabricated client-side.
7. **Error (SPEC §2.10):** typed card per code, 8 layers (`provider | endpoint | streaming | auth | billing | gateway | runtime | disk`), Arabic headline + hint + correct action (Retry / Switch provider / Edit / Copy details). The literal string **"Temporary error, try again" must NEVER render**. No-response guard: an empty turn renders a typed `no_response` card. **Busy indicator MUST clear on every terminal transition** (Hermes defect correction — its spinner never cleared).
8. **Screen model (SPEC §5):** a Screen card in-stream (thumbnail when available + human target + **"شاهد الشاشة"** button); tapping opens the EXISTING Screen pane — **no auto-open** (D-6). Guard step 1b fail-closes (4031) without a provisioned home; observe tickets are single-use, short-lived, bound to the authed user + own profile; **display controls are denied for EVERYONE including superadmin** — the stream never offers a control. **L2 limit (honest):** until session→profile binding lands, the Screen shows **the user's own idle desktop, not the agent's live work** — the honest label until then is **"شاهد شاشتك"**, not "watch the agent work". **Open question (SPEC Q4, for the parent):** the sidebar Screen item is gated on `isSuperAdmin` while the owner's rule says "Screen is for EVERYONE" — whether the in-stream card bypasses that gate, or the gate must change, is undecided and must be recorded before the Screen build piece starts.
9. **Isolation (§36, SPEC §1.5):** every item carries server-stamped `owner_user_id` + `session_id`; the renderer **drops any item whose `session_id` ≠ the open conversation**; the server drops any item whose `owner_user_id` ≠ the authed user. §36 is **per-item**: an item type that fails its scoping check does not ship (the rest of the stream may).
10. **Event mapping (SPEC §4):** gateway WS → bridge (`hermes-agent.ts`) → SSE (`buffer.ts`/`client.ts`) → stream item. Rows verified flowing today: `message.delta`, `tool.start`/`tool.complete`, `status.update`, `subagent.*`, `reasoning.delta`. Rows **missing at the bridge today** (the app consumes them once the bridge lands; the app does NOT build the bridge): `message.interim`, `tool.generating`, `tool.progress`, `todo.updated`, `clarify`/`approval` server requests, `error`, `request.cancel`, `notice`, `browser.progress`, `moa.*`. An unknown gateway frame is logged server-side and answered `-32601` if it is a server→client request — never silently dropped.

**App implementation:**
- One `Stream` composable renders the turn as an ordered list of the SPEC §2 typed blocks: `Talk`, `Think`, `ToolCall` (red `#E5484D` border + 1.2 s single-pass shine sweep), `Action`, `SearchProgress`, `Choice` (tappable options; tap stages, Confirm sends per-question locks, card settles in place), `ApprovalCard`, `ConnectCard` (login/plugin — opens the existing connect flow, returns to the same stream; never collects a secret in-stream), `InlineInput` (mid-stream field; refuses secret requests with a refusal card), `FileCard`, `ErrorCard` (typed), `SubagentCard` (dock count + expanded task + completion line), `StatusStack` (status lines + todo checklist, one stack above the composer), `ScreenCard`.
- The Selena robot avatar stays visible for the whole reply (owner requirement — same robot as Live Mode), with the §2.2 mood mapping.
- Tool cards show the tool's Arabic label (Selena-side label map keyed on the machine name; unknown tools fall back to "بيشتغل على طلبك…"), a one-line plain-words description (no raw JSON, no technical dump on the user surface), elapsed time, and expandable detail for the curious. Machine fields (`tool_name`, `tool_id`, error codes, paths, token counts) are payload-only, never rendered.
- Choice cards are the ask-and-choose interaction the owner loves most: the stream pauses, the user taps, the turn continues. If the user ignores the choice, the turn continues with the stated default after the 300 s timeout settles the card — never a silent stall, never a "Temporary error, try again".
- **Screen:** a `Screen` destination with a live remote view + status line; own Screen only; no Take over control exists anywhere in the UI (removed by design, per the owner's correction). Until L2, the honest in-app label is "شاهد شاشتك" (§5.4 above).

The prototype's Chat screen demonstrates all of this with mock data: think block, red tool card with shine animation, tappable choice card that continues the stream, inline composer. ✅ (prototype — standalone HTML page, render-proven: all 27 screens reachable under jsdom with zero JS errors; see `FIX-REPORT.md` §C1)

---

## 6. Android integration roadmap (phases — detail in BUILD-PLAN.md)

| Phase | Ships | Notes |
|---|---|---|
| P0 | **Design approval (this deliverable + prototype walkthrough)** | Owner sees every screen first. No build before approval. |
| P1 | Foundation: auth (web session), nav graph (22 routes), Chat + live stream, usage meter | The app is usable as a chat client |
| P2 | The 22 interfaces in waves: core 6 (Chat, Files, Artifacts, Media, Usage, Settings) → next 8 → remaining 8 | Each wave: real screen + two-user §36 proof where it applies |
| P3 | Native integrations: Alarms (setAlarmClock), Assistant role, Quick Tile, Widget, lock-screen shortcut (manual/OEM-guided setup — no AOSP API), FCM push | Each behind its own permission/setup screen with plain-words explanation |
| P4 | Play: closed test (12 testers / 14 days), listing, review, production | See §7 |
| P5 | Hardening: offline queue, battery/OPPO guidance, accessibility, RTL polish | |

---

## 7. Google Play path

- **Format:** Android App Bundle (`.aab`), not APK — required for new apps since Aug 2021. ✅
- **Signing:** Play App Signing — Google holds the app signing key; the team holds only the upload key (RSA ≥2048-bit). **No keystore is created in this design phase** (per the brief). The upload key must be created, backed up offline in the Secure Vault, and its SHA-256 recorded at build start. ✅
- **Target API:** new apps must target **Android 16 (API 36)** since 31 Aug 2026. The extension to 1 Nov 2026 that some guides mention has **expired** (today is 13 Nov 2026) — API 36 is now a hard floor. Set `targetSdk = 36`; `minSdk` is separate — recommend minSdk 26 (Android 8) so the owner's OPPO A76 and older devices work. ◐ (per Google Play Help via 2026 guides; re-verify in Play Console at build start, since Google moves this yearly)
- **16 KB page size:** required for apps targeting Android 15+ since 1 Nov 2025 — the chosen stack must support it (native Kotlin: yes; check any native library at build). ◐
- **Account:** Play Console developer account, one-time $25. **The closed-test rule (≥12 testers opted in continuously for ≥14 days before production access) applies to personal accounts created after 13 November 2023; organization accounts are exempt** — this is why DESIGN.md §12 decision 4 (personal vs organization) matters. Meeting 12/14 only makes the account **eligible to apply** for production access; Google reviews the application separately. This is on the critical path — recruit the 12 testers during P2, not P4. ✅
- **Listing:** privacy policy URL (required), data-safety form (account data, FCM token, exact alarms, foreground service — declare honestly), screenshots incl. the live-stream and assistant screens, Arabic + English descriptions (Arabic first).
- **Permissions needing Play declarations:** exact alarms (`SCHEDULE_EXACT_ALARM` — core-use-case justification: user-set alarms/reminders; `USE_EXACT_ALARM` is NOT used — Play restricts it to alarm/timer/calendar apps and Selena does not qualify), foreground services (typed, with use-case justification), notifications. Declare only what the phase ships.

---

## 8. Permissions (with why each is needed)

| Permission | Why | Phase |
|---|---|---|
| `INTERNET`, `ACCESS_NETWORK_STATE` | Talk to the backend at all | P1 |
| `POST_NOTIFICATIONS` (runtime, Android 13+) | FCM + alarm/reminder notifications | P3 |
| `SCHEDULE_EXACT_ALARM` (user-granted; check `canScheduleExactAlarms()`) | User-set exact alarms/reminders | P3 |
| `RECEIVE_BOOT_COMPLETED` | Re-arm alarms after reboot | P3 |
| `FOREGROUND_SERVICE` + typed `FOREGROUND_SERVICE_*` (e.g. `dataSync`, `microphone` for Live) | Live Mode voice + long work while backgrounded; Android 14+ requires a type | P1/P3 |
| `RECORD_AUDIO` | Live Mode mic | P1 |
| `BIND_VOICE_INTERACTION` (service permission) | Default-assistant role | P3 |
| `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS` (via settings intent, not a demand) | Ask the user to exempt the app on OPPO/ColorOS (see §9) | P3 |
| `SET_ALARM` (intent) | Offer to hand an alarm to the system Clock app as a fallback | P3 |
| `READ_MEDIA_*` / photo picker | Attach images/files from the device | P2 |
| `VIBRATE` | Alarm haptics | P3 |

No permission is requested before the feature that needs it is used, and each request screen explains in plain words what it does. No accessibility service — using one for button interception would violate Play policy (see §9).

---

## 9. Honest limits

1. **Power button — CANNOT be hijacked.** On stock Android a third-party app cannot intercept the power button or prevent screen-off; `onKeyDown(KEYCODE_POWER)` is unreliable on Android 10+ and only system-signed apps can fully intercept it. Using an `AccessibilityService` for this violates Google Play policy. ✅ (sources: §10)
   **Real equivalents (all in the design):** default-assistant role (long-press Home / corner swipe) · lock-screen shortcut · Quick Settings tile · home-screen widget · launcher shortcuts. The prototype's Assistant screen states this plainly.
2. **OPPO A76 / ColorOS — aggressive background restrictions.** ColorOS (and MIUI/EMUI/FuntouchOS/One UI) add a vendor battery optimizer on top of AOSP: it can kill background processes, suspend WorkManager queues, suppress `BOOT_COMPLETED` to non-whitelisted apps, and pause foreground services — **no library or API can override the vendor's battery manager**. ✅ (sources: flutter_workmanager troubleshooting, notifee OEM docs, luno OEM-reliability doc)
   **What this means for Selena on the owner's phone:**
   - Deferred work (WorkManager) is a *best-effort* safety net, never the timing guarantee.
   - Time-critical reminders use `setAlarmClock` — the strongest guarantee Android exposes, generally respected by vendor optimizers even when they drop `setExactAndAllowWhileIdle` and kill foreground services. ✅ (notifee docs)
   - The app must include a first-run **"Make Selena reliable on your phone"** screen that deep-links to the exact ColorOS screens (Settings → Battery → Allow background running; Startup manager / auto-launch) and detects on every cold start (via `BOOT_COUNT` comparison) whether a reboot happened without `BOOT_COMPLETED` delivery, re-arming persisted alarms itself. ✅ (pattern documented in notifee fork)
   - Push via FCM still arrives (Play services holds the connection), but high-priority data messages are the only ones that wake Doze reliably — use sparingly.
   - **Unknown to verify on the device at build start:** the owner's OPPO A76 exact Android/ColorOS version and which toggles exist on that firmware. ❓
3. **Exact alarms are a privilege, not a default.** Android 14 denies `SCHEDULE_EXACT_ALARM` by default for most newly installed apps; the app must check `canScheduleExactAlarms()` and send the user to Settings. Play also audits the core-use-case justification. Design the UX so a denied exact alarm degrades gracefully (inexact reminder + "enable exact alarms" prompt), never silently. ✅
4. **Android 15+ foreground-service limits** — for apps targeting API 35+, the `dataSync` and `mediaProcessing` foreground-service types are each limited to ~6 hours in a 24-hour period. Long-running agent work must be chunked through WorkManager, not held in a foreground service indefinitely. `microphone` (Live Mode) is **not** one of the capped types. ✅ (Android developer docs: FGS timeout)
5. **Screen / Live need connectivity.** No offline pretence. ◇
6. **The display-stream spec alignment is DONE** (§5) — aligned to the sibling SPEC.md; the L2 Screen limit (own idle desktop until session→profile binding) is recorded in §5.
7. **Calls is not built** — in web or app. The app shows the honest reserved state. ✅

---

## 10. Sources

- Stack comparison 2026: shantiinfosoft.com/blog/flutter-vs-react-native-vs-native-2026/ · abuqitmirlabs.tech/blog/flutter-vs-react-native-vs-native-your-mobile-app-stack-2026 · 2026.globalbit.co.il/blog/native-vs-flutter-vs-react-native · forasoft.com/blog/article/native-or-cross-platform-application-213
- KMP/CMP: batteriesincluded.io/insights/kotlin-multiplatform-and-compose-multiplatform · batteriesincluded.io/blog/kotlin-multiplatform-vs-flutter (KMP stable since 1.9.20 Nov 2023; CMP for iOS stable 1.8.0 May 2025; Google's official support is for shared business logic)
- Hermes Mobile assistant proof: github.com/Hy4ri/hermes-mobile/pull/758 · github.com/Hy4ri/hermes-mobile/issues/757
- Glass assistant shell: github.com/jtwolfe/glass/blob/HEAD/android/README.md
- Eliza mobile integration: github.com/elizaOS/eliza/issues/12185
- Exact alarms: copyprogramming.com Android 12–14 alarm guides · awakewiki.org/permissions/normal/schedule-exact-alarm/ (SCHEDULE_EXACT_ALARM denied by default on Android 14 for most apps; USE_EXACT_ALARM restricted to alarm/clock/calendar apps on Play — NOT used by Selena, see §8)
- OEM background killing: github.com/fluttercommunity/flutter_workmanager/blob/HEAD/docs/troubleshooting.mdx · github.com/marcocrupi/react-native-notify-kit (OEM Background Restrictions; SET_ALARM_CLOCK as strongest guarantee) · github.com/cbagajurel/luno/blob/HEAD/web/app/docs/android/oem-reliability/page.mdx
- Power button: w3tutorials.net/blog/override-power-button-just-like-home-button/ · lifetips.alibaba.com/tech-efficiency/how-to-remap-the-hardware-buttons-on-your-android-phone (third-party remap without root/ADB is not true remapping; AccessibilityService use for this violates Play policy)
- Quick Settings tile / widget / shortcuts: github.com/urnetwork/android/blob/HEAD/QUICKCONNECT.md (Glance 1.2, TileService, requestAddTileService API 33) · deepwiki.com/robinsrk/flip_2_dnd/7-app-entry-points
- FCM: dharmsy.com/blog/how-fcm-works-complete-guide · projectech.in/guides/fcm-push-notifications-android-guide/ · stackvora.tech/kb/push-notifications (HTTP v1 API; data vs notification payloads; Doze delays normal-priority)
- Capacitor/WebView shell: github.com/lettland/bb-plugins/blob/HEAD/plugins/devkit/content/skills/ts-capacitor/SKILL.md (WebView suspended in background; secrets never in the bundle) · virgodev.com/pages/blog/capacitor-vs-native-app-development/index · testmuai.com/learning-hub/pwa-vs-native/
- Play 2026: theionproject.com/blog/play-console-checks-before-publishing/ · deesu.org/blog/how-to-publish-app-on-google-play · dev.getfeedbackkit.com/blog/publish-app-on-google-play · primetestlab.com/blog/google-play-publishing-requirements-2026 (target API 36 since 31 Aug 2026; AAB required; Play App Signing; 12 testers / 14 days for new personal accounts; $25; 16 KB page size)
- Internal (verified on disk / in workspace): `routes.ts` in `/opt/selena-web/src/webapp/app/` (20 routes + 2 plugin paths = 22) · `~/workspace/api-server-migration-20261109/COVERAGE-REPORT.md` (Phase A NO-GO) · `~/workspace/merge-phase4-completion-20261109/` (Phase 4 merge) · owner orders in MEMORY.md (2026-11-13 ~18:00/18:01 EET)

---

## 11. What the build phase needs (summary — detail in BUILD-PLAN.md)

Repo layout (new repo, not the web tree): `app/` (Compose UI + nav graph) · `core-network/` (API client, WS, auth) · `core-data/` (Room, DataStore) · `feature-*/` (one module per interface group) · `native/` (assistant service, tile, widget, alarms, FCM). CI: GitHub Actions (build + lint + unit tests + AAB). Signing: upload key in Secure Vault, never in the repo. Play: Console account + $25 + privacy policy + 12 testers recruited during P2.

## 12. Decisions the owner must make (after seeing the prototype)

1. **Stack:** native Kotlin + Compose (this design's recommendation) — approve or pick another from §2.
2. **Live Mode placement:** button at the top next to subscriptions (recommended — owner's own words) — confirm.
3. **The 12 closed-test testers:** who are they? Recruit during P2.
4. **Play Console account:** personal or organization? Who holds the $25 account and the upload key?
5. **Calls:** leave as honest not-built, or scope it as a build-phase feature?
6. **Assistant-role onboarding:** the app will guide the owner to set Selena as the default assistant via **system Settings** (Settings → Apps → Default apps → Digital assistant app), attempting `RoleManager.createRequestRoleIntent(ROLE_ASSISTANT)` first with the known Hermes PR #758 in-app failure recorded — confirm the owner wants that first-run prompt (it replaces Gemini on long-press Home).
7. **Min SDK:** 26 (Android 8) recommended — confirm the oldest device that must work.
