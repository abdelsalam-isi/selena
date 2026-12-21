# Selena Native Android App — STEP 2 BUILD RE-REVIEW (Fix Round F1–F7)

**Re-reviewer:** focused re-reviewer (cold, hands-on — every claim re-derived from source and host, nothing taken on trust)
**Date:** 2026-11-14 ~03:30–03:45 EET (host clock UTC 01:31–01:42)
**Reviewed:** `~/workspace/selena-native-app-20261113/build/` — `BUILD-REPORT.md` §11, full Gradle project source, host project + Build 4 APK at `/srv/selena-data/selena-android/project/`
**Method:** local source parsing (scripts, not eyeballing counts), host SSH read-only checks (`sha256sum`, `apksigner verify`, `aapt2 dump badging`, `strings` over all 12 dex files piped from the APK, `du -sb`, `df -B1`, `build4.log` grep). The APK was **not** downloaded (known EPERM blocker — not attempted). Nothing was edited, deleted, or built by the re-reviewer. No live file, DB, or process was touched.

## Verdict: PASS — Step 2 sealed, build complete

All 7 fix-round findings (F1–F7) verify closed in source **and** in the Build 4 APK dex, Build 4 verifies as a clean incremental success, the sealed counts are untouched, chat fidelity spot-checks pass, and the F5 size dispute is settled in the implementer's favour by byte-exact re-measurement. No remaining fix-round item exists.

**⚠ HARD FLAG — NOT a fix-round fail, but it blocks any further host build:** the sdb disk guard that held at Build 4 time (5.90 GiB free) **no longer holds**. During this re-review (between 01:31 and 01:35 UTC) another track moved the 1.94 GB backup off sda1 onto sdb under a root-disk redirect, and **sdb is now 4,391,444,480 B free (4.09 GiB) — ~977 MB BELOW the 5 GiB floor**. The selena-android footprint is unchanged (~3.14 GB); this build caused none of it. sda1 has recovered to ~7.03 GB free (above floor). **Do not run another build on the host until sdb is back above the floor.** See §9 for the full timeline and evidence.

## 1. F1 — PASS: five native screens routable, palette no longer misroutes

