# Selena Native Android App — STEP 2 BUILD REVIEW (Independent)

**Reviewer:** independent reviewer (cold, hands-on — every claim re-derived, nothing taken on trust)
**Date:** 2026-11-14 ~03:00 EET
**Reviewed:** `~/workspace/selena-native-app-20261113/build/` — `app-debug.apk`, `BUILD-REPORT.md`, full Gradle project source
**Sealed inputs checked against:** `redesign-v3/polish/` (Step 1), `redesign-v3/DESIGN-v3.md`, `route-inventory/ROUTE-INVENTORY.md`, `redesign-v3/dests-data.js`

## Verdict: CONDITIONAL PASS

The APK is genuine Build 3 output, its identity/contents/coverage/chat-fidelity/bridge-gap claims verify almost entirely — but there is one real functional defect (F1: four screens unreachable, palette misroutes five entries) plus two wiring gaps (F2, F3) that must be fixed and re-verified before the Gate 0 device walkthrough. Nothing was faked and no route was dropped; the conditions below are exact and checkable in source.

**Conditions for full PASS (all checkable without a device):**
1. **F1 fixed:** `routeForRef` routes the five native screens by slug (or they get unique refs), and each of Login / Alarms / Widgets / Notifications has a reachable UI path. Re-check: `grep -rn "Routes.LOGIN\|Routes.ALARMS\|Routes.WIDGETS\|Routes.NOTIFICATIONS" app/src/main/java` must show a `navigate(...)` call for each, and palette tap on "المنبّهات" must not resolve to `dest/—`.
2. **F2 fixed:** `GroupsScreen` receives `isSuperAdmin` from the session state instead of the hardcoded `false` in `NavGraph.kt`.
3. **F3 fixed or report corrected:** S-19 + S-62/S-63 appear on the Settings screen, or the report's "all 74 branches listed" is corrected to the true count.
4. **Report corrections:** auth-route path citation (F4) and SDK size (F5) fixed; `gradlew.bat` included in the delivered project (F6).
5. Rebuild (incremental on the host is acceptable) and re-verify conditions 1–3 in the new source; no clean rebuild is required for this sign-off.

---

## 1. APK identity — VERIFIED

| Claim | Re-derived result |
|---|---|
| Exists at `build/app-debug.apk` | Yes |
| Size 46,930,439 bytes | **Exact match** (`stat`) |
| SHA-256 `c8f6e279…1238a` | **Exact match** (local `sha256sum`) |
| `apksigner verify` PASS, 1 debug signer | **PASS** — run by reviewer on host SDK build-tools 35.0.0: `Verified using v2 scheme: true`, `Number of signers: 1`, `CN=Android Debug`, RSA 2048, exit 0 |
| `aapt2 dump badging` | **Exact match**: `package: name='com.selena.app.debug' versionCode='1' versionName='1.0.0-debug'`, `compileSdkVersion='35'`, `minSdkVersion:'26'`, `targetSdkVersion:'35'`, label `Selena — سيلينا` |
| Build 3 output, not stale/partial | **Confirmed**: host build output `/srv/selena-data/selena-android/project/app/build/outputs/apk/debug/app-debug.apk` (mtime 2026-11-14 00:44) has the **identical SHA-256**; `output-metadata.json` agrees (applicationId `com.selena.app.debug`, versionCode 1, versionName `1.0.0-debug`, minSdkForDexing 26). Delivered copy mtime 00:47 is the copy, not a rebuild. |

## 2. Contents — VERIFIED

- `unzip -l`: **21 files under `assets/mascot/`** — 13 mp4 + 7 `-poster.jpg` + `poster.webp`. Count confirmed by `grep -c mascot` = 21.
- **Every one of the 21 files is SHA-256-identical to `/opt/selena-web/public/mascot/` on the host** (reviewer compared all 21 hashes; all match).
- **`eating-cake.mp4` is NOT in the APK and NOT on the host** — `ls | grep -i cake` on the host returns nothing; the implementer's correction is confirmed, not just claimed. The host mascot dir holds exactly those 21 files plus an unbundled `voice/` subdir.
- Dex: 12 `classes.dex` files (44.25 MB main dex), 4 ABI lib dirs, manifest present. No other surprises in the listing.

## 3. Coverage in source — VERIFIED, with findings F1/F2/F3

