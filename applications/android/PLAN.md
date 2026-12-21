# Selena native app — MASTER PLAN (البلان اللي هنمشي عليه)

Owner order 2026-11-13 ~21:15 EET: design everything so we have a plan to walk on.
Rule of the plan: **inventory first, design from the inventory, walkthrough, then build.**
Nothing is designed from memory. Nothing is built before the owner walks it.

## Phase 0 — الجرد الكامل (شغال دلوقتي)

**Owner:** route-inventory coordinator (dispatched 21:00 EET, expanded 21:15 EET).
**What:** every page, every branch, every route in Hermes Desktop — literally.
**Method:** agents go INTO Hermes Desktop live (presentation-study driver) + read the code.
On EVERY item — Bots, chats, sessions, files, settings, anything — right-click AND
long-press AND left-click, and record every menu/branch that appears.
**Confirmed gaps it must close:**
- Bots is NOT a route — it is a pane (`hermes-bots:pane`) + a plugin (Bots plugin's
  Screen portal). It is inventoried as its own full section with all its branches.
- The 22-route map (routes.ts: 20 + /groups + /kanban) is only the top level.
  Settings alone has dozens of sub-pages; every branch gets a row.
- There is NO old route inventory (~/workspace/inventory-work/ is plugins/MCP/
  skills/tools only). Built fresh; plugin pages cross-checked against it.
**Deliverable:** ROUTE-INVENTORY.md + independent review PASS.
**Gate:** no redesign v3 starts until the inventory seals.

## Phase 1 — Redesign v3 (بعد الجرد ما يتختم)

**From:** the sealed inventory, not from v1/v2 memory.
**What:** EVERY branch designed and visible — settings sub-pages, Bots, sections,
context menus, all of it. Each branch gets its disposition: real app screen /
sub-navigation inside its parent screen / chat surface / honest not-built.
**How:** proper UI/UX — eye-pleasing, easy for a person who understands nothing.
No emoji icons, no debug chips, no mock banners. Gold only on primary actions.
**Deliverable:** DESIGN-v3.md + tappable prototype of EVERY screen + CHANGES-AR.md
(what changed vs v2 and why) + independent review PASS.
**Gate:** shown to the owner. He walks it. No build before that.

## Phase 2 — Gate 0 (المشي على النموذج)

Owner walks the v3 prototype on his phone (OPPO A76) + supplies the two facts
only he knows: the 12 closed-test testers + who holds the Play Console account.
Decided already: min SDK 26 (decision sweep), stack Kotlin + Jetpack Compose,
Live Mode button at the top next to subscriptions, Calls honest not-built,
assistant-role onboarding via system Settings.
**Gate:** walkthrough done + testers + account holder named. Then build starts.

## Phase 3 — Android build (الأساسي)

P1 foundation (auth via web session + WS ticket, nav graph, Chat + live stream,
usage meter, Room/DataStore + outbox) → P2 the interfaces in waves (core 6, then
the rest, each a real screen + §36 two-user proof where it applies) → P3 native
capabilities (alarm, clock, notifications, background, widgets, assistant role).
**Hard constraints:** shared operator key never ships in the app; on-device-first
honestly (phone owns data/tools/cache; server still owns live model turns, Live
Mode, live Screen, auth, quota, §36); the app degrades gracefully if the server
dies; no build in the live tree; disk floor ≥ 5 GiB; quiet window for any deploy.

## Phase 4 — iPhone (الآيفون)

**Honest answer (researched 2026-11-13): there is NO Android-style install.**
iPhone cannot install an app from a WhatsApp link directly — no sideloading in
Egypt (alternative marketplaces exist only in the EU, Japan, Brazil).
The real options, in order:
1. **PWA — the WhatsApp path (no store, no problems):** share a link in the
   group → open in Safari → "Add to Home Screen" → it installs like an app.
   No App Store, no review, no $99. But it is a web app, not a full native
   app (limited native features; web push works on iOS 16.4+ for home-screen
   PWAs). This is the ONLY "link in WhatsApp, install, no store" path.
2. **TestFlight — the native beta path:** public link, up to 10,000 testers,
   needs Apple Developer Program ($99/year) + Beta App Review for external
   testers (internal 100 testers skip review); every build expires after 90
   days; testers need the TestFlight app.
3. **Unlisted App — the native launch path:** on the App Store but invisible
   to search — installable only by direct link. Still needs review + $99/yr,
   but nobody finds it by searching. Closest to "link only" for a real app.
4. **Ad Hoc — NOT a distribution channel:** 100 devices/year, every UDID
   registered in advance. Testing only.
5. **Enterprise — NOT for us:** $299/yr, 100+ employees, internal use only;
   distributing to the public breaks the terms and Apple revokes the cert.
**Plan:** PWA first (WhatsApp link, zero store friction) → TestFlight beta
when the native build is ready → App Store / unlisted for launch.
**Owed decision:** Apple Developer account ($99/yr, whose account) — owner-only
fact, in the decision sweep's remaining list.

## Phase 5 — Distribution + closed test

Android: APK in the WhatsApp group works (direct install); Google Play closed
test with the 12 testers (14 days for a personal account) before production.
iPhone: PWA link in the group; TestFlight link for the native beta.
**Backend bridge (Phase B, owner decision owed):** the app talks to Hermes
directly via HTTP/WS instead of the gateway; the inventory states the backend
method each route needs. The bridge is designed, not assumed.

## What is NOT in this plan

- No v1 defence: v1 was rejected and stays rejected.
- No build before Gate 0. No publish while any session is active.
- No iPhone native app before the Android app is walking — PWA covers iPhone
  until then.
- No design from memory: every screen traces to an inventory row.

## Status (2026-11-13 ~21:15 EET)

- Phase 0 running (inventory coordinator, expanded with live driving + Bots).
- v2 design sealed (final re-review PASS) — superseded by v3 once inventory seals.
- Decision sweep sealed (67 decisions, 27 left for owner).
- Disk Phase 2 running (sda1 4.6G, floor 5 GiB) — blocks all deploys until it clears.