Re-derived by parsing `RouteInventory.kt` (not by reading the report's table):

- All five refs exist as unique app-only rows: `N-LOGIN` (login), `N-ASSISTANT` (assistant), `N-ALARMS` (alarms), `N-WIDGETS` (widgets), `N-NOTIFICATIONS` (notifications). Zero `"—"` refs remain anywhere in the inventory; all 175 refs are unique.
- Counts re-derived: **175 total destinations; inventory subset 166 with disp 21 / 142 / 1 / 2** (a/b/d/e) — exactly sealed. All-destinations disp is 27 / 145 / 1 / 2 (the extra a = Bots §10 + 5 N-*; the extra b = 3 live menus). The sealed 166 rows are untouched (ref/slug/disp).
- `Routes.routeForRef` (`NavGraph.kt:95`) maps all five refs **and** their slugs (`login`/`assistant`/`alarms`/`widgets`/`notifications`) to the real top-level routes. `else -> dest(ref)` remains only for genuine (b) rows.
- Settings has five rows with explicit `navigate()` calls (`NavGraph.kt` Settings handler: `N-LOGIN -> Routes.LOGIN`, `N-ASSISTANT -> ASSISTANT`, `N-ALARMS -> ALARMS`, `N-WIDGETS -> WIDGETS`, `N-NOTIFICATIONS -> NOTIFICATIONS`), under "الحساب" (login) and "أندرويد" (four) headers. The old single "أندرويد" row is gone.
- Dead `"ANDROID"` sentinel: zero hits for `ANDROID` anywhere in `app/src/main/java/`.
- `"—"` as a string literal: only 4 occurrences in all source — 1 fix comment (`RouteInventory.kt:202`) and 3 usage-meter display fallbacks (`Screens.kt:206,212`, `Components.kt:113`). **No routing use.**
- **In the host APK dex** (all 12 `classes*.dex` piped through `strings`): `N-LOGIN` ×3, `N-ASSISTANT` ×3, `N-ALARMS` ×3, `N-WIDGETS` ×3, `N-NOTIFICATIONS` ×3. The only `dest/` strings in the dex are `dest/` (the `Routes.dest` prefix) and `dest/{ref}` (the route template) — **zero `dest/—` strings**.

## 2. F2 — PASS: Groups superadmin flag live; cold-start session restore verified in source

- `NavGraph.kt` collects `repo.isSuperAdminFlow` (`collectAsState(initial = false)`) and passes it to `GroupsScreen(isSuperAdmin = …)`. No `isSuperAdmin = false` literal remains anywhere; `grep isSuperAdmin` finds only the flow, the `SettingsStore.KEY_IS_SUPER_ADMIN` DataStore flag, and `MeResponse.resolvedSuperAdmin()`.
- `HermesRepository.isSuperAdminFlow = store.isSuperAdmin` (DataStore, fed by `GET /api/auth/me` at login via `saveSession(..., superAdmin)`).
- Adjacent fix verified in source (`HermesRepository.kt:76`): `refreshSession()` restores the stored cookie into the in-memory jar first (`cookieJar.setCookieHeader(stored)`), re-verifies via `/api/auth/me`, re-saves cookie/user/label/flag. Fail-closed on 401 only: `onFailure` clears the stored session + jar cookie iff the error is `AuthException` (thrown only on HTTP 401 in `verifySession`); any other failure (offline, etc.) leaves the stored session untouched. `saveSession` handles a null cookie correctly (removes the key, `SIGNED_IN=false`).
- `MainActivity.onCreate` calls it best-effort on cold start (`lifecycleScope.launch { runCatching { repo.refreshSession() }; runCatching { repo.refreshUsage() } }`), before the usage refresh.
- **In the host APK dex:** `refreshSession` present (incl. `HermesRepository$refreshSession$1`), `isSuperAdminFlow` ×2.
- Runtime behaviour (a real superadmin seeing G-01..G-05) still needs a signed-in superadmin session on a device — the report discloses this; it is a Gate 0 device proof, not a fix-round gap.

## 3. F3 — PASS: vault family on Settings; 74/74 represented; "11 views" corrected

- `SettingsViewModel.sections` gains `"الخزنة" to listOf("S-19", "S-62", "S-63")`. Section lists contain **56 refs, exactly S-19..S-74 contiguous, unique**.
- Representation check: S-01..S-09 section names (النموذج، المحادثة، المظهر، مساحة العمل، الأمان، المتصفح، الذاكرة، الصوت، متقدم) and S-10..S-19 view names (حول، الفوترة، البوابة، اختصارات لوحة المفاتيح، المفاتيح، الإشعارات، الإضافات، المزودون، الجلسات، الخزنة) all appear as section-title keys — verified against the inventory names. So **74/74 branches are represented** (19 as titles + 56 as tappable rows, with S-19 and S-20 each appearing twice — once as a title, once as a row).
- Settings header now reads "9 أقسام + 10 عروض + 55 صفحة فرعية = 74 فرعًا (منها الخزنة: S-19/S-62/S-63)". No "11 views" / "11 عروض" remains in source or report except the §11 text quoting the old wrong figure as history.
- Minor imprecision (not a fail): the report says the 9 sections + 10 views appear as "the 20 section titles" — strictly it is **19** titles mapping to S-01..S-19; the 20th section key is "الوصول عبر الويب" (S-20's name, which is also a row). The arithmetic 9 + 10 + 55 = 74 holds; the substance (74/74) is unaffected.

## 4. F4 — PASS: auth citation corrected, path verified on host

- Citation `src/app/selena/api/auth/me/route.ts` now appears in the report (§4 Auth bullet + BG-AUTH-01 row), `HermesApi.kt:23` (with client `src/lib/selena/auth.ts`), and `BridgeGaps.kt:86`.
- Host check: `/opt/selena-web/src/app/selena/api/auth/me/route.ts` exists (2,382 B, Oct 31); `/opt/selena-web/src/app/api/auth/` does **not** exist. Correct.

## 5. F5 — PASS (judged): SDK is 688 MB; the reviewer's 746 MB is not reproducible

My own `du -sb` on the host, just now:

| Component | Measured | Report §11 |
|---|---|---|
| SDK total | **688,160,840 B** | 688,160,840 B — exact |
| build-tools | 310,649,874 B (34.0.0: 157,386,353 + 35.0.0: 153,263,521) | exact, both versions |
| platforms | 201,708,045 B (android-34: 99,099,725 + android-35: 102,608,320) | exact |
| cmdline-tools | 153,586,082 B | exact |
| platform-tools | 22,216,495 B | exact |

(The four components sum to 688,160,496 B; the remaining 344 B is the `sdk/` directory entries themselves — consistent.)

- **Judgment: the implementer's 688 MB is right.** Every component reproduces to the byte. The reviewer's 746 MB cannot be reproduced, and the reviewer's own components (298 + 280 + 148 + 22 = 748, not 746) are internally inconsistent — notably platforms, measured here at 201.7 MB vs 280 MB stated. The report's figure is now correct.
- Total footprint re-measured: JDK 332,660,316 + SDK 688,160,840 + Gradle dist 151,472,599 + gradle-home 1,685,092,439 + project 283,247,859 = **3,140,634,053 B (~3.1 GB)** — matches the report's "~3.1 GB" (its 3,138,590,071 B total differs by ~2 MB of gradle-home drift). No floor impact from the correction itself.

## 6. F6 — PASS: gradlew.bat present and byte-identical; all 40 files byte-identical

- `gradlew.bat` in workspace: **2,966 bytes, SHA-256 `57931b17dd228e5c24dac90e815d0bf82477e831a4618dfab4136f5446b42a9f`** — exact match to the claimed hash and to the host copy.
- Host-vs-workspace SHA-256 comparison (excluding `app/build/`, mascot assets, `local.properties`, `.gradle/`): **all 40 canonical non-asset project files byte-identical** — every `.kt`, `.kts`, `.xml`, `.pro`, `.properties`, `gradlew`, `gradlew.bat`, `gradle/wrapper/*`, `.gitignore`. The 8 fixed files and the 28 untouched files all match (the count of 40 includes res files; the workspace additionally holds only `BUILD-REPORT.md`/`BUILD-REVIEW.md`).
- Remaining standalone-rebuild gaps recorded with host paths, as required: (1) 21 mascot assets — source `/opt/selena-web/public/mascot/` → host project `app/src/main/assets/mascot/` (21 files on host; workspace dir empty — confirmed); (2) `local.properties` — host `/srv/selena-data/selena-android/project/local.properties`, contents `sdk.dir=/srv/selena-data/selena-android/sdk` (verified by `cat`).
- Trivia, not a gap: the host project also holds a stray `./wrapper/` directory (jar + properties, byte-identical duplicates of `gradle/wrapper/`) left over from the Build 2 recovery; it is absent from the workspace and harmless.
- Known blocker, unchanged: workspace `build/app-debug.apk` is still **0 bytes** (confirmed by `stat`). The Build 4 APK is verified on the host only; the parent pull is still owed before any sideload from this workspace. This was already disclosed in §11 and is not a new finding.

## 7. F7 — PASS: child rows navigate; the static list is complete and the reasons are real

- `DestinationScreen` takes `onOpenRef` (wired from `NavGraph.openRef`) and child rows call `onOpenRef(kid.ref)` (`Screens.kt:565`). The dead `onClick = {}` on child rows is gone (the only remaining `onClick = {}` in source is the SI-01 row listed below, plus a code comment).
- Exhaustive no-op audit (`grep` for `onClick = {}`, `onAction = {}`, `onNotify = {}` across all source): exactly **10 no-op sites**, and every one is in the report §11 list:
  1. `SessionImportScreen` "تقدّم الاستيراد" (SI-01) + `EmptyState` "اختيار جلسة" — no session picker/import flow exists yet. ✓
  2. `ProjectsScreen` "مشروع جديد" — no create dialog. ✓
  3. `WebhooksScreen` "ويبهوك جديد" — no create dialog. ✓
  4. `CronScreen` "مهمة جديدة" — no create dialog. ✓
  5. `AlarmsScreen` "منبّه جديد" — no create dialog. ✓
  6. `AssistantScreen` "تعيين كمساعد افتراضي" — system assistant-role setup flow (P3). ✓
  7. `WidgetsScreen` "إضافة البلاطة" — system tile-add flow (P3). ✓
  8. `CallsScreen` "أعلمني عند توفرها" (`onNotify = {}` in NavGraph) — no notify-me endpoint. ✓
  9. `DestinationScreen` disp-`d` branch "أعلمني عند توفرها" — same reason. ✓
- The generic screen body text is still the sealed inventory description (chat-display + offline text) with no per-sub-page live fetch — disclosed in §11 and §7.11; no data is faked. Wiring per-row fetches is a Phase B item, as recorded.

## 8. BUILD 4 — PASS: incremental success, exact log signature

`/srv/selena-data/selena-android/build4.log` (2,275 B, mtime Nov 14 01:10 UTC):

- `BUILD SUCCESSFUL in 1m 55s` ✓
- `38 actionable tasks: 5 executed, 33 up-to-date` ✓ (incremental — no `clean` anywhere in the log)
- `^e:` error lines: **0** ✓
- `^w:` warning lines: **exactly 1** — `Icons.Filled.Chat` → `Icons.AutoMirrored.Filled.Chat` (`MainActivity.kt:88`) ✓. The Build 3 `TileService.startActivityAndCollapse` warning does not appear.
- Host APK verified independently by the re-reviewer (not taken from the coordinator): `/srv/selena-data/selena-android/project/app/build/outputs/apk/debug/app-debug.apk`, **47,042,547 bytes**, SHA-256 **`55cd381c0a9334c3ff72ca9c8755af9a72011a4e6c6a0b0234bc5be433077571`** (exact match), `apksigner verify` **PASS** (build-tools 35.0.0, v2 scheme, 1 signer), `aapt2 dump badging`: `com.selena.app.debug`, versionCode 1, versionName `1.0.0-debug`, compileSdk 35, minSdk 26, targetSdk 35, label `Selena — سيلينا`. `unzip -l`: 12 dex files, **21 files under `assets/mascot/`** (13 mp4 + 7 posters + `poster.webp`).
- Disk delta of Build 4 itself: sdb 6,335,311,872 B → 6,333,440,000 B (−1.9 MB) per the report; my first `df` during this re-review showed 6,332,829,696 B free — consistent drift, guard held at build time.

## 9. SCOPE GUARD — PASS; DISK — FLAG (see verdict)

- Sealed counts unchanged: 175 / 166, disp 21 / 142 / 1 / 2 (re-derived §1). No screen cut: `NavGraph.kt` has 29 `composable()` calls covering all 28 routes (22 screens + login + 4 native + dest template). No button moved: bottom nav unchanged (Chat · Live · Files · Command Center · More/palette).
- Chat fidelity spot-check (source, `ChatScreen.kt`): 64dp mascot bar as first child of the chat column with "سيلينا جاهزة"; tap → 192dp centred overlay with **no background/scrim** (plain clickable `Box`), closes on tap / «إغلاق» / `BackHandler(enabled = mascotBig)`; composer order attach (44dp) → text field → model pill → effort pill → mic (44dp) → send (44dp); file chips render **inside** the composer `Column`; 44dp/32dp exceptions recorded in the header comment. Intact.

### Disk timeline (all times host UTC; EET = UTC+2)

| Time (UTC) | sda1 free | sdb free | Event |
|---|---|---|---|
| Review (~01:00) | 7,780,823,040 B | 6,335,475,712 B | Review-time baseline; both above floor |
| 01:10 | — | ~6,333,440,000 B | Build 4 lands (−1.9 MB); guard held |
| 01:16:53 | 5,076,283,392 B | — | Other track's backup `/root/backups-step3a-f4-f1-20261114/hermes-agent-pre-20261114.tar.zst` written (1,941,283,059 B); sda1 below floor by ~292 MB — the report's §11 account, verified: the file existed at that path/size/mtime when this re-review first listed it (01:31 UTC), and the drop arithmetic checks (2,698,989,568 B drop ≈ 1,941,283,059 B backup + ~758 MB other activity) |
| 01:30:01 | — | — | Root-disk redirect activated: `/srv/selena-data/.root-disk-redirect` — "/ used=70G (threshold 70G); new candidates/builds MUST go to /srv/selena-data" |
| ~01:31–01:35 | 5,077,417,984 B | 6,332,829,696 B | Re-review's first `df`: sda1 still below floor, sdb still above |
| ~01:35–01:42 | **7,031,246,848 B** | **4,391,444,480 B** | The same backup file moved to `/srv/selena-data/backups/hermes-agent-pre-20261114.tar.zst` (same 1,941,283,059 B, mtime Nov 14 01:16, + `.sha256` sidecar 01:18); `/root/backups-step3a-f4-f1-20261114/` now holds only `config.yaml.pre-20261114` (58,269 B). sda1 recovers above floor; **sdb falls to 4.09 GiB — ~977 MB below the 5 GiB floor (5,368,709,120 B)** |

- **Attribution:** no build write landed on sda1. All build paths (`sdk/`, `project/`, `gradle-home/`, `jdk/`, `gradle-8.11.1/`) are on `/dev/sdb` (proven by `df` per-path); the only other build-adjacent writes were `/tmp` (tmpfs, not a disk) extractions, removed. `/root` files modified in the fix window (00:30–01:30 UTC) are tiny (largest 67,703 B) and belong to other tracks; the only build-related sda1 artifact is the 2,618 B `/root/.android/debug.keystore` (Build 3, 00:30 UTC — negligible). The sdb breach is caused by the other track's backup move + pre-existing sdb load (`backups/` 13.97 GB, two swapfiles ~25.8 GB, several multi-GB candidate dirs), not by this build: `selena-android/` totals 3,140,789,767 B, unchanged from the §11 figure.
- **Consequence:** the report's §11 "sda1 below floor" statement was true at fix time but is now stale — sda1 is above floor and sdb is below it. `disk-overflow-status.json` (01:40 UTC) claims `mode: ok` with sdb "freeGB: 5", but the live `df` shows 4.09 GiB — the status file rounds/stales; `df` is authoritative. **No further host build until sdb is back above 5,368,709,120 B free.** Nothing was deleted by the re-reviewer; the moved backup must not be removed without the owner's order (as §11 already states).
- Note: `/tmp` (tmpfs) sits at 85% used (3.4 GB), including the pre-existing `/tmp/r1wrap_live` 2.4 GB flagged do-not-delete in memory — not a disk-floor item (tmpfs is RAM, not sda1/sdb) and not this build's.

## 10. Minor notes (not fails, for the record)

1. **Timezone labels in §11 are off by 2h.** The host clock is UTC (`date` = UTC, `stat` offset +0000). The fix-round window, the backup mtime "01:16–01:18 EET", and the build times labelled EET in §11 are host-UTC times (01:16 UTC = 03:16 EET). The digits and the file evidence match; only the zone label is wrong. Future host-clock times should be labelled UTC or converted.
2. **F3 phrasing** (§3 above): "20 section titles" is strictly 19 titles for S-01..S-19 plus S-20's name as the 20th key. Substance unaffected.
3. **Host stray `./wrapper/`** (§6): byte-identical duplicates of `gradle/wrapper/`, Build 2 recovery leftover. Harmless.
4. **Unproven on device, as before:** runtime behaviour (superadmin G-rows, chat send, mascot video playback, 64→192dp interaction) is verified in source + dex only. Gate 0 device walkthrough on the OPPO A76 remains the next proof step; nothing here claims otherwise.
5. **Workspace APK still 0 bytes** (§6): parent pull of the host Build 4 APK (SHA-256 `55cd381c…77571`) still owed before sideloading from the workspace.

## 11. What the re-reviewer did not do

- Did not download, copy, edit, or rebuild the APK or any project source; did not touch live files, F2 closure, front-agent trees, or L7 staging.
- Did not delete anything (including the moved backup and `/tmp/r1wrap_live`).
- Did not re-run a clean rebuild (sdb cannot currently afford one — see §9).