Re-derived by parsing `RouteInventory.kt` and sealed `redesign-v3/dests-data.js` with a script (not by reading the report's table):

- **175 `Destination(...)` entries** in `ALL_DESTINATIONS`.
- **`INVENTORY_166` = 166 rows, disposition 21 / 142 / 1 / 2 — exact match to sealed.** Zero field mismatches on (ref, Arabic name, slug, disp) for all 166 rows vs `dests-data.js`.
- **App-only 9 match the sealed file exactly:** Bots (`§10`), 5 native screens (ref `—`), 3 live-driving menus (`LIVE §2.3/§2.4/§2.6`).
- **No WebView shell:** the only `WebView` hit in source is the comment "No WebView shell" in `NavGraph.kt`.
- **22 real screens as NavHost `composable` destinations** (21 disposition-(a) + Bots), each with a ViewModel: `ChatViewModel`, `UsageViewModel`, `BotsViewModel`, `SessionsViewModel`, `AlarmsViewModel`, `LoginViewModel`, `DestinationViewModel`, `SettingsViewModel` (+ `BaseViewModel`). `dest/{ref}` route exists with `DestinationViewModel`.
- **Palette indexes all 175** (`PaletteSheet` uses `ALL_DESTINATIONS`; `searchDestinations` matches Arabic name + aliases + ref; the "كانبان / ستارماب / بوت جديد" examples resolve).
- **Calls honestly not-built:** `CallsScreen` reserved state + "أعلمني عند توفرها" action; disposition `d` renders "لم تُبنَ بعد" in `DestinationScreen`.
- **C-09 / S-71 flagged, not dropped:** both present with disp `e` and render the "بانتظار قرار المالك" gated card with no invented content.
- **Ref IDs dropped from list secondary lines:** `NavRow` subtitles are group + aliases (palette) or the chat-display description (child lists) — no `R-…` refs. Confirmed in `Components.kt` / `PaletteSheet.kt`.
- **"Temporary error, try again"** appears nowhere in code except the `BridgeGaps.kt` comment stating it must never be used. Confirmed.

### F1 — MAJOR: palette misroutes the five native screens; four screens unreachable

The sealed inventory gives all five native screens the same ref `"—"` (login, assistant, alarms, widgets, notifications). `Routes.routeForRef` has no case for `"—"`, so it falls through to `else -> dest("—")` = `dest/—`, and `destinationByRef("—")` returns `firstOrNull` — the **login** entry. The palette calls `routeForRef(ref)` directly (`MainActivity.kt:146-148`). Consequence, verified by grep:

- Tapping **تسجيل الدخول / المساعد الافتراضي / المنبّهات / الودجت والبلاطة / الإشعارات** in the palette all open the same `dest/—` generic card for login.
- `grep -rn "Routes.LOGIN|Routes.ALARMS|Routes.WIDGETS|Routes.NOTIFICATIONS"` finds **zero `navigate(...)` calls** — only the `composable(...)` declarations in `NavGraph.kt`. `LoginScreen`, `AlarmsScreen`, `WidgetsScreen`, `NotificationsScreen` are **unreachable from any UI path**.
- Only `AssistantScreen` is reachable (Settings screen → "أندرويد" row → `Routes.ASSISTANT`); `AssistantScreen` itself links nowhere else.
- This contradicts the report §2 ("Built" for login + 4 native screens) and §10 check item 2 ("all 22 screens … are reachable"). The screens exist as code; the wiring to reach 4 of them does not. Fix: route by slug or give the five unique refs, and add reachable paths.

### F2 — MODERATE: Groups superadmin rows can never render

`NavGraph.kt` hardcodes `GroupsScreen(isSuperAdmin = false, ...)`. The `G-01..G-05` rows exist only in the `else` branch of `GroupsScreen`. The report §2 claims "real G-01..G-05 rows for superadmin" — as built, a superadmin sees the same "المجموعات مش متاحة لحسابك" card as everyone else. Fix: read `superAdmin` from the session state.

### F3 — MINOR: Settings screen does not list all 74 branches

`SettingsViewModel.sections` lists **53** S-refs as tappable rows. S-01..S-09 (9 section headers) and 9 of the 10 views S-10..S-19 appear as section headers — but **S-19 (الخزنة view), S-62, S-63 (vault sub-pages) appear nowhere on the Settings screen**; they are reachable only via the palette as generic `dest/` cards. So 71/74 branches are represented on-screen, not "all 74" as §2 claims. Also the report's breakdown "9 sections + 11 views" does not add up: the sealed data has 9 sections (S-01..S-09) + **10** views (S-10..S-19).

### F7 — MINOR (noted): generic (b) rows are static cards

`DestinationScreen` renders (b) rows as static inventory text (chat-display + offline description) with no data fetch, and its child rows have `onClick = {}` (dead rows). This is weaker than the §2 per-row "data source" column implies, but no data is faked and the report discloses loading/empty states elsewhere. Treat as a limitation to record, not a fail.

## 4. Chat fidelity in source — VERIFIED

Checked against `ChatScreen.kt` / `Components.kt` (and the live mood map, §5):

- **Sticky 64dp mascot bar + "سيلينا جاهزة"**: `MascotVideo(sizeDp = 64)` as the first child of the chat column, above the message `LazyColumn` (layout-sticky, not scrollable away). Confirmed.
- **Tap → 192dp, no dim:** enlarged overlay is a full-size clickable `Box` with **no background/scrim**; `MascotVideo(sizeDp = 192)` centred; closes on tap, "إغلاق" button, and `BackHandler`. Confirmed.
- **Mood videos from the `mascot-status.tsx:91–103` map:** `RobotMood` maps thinking→`thinking.mp4`, working→`working.mp4`, waiting→`listening.mp4`, speaking→`working.mp4`, happy→`happy.mp4`, error→`sad.mp4`, idle→`idle.mp4`, angry, drinking-coffee, tongue-out, laughing, proud, worried — **exact match** to the live file (reviewer read lines 85–110 on the host). `waving.mp4` is an extra for greeting, disclosed in the report. `MascotVideo` (ExoPlayer, loop) is used beside assistant messages, in the streaming row, and in Live Mode (`WAITING`, 192dp).
- **Composer order:** attach (44dp) → text field → model pill → effort pill → mic (44dp) → send (44dp), in that code order; **file chips render inside the compose `Column`** above the row. Confirmed.
- **Named exceptions recorded and nothing else moved:** 44dp composer buttons and 32dp chip dismiss are both recorded in the `ChatScreen.kt` header comment and in code comments at the exact lines. No other deviation found; nav rows are 56dp, palette rows use the same `NavRow`.

## 5. Bridge gaps are real — VERIFIED (with one citation correction, F4)

Re-checked read-only against the live tree on 2026-11-14, plus live unauthenticated probes of `https://selena.example.com`:

| Gap | Reviewer result |
|---|---|
| **BG-AUTH-01 — no `/api/auth/login`** | **Confirmed.** No `login` dir and no `api/auth/login` reference anywhere under `/opt/selena-web/src`. The login screen's `POST /api/auth/login` (`HermesApi.kt:95`) is therefore correctly flagged unverified. |
| `GET /api/auth/me` exists | **Confirmed live:** `GET https://selena.example.com/api/auth/me` → **401** (endpoint exists, auth-gated — not 404). Route file is `src/app/selena/api/auth/me/route.ts`, which proxies to Hermes `:8000 /api/auth/me` (`auth.ts:131-132`). See F4. |
| `POST /api/webapp/socket-ticket` exists | **Confirmed live:** GET → **405** (route exists, POST-only); `route.ts` present and documents the translation to dashboard `POST /api/auth/ws-ticket`. |
| WS `/api/ws` exists | **Confirmed** in `src/lib/selena/hermes-rpc.ts:94` (`${base}/api/ws?ticket=…`). App dials `wss://…/api/ws?ticket=` (`HermesClient.kt:99`). |
| `GET /api/account/usage-overview` exists | **Confirmed live:** → **401** (exists, auth-gated). Client call in `src/webapp/api/usage.ts:40`. |
| `GET /api/files/media` exists | **Confirmed** as a client call in `src/webapp/app/media/index.tsx:159`. |
| Kanban router claim (`.py` router not found) | **Confirmed.** `find /opt/selena-web -name plugin_api.py` returns nothing; the TS client exists (`src/webapp/plugins/kanban/api.ts`). Kanban hidden state is honest. |
| Groups gating | **Confirmed.** `guard_rpc` denial documented in `src/lib/selena/platform-pages.ts:83-88` (`groups.list` as user → HTTP 400, 2026-10-31); `groups.list` is `REAL_PROD` in `rpc-inventory.ts:75`. |
| S-52/53/54 | **Confirmed.** `nativeHostOnly` in `src/webapp/app/settings/other-subpages.ts:7,14-16` gates connection/devices/managed-updates. |
| Per-tab wire paths (CAP-*/Agents/Projects/Starmap) | **Confirmed as honestly stated:** the report admits exact REST paths behind several hermes-client calls were not enumerated (inventory L1/L2); the app calls gateway WS RPCs and shows loading/empty per tab. No invented rows found. |
| Screen session→profile binding (C-02) | **Confirmed as stated in code:** `ScreenScreen` shows the honest idle-desktop card, no auto-open; matches the display-stream SPEC §5 L2 limit as cited. Not re-proven live (no device). |

### F4 — MINOR: wrong filesystem citation for `/api/auth/me`

The report (and `HermesApi.kt:23,29`) cites `src/app/api/auth/` — that directory **does not exist** on the host. The real route is `src/app/selena/api/auth/me/route.ts`. The endpoint itself is live-verified (401), so the substance stands; only the citation is wrong and should be corrected (it also means the BG-AUTH-01 "searched under `src/app/api/auth/`" phrasing is imprecise — the full-tree search the reviewer ran confirms the substance anyway).

## 6. Environment numbers — VERIFIED, with two corrections (F5)

| Claim | Re-derived result |
|---|---|
| JDK Temurin 17.0.21+9 | **Confirmed** (`openjdk 17.0.21 2026-10-20`, `Temurin-17.0.21+9`) |
| SDK platform-tools 37.0.1 | **Confirmed** (`adb version 1.0.41, 37.0.1-15733141`) |
| Platforms android-34 / android-35 | **Confirmed** (both present) |
| Build-tools 35.0.0 | **Confirmed** (plus 34.0.0 — see F5) |
| Gradle 8.11.1 | **Confirmed** (`gradle --version`: Gradle 8.11.1, Kotlin 2.0.20 bundled); wrapper props point at `gradle-8.11.1-bin.zip` |
| Disk sdb 5.90 GiB free after build | **Confirmed**: 6,335,475,712 B free at review (report: 6,335,500,288 B; drift −24 KB). Floor 5,368,709,120 B — **holds by ~0.9 GiB** |
| Disk sda1 untouched at 7.25 GiB | **Confirmed**: 7,780,823,040 B free (report: 7,781,990,400 B; drift −1.1 MB). **Above floor, untouched** |
| No live file/DB/process touched | **No evidence of builder writes.** `find /opt/selena-web -newermt 2026-11-14 00:00 ! -newermt 2026-11-14 01:00` returns only `db/custom.db-shm` and `db/custom.db-wal` — live SQLite WAL activity, consistent with normal server traffic, not builder writes. All builder reads were read-only; mascot assets were copied, not moved. |
| Build 1: 22 Kotlin errors | **Confirmed exactly**: `build1.log` — `:app:compileDebugKotlin FAILED`, `BUILD FAILED in 4m 41s`, exactly **22** `e:` error lines |
| Build 2 never ran, 0-byte log | **Confirmed**: `build2.log` is 0 bytes |
| Build 3: SUCCESSFUL 3m 31s, 38 tasks, 2 deprecation warnings | **Confirmed exactly**: `build3.log` tail — `BUILD SUCCESSFUL in 3m 31s`, `38 actionable tasks: 26 executed, 12 from cache`; exactly **2** `w:` deprecation lines (`Icons.Filled.Chat` → AutoMirrored; `TileService.startActivityAndCollapse`) |
| `rsync --delete` damage | **Confined to the project dir and fully recovered.** Host project now contains `gradle/wrapper/` (jar + properties), `gradlew`, `gradlew.bat`, `local.properties` (`sdk.dir=/srv/selena-data/selena-android/sdk`). Install logs and all three build logs intact. Nothing else wiped: toolchain dirs, `gradle-home`, and `project/app/build/` (249 MB) all present. |
| Leftover processes | Gradle daemon (PID 2665607, started 00:26) and Kotlin compile daemon (PID 2667387, started 00:27) are **still running idle** on the host. Harmless (Kotlin daemon auto-shutdown 7200 s; Gradle daemon idle), but they are Build 3 leftovers that were never stopped — noted, not a fail. |
| Rebuildable? | **Not attempted as a clean rebuild by the reviewer** — sdb is 0.9 GiB above the 5 GiB floor and a clean rebuild (~250 MB) would fit once, but the delivered workspace copy cannot rebuild standalone anyway (see F6: mascot assets + `gradlew.bat` + `local.properties` missing). Reproducibility is therefore verified from project files + Build 3 logs + host-vs-workspace byte comparison (below), not from a fresh build. An incremental host build is the recommended re-verification step for conditions 1–3. |

### F5 — MINOR: SDK size understated

Measured SDK size is **746 MB**, not the reported 596 MB (build-tools 298 MB incl. **34.0.0** — auto-installed by AGP, visible in `build1.log` — plus platforms 280 MB, cmdline-tools 148 MB, platform-tools 22 MB). The report omits build-tools 34.0.0 entirely. Total footprint is ~3.2 GB (319 + 746 + 146 + 1700 + 275 MB), not "~3.0 GB". No floor impact.

### F6 — MINOR: delivered workspace copy is not standalone-rebuildable

Reviewer compared SHA-256 of all project files host vs workspace: **all 36 non-asset files are byte-identical**. The only differences are the 21 mascot asset files (present on host, empty dir in workspace — disclosed in report §9) plus, **undisclosed**: `gradlew.bat` (present on host, absent in workspace) and `local.properties` (absent in workspace; gitignored, so expected — but a fresh checkout needs it regenerated with `sdk.dir`). A rebuild from the delivered copy alone requires re-copying the 21 assets from the host and regenerating `local.properties`. The `.gitignore` also ignores `app-debug.apk` / `*.apk`, so the APK itself is delivered only as the loose file — fine as delivered, but worth noting for any git-based handoff.

## 7. Limitations — VERIFIED COMPLETE, plus two additions

Each of the report §7's 10 limitations was checked in code:

1. **Not installed on any device** — confirmed: no device/emulator on the build host; install is the next proof step. **Not claimed otherwise anywhere.**
2. **Single-module, not §13 multi-module** — confirmed: `settings.gradle.kts` has only `include(":app")`.
3. **Session cookie in plain-text DataStore (debug)** — confirmed: `SettingsStore.kt:19` security note + `KEY_SESSION_COOKIE` in plain `stringPreferencesKey`. Release must move it to EncryptedSharedPreferences.
4. **Platform-default fonts, woff2→TTF owed** — confirmed: `Tokens.kt` uses `FontFamily.Default` throughout with `// TODO(fonts)` at line 78 and the explanatory header comment.
5. **WorkManager outbox drain not wired** — confirmed: `work-runtime-ktx:2.9.0` is a dependency, but **no `Worker` subclass / `doWork` exists** in source; only comments describe the drain.
6. **FCM not wired** — confirmed: no `FirebaseMessagingService`, no `google-services.json`, no Firebase references anywhere.
7. **Bots menus still English in the Arabic UI** — confirmed: e.g. `Screens.kt` Bots rows use "Routines — داخل المهام المجدولة" (English mixed in); bot names/titles come from the server.
8. **VoiceInteractionService not registered** — confirmed: absent from the manifest; the Assistant screen explains the role + power-button limit with a no-op action.
9. **Two deprecation warnings** — confirmed in `build3.log` (see §6).
10. **APK size 44.8 MiB** — confirmed (46,930,439 bytes).

**Additional limitations found by the reviewer (to add to the report):**
- **F1/F2/F3 above** — four native screens unreachable from the UI; Groups superadmin rows unwired; vault family missing from the Settings screen. These are functional gaps, not just polish items.
- **Generic (b) destination screens show static inventory text only** (F7) — no live data fetch per sub-page; child rows are non-tappable.
- **Gradle + Kotlin daemons left running idle on the host** after Build 3 (see §6).

## 8. Gate 0 — VERIFIED

Report §5 lists all owed decisions correctly: (1) 12 testers not recruited; (2) Play Console holder not named ($25 + account + privacy policy owed); (3) C-09 owner decision; (4) S-71 owner decision; (5) healthy-gateway re-drive (§12, L8-a…L8-f) still owed; (6) on-device checks — Gemini Nano on OPPO A76 (unknown), exact Android/ColorOS version + battery/startup toggles (unknown), native-login session-cookie flow (BG-AUTH-01); plus (7) the Hermes update-diff note (v3 sealed against pre-update tree v0.22.7+1, commit 9c30574e). All match the task's Gate 0 list. None of them block this debug APK, and none was claimed done.

## Method note

- No live file, DB, or process was modified by the reviewer. Host access was read-only SSH except: one `scp` of the APK to `/tmp/review-apk.apk` for `apksigner`/`aapt2` (removed afterwards, confirmed cleaned) and writing `/tmp/host-sums.txt` (removed). No clean rebuild was run (see §6).
- The APK was not installed or run — there is no device or emulator on the build host or in this VM — so runtime behaviour (Compose motion, ExoPlayer playback, the 64dp→192dp interaction, WS send flow) is verified **in source only**, as the report itself states. The Gate 0 device walkthrough on the OPPO A76 remains the next proof step.
