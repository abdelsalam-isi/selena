# خريطة API — واجهة Hermes Desktop Web (من الصفر)
**المصدر:** فحص مباشر للبوابة الحية + كود البوابة المنصّب على المضيف (`/usr/local/lib/hermes-agent`, v0.22.7) — 2026-11-05.
**القاعدة:** لا endpoint مخترع. ما لم يُوجد في الكود أو في الفحص الحي يُسجَّل فجوة.

## 0) كيف تتكلم الواجهة مع الباك إند — النقل والمصادقة

| القناة | الاستخدام | المصادقة | ملاحظة |
|---|---|---|---|
| **REST على `:8642`** | قوائم/إنشاء/حذف الجلسات، الـ runs، المهام، الموديلات، المهارات/الأدوات (قراءة) | `API_SERVER_KEY` (ترويسة مفتاح البوابة) | **المتصفح لا يحمل هذا المفتاح أبدًا** — يحمله الـ BFF فقط (انظر §5) |
| **WebSocket ` /api/ws`** | كل شيء حي: إرسال الرسائل، البث، الموافقات، البوتات، الغرف، الوكلاء الفرعيون، الأوامر، التيرمينال (one-shot)، الإعدادات (قراءة مقيّدة) | تذكرة لمرة واحدة (one-use ticket) تُصكّ عبر `POST /api/webapp/socket-ticket` بتوكن جلسة الداشبورد، أو تذكرة محلية | بروتوكول JSON-RPC فوق الـ WS (طرق `session.*` و`prompt.*` وغيرها — §2) |
| **بادئة البروفايل `/p/<profile>/…`** | نسخ مرايا لكل مسارات REST لبروفايل ثانوي (multiplex) | نفس مصادقة REST | أساس العزل في طبقة البوابة؛ بادئة مرفوضة → 404 (fail-closed) |
| **الـ BFF (طبقة الواجهة نفسها)** | المصادقة، البروفايلات، صكّ التذاكر، نطاق كل طلب ببروفايل المستخدم | جلسة المتصفح (كوكي HttpOnly) ↔ البوابة بالمفتاح والتذكرة | **إلزامي** — بدونه يستحيل العزل (انظر §5) |

### نتائج الفحص الحي (2026-11-05، قراءة فقط)
- `GET /health` → **200** `{"status":"ok","platform":"hermes-agent","version":"0.22.7"}`.
- `GET /v1/models` (بلا مفتاح) → `gateway_auth_error` "Invalid gateway API key (API_SERVER_KEY)" — يثبت أن REST يتطلب المفتاح.
- `GET /api/sessions` (بلا مفتاح) → **401** — المسار موجود ومحمي.
- `GET /openapi.json` → **404**، `GET /docs` → **404** — لا وثائق OpenAPI منشورة؛ جدول المسارات أدناه مأخوذ من الكود لا من وثائق.
- `GET /api/ws` → **404** — متوقع: إنه WS لا HTTP؛ يحتاج تذكرة في الـ subprotocol.
- البوابة تعمل (`gateway run`, PID 2364649)؛ نسخة الشجرة v0.22.7.

## 1) REST — جدول المسارات الكامل (من `gateway/platforms/api_server.py::_http_route_table` + الوحدات الملحقة)

| المنهج والمسار | الغرض | يستخدمه في الواجهة |
|---|---|---|
| `GET /health`, `GET /health/detailed`, `GET /v1/health` | صحة البوابة | شريط الحالة (حالة البوابة)، فحص الجاهزية |
| `GET /v1/capabilities` | قدرات البوابة المعلنة + جدول الـ endpoints | اكتشاف القدرات عند التشغيل (ما هو مدعوم وما هو مغلق) |
| `GET /v1/models` | قائمة الموديلات (+aliases) | منتقي الموديل، إعدادات Model |
| `GET /api/model/options` | خيارات الموديل (reasoning وغيرها) | منتقي الموديل المتقدم |
| `GET /v1/skills` | قائمة المهارات (قراءة) | Capabilities ← Skills (قراءة فقط) |
| `GET /v1/toolsets` | قائمة مجموعات الأدوات (قراءة) | Capabilities ← Tools (قراءة فقط) |
| `GET /api/sessions` | قائمة الجلسات | Sessions (القائمة) |
| `POST /api/sessions` | إنشاء جلسة | Sessions (جلسة جديدة) |
| `GET /api/sessions/{id}` | تفاصيل جلسة | Sessions (فتح جلسة) |
| `PATCH /api/sessions/{id}` | تعديل جلسة (عنوان/أرشفة/تثبيت) | Sessions (إعادة تسمية/أرشفة/تثبيت) |
| `DELETE /api/sessions/{id}` | حذف جلسة | Sessions (حذف) |
| `GET /api/sessions/{id}/messages` | رسائل الجلسة | Chat (التاريخ) |
| `POST /api/sessions/{id}/fork` | تفرع جلسة | Sessions (fork) |
| `POST /api/sessions/{id}/chat` | إرسال رسالة (غير بث) | Chat (إرسال) |
| `POST /api/sessions/{id}/chat/stream` | إرسال رسالة (بث SSE) | Chat (البث الحي) |
| `POST /api/sessions/{id}/model` | قفل موديل الجلسة | Chat (منتقي الموديل لكل جلسة) |
| `POST /v1/chat/completions` | OpenAI-compatible chat | بديل إرسال (متوافق) |
| `POST /v1/responses`, `GET/DELETE /v1/responses/{id}` | Responses API | بديل إرسال/حالة |
| `POST /v1/runs` | بدء run | Chat (مسار الـ runs) |
| `GET /v1/runs/{id}` | حالة run | Chat (الحالة) |
| `GET /v1/runs/{id}/events` | أحداث run (SSE) | Chat (البث عبر runs) |
| `POST /v1/runs/{id}/approval` | الرد على موافقة | بطاقات الموافقة |
| `POST /v1/runs/{id}/steer` | توجيه run حي | Subagents (Steer) |
| `POST /v1/runs/{id}/clarify` | الرد على طلب توضيح | بطاقات التوضيح |
| `POST /v1/runs/{id}/resolve-unknown` | حل run مجهول | استرداد الجلسات |
| `POST /v1/runs/{id}/stop` | إيقاف run | Chat (إيقاف) |
| `GET /api/jobs` | قائمة المهام المجدولة | Cron (القائمة) |
| `POST /api/jobs` | إنشاء مهمة | Cron (إنشاء) |
| `GET/PATCH/DELETE /api/jobs/{id}` | تفاصيل/تعديل/حذف مهمة | Cron (إدارة) |
| `POST /api/jobs/{id}/pause|resume|run` | إيقاف/استئناف/تشغيل الآن | Cron (إدارة) |
| `POST /api/cron/fire` | webhook إطلاق مهمة (JWT من NAS) | ليس للواجهة — إطلاق خارجي فقط |
| `GET /v1/room-members/capabilities` | قدرات أعضاء الغرف | Rooms (التحقق) |
| `POST /v1/room-members/grants/refresh` | تحديث منح الأعضاء | Rooms (إدارة) |
| `POST /v1/room-members/grants/revoke` | سحب منح الأعضاء | Rooms (إدارة) |
| `POST /v1/room-members/invitations` | دعوات أعضاء الغرف | Rooms (دعوات) |
| `POST /api/platforms/{platform}/events` | دخول أحداث المنصات الخارجية | ليس للواجهة — للمنصات (Telegram/Discord…) |
| `POST /api/webapp/socket-ticket` | صكّ تذكرة WS لمرة واحدة | **الـ BFF فقط** — يصكّ التذكرة للمتصفح (توكن جلسة الداشبورد) |

### أعلام `/v1/capabilities` الحرجة (تؤثر على التصميم)
- `admin_config_rw: false` — **لا API لكتابة الإعدادات** على البوابة.
- `jobs_admin: false` — لا إدارة مهام إدارية خارج `/api/jobs`.
- `memory_write_api: false` — **لا API لكتابة الذاكرة**.
- `skills_api: true`, `session_fork: true`, `session_model_lock: true`, `run_approval_response: true`, `session_resources: true`, `model_options: true`.
- `audio_api: false`, `realtime_voice: false` — لا صوت مباشر عبر البوابة (STT/TTS عبر أدوات الجلسة فقط).

## 2) WebSocket `/api/ws` — طرق JSON-RPC (من `gateway/session_controls.py::handlers` والوحدات الملحقة)
**المصدر:** الكود المنصّب. أسماء الطرق مثبتة؛ توقيعات البارامترات تُتحقق أثناء البناء (الوحدات الفرعية `session_ancillary` / `session_tui_*` / `session_busy_controls` / `session_queued_controls` / `session_llm_oneshot` استُخرجت أسماؤها جزئيًا — انظر الملاحظة).

| الطريقة | الغرض | يستخدمه |
|---|---|---|
| `session.create`, `session.list`, `session.info`, `session.mutate`, `session.resume`, `session.detach` | دورة حياة الجلسات عبر WS | Sessions |
| `prompt.submit`, `prompt.receipt`, `prompt.cancel`, `prompt.resolve_unknown` | إرسال/إيصالات/إلغاء/استرداد | Chat |
| `session.interrupt`, `session.events.since` | إيقاف دور / جلب أحداث منذ نقطة | Chat |
| `approval.respond`, `clarify.respond` | الرد على موافقة/توضيح | بطاقات الموافقة |
| `session.steer`, `session.redirect` | توجيه/تحويل جلسة حية | Subagents |
| `bot_relay.deliver`, `bot_relay.settle`, `bot_relay.roster.sync`, `bot_relay.outbox.drain`, `bot_relay.reply` | البوتات: التسليم والتسوية والقائمة والردود | Bots |
| `a2a.forward` | تحويل بين الوكلاء | Bots (bot-to-bot) |
| `kanban.run` | تشغيل Kanban | صفحة Kanban (بلاجن) |
| `cron.submit`, `cron.status`, `cron.cancel`, `cron.recover` | المهام عبر WS | Cron (بديل/مكمل لـ REST) |
| `worker.register`, `worker.adopt`, `worker.persist` | الوكلاء الفرعيون (تسجيل/تبنّي/حفظ) | Subagents |
| `subagent.list`, `subagent.steer`, `subagent.interrupt`, `subagent.tail` | إدارة الوكلاء الفرعيين | Subagents |
| `setup.status`, `setup.runtime_check` | حالة الإعداد/فحص التشغيل | Onboarding |
| `runtime.describe`, `commands.catalog`, `complete.slash` | وصف التشغيل/كتالوج الأوامر/إكمال `/` | Palette, Composer |
| `slash.exec`, `command.dispatch`, `command.observe` | تنفيذ أوامر `/` | **الإعدادات (كتابة) — عبر أوامر `/` فقط** |
| `config.get`, `model.options` | **قراءة إعدادات مقيّدة** (انظر §3) | Settings (قراءة) |
| `shell.exec` | أمر shell واحد (one-shot، 30ث) لجلسة محلية | Terminal (one-shot — لا PTY دائم) |
| `session.export`, `session.save`, `session.history`, `session.context_breakdown` | تصدير/حفظ/تاريخ/تفكيك السياق | Sessions, Memory |
| `rollback.list`, `rollback.diff`, `rollback.restore`, `rollback.session_diff` | التراجع (Rewind) | Sessions (Rewind) |
| `reload.env`, `reload.mcp`, `skills.reload` | إعادة تحميل البيئة/MCP/المهارات | Capabilities |
| `delegation.pause`, `pause_delegation` | إيقاف التفويض | Subagents |
| `prompt.background`, `prompt.btw` | رسائل خلفية/أثناء العمل | Chat |
| `preview.restart` | إعادة تشغيل المعاينة | Preview |
| `image.attach_bytes` | إرفاق صورة (بايتات) | Composer (لصق صور) |
| `complete_path` | إكمال مسارات | Composer/Files |
| `session.context_breakdown` | تفكيك السياق (عدّاد السياق) | StatusBar (عدّاد السياق) |
| `llm.oneshot` | نداء LLM واحد | أدوات مساعدة |
| `process.list`, `process.kill`, `process.stop` | عمليات الوكيل | Subagents/Terminal |
| `tools.show`, `file.attach`, `approval.pending`, `approval.received` | أدوات/إرفاق/موافقات معلقة | Chat/Capabilities |

> **ملاحظة تحقق:** أسماء طرق `session_ancillary` و`session_tui_ops` و`session_tui_side` و`session_busy_controls` و`session_queued_controls` و`session_llm_oneshot` استُخرجت من قواميس الـ handlers بالكود، لكن توقيعاتها الدقيقة (أسماء البارامترات وشكل الرد) **لم تُتحقق** — تُثبت أثناء البناء بقراءة كل وحدة + تجربة حية ضد البوابة. لا يُبنى اعتماد على توقيع غير مثبت.

## 3) الإعدادات (Settings) — القراءة والكتابة

| العملية | المسار | الحالة |
|---|---|---|
| قراءة العرض/الموافقات | WS `config.get` | **مقيّد**: يعيد فقط `display` و`approvals` و`paste_collapse_*` و`voice.record_key`/`voice.submit_mode` — بعد تنقيح الأسرار. لا يعيد المزودين ولا MCP ولا البلاجنز ولا التيرمينال إطلاقًا (بالتصميم). |
| قراءة الموديلات | WS `model.options` + `GET /v1/models` | موجود |
| كتابة الإعدادات | **لا `config.set` في WS** (غير موجود في `session_config.py`) | **فجوة حرجة**: الكتابة تتم في الديسكتوب عبر الجسر الأصلي (كتابة `config.yaml` مباشرة على الجهاز) أو عبر أوامر `/` داخل الجلسة (`slash.exec` — مثل `/reasoning show|hide`؛ الكتابة تتم بـ `atomic_config_write` في `slash_commands.py`). **كل إعداد بلا أمر `/` موثّق = غير قابل للكتابة من الويب حتى يُثبت العكس.** تُبنى خريطة "إعداد ← أمر `/`" أثناء البناء. |
| مفاتيح API للمزودين | — | **لا مسار قراءة أو كتابة عبر البوابة.** في الديسكتوب تُدخل عبر Settings → Providers على الجهاز نفسه. في النسخة الويب: **قرار تصميم مطلوب** — إما إدخالها عبر الـ BFF (تُخزَّن مشفرة في مخزن الـ BFF وتُمرَّر للبوابة عبر متغيرات البيئة/الإعداد، لا تُعرض أبدًا)، أو تُعلَّم الصفحة "تُدار من المضيف". لا تُعرض قيمة مفتاح أبدًا. |
| MCP / Plugins / Terminal config | — | **لا مسار عبر البوابة.** نفس قرار التصميم أعلاه. `reload.mcp` موجود (إعادة تحميل فقط، لا تحرير). |

## 4) خريطة الصفحات ← الـ API (الحالة لكل صفحة)

| # | الصفحة | النقل | الحالة |
|---|---|---|---|
| 1 | Sessions/Chat | REST `/api/sessions*` + WS `session.*`/`prompt.*` + runs | **مربوط** |
| 2 | Bots | WS `bot_relay.*`, `a2a.forward` | **مربوط** (القائمة عبر `bot_relay.roster.sync`) |
| 3 | Rooms | REST `/v1/room-members/*` + WS (hosted rooms) | **مربوط جزئيًا** — الدعوات/المنح REST؛ النقاش الحي عبر WS (يُتحقق) |
| 4 | Projects | WS (الجلسات/المسارات) + `shell.exec` + أدوات Git عبر الجلسة | **جزئي** — لا REST للمشاريع/worktrees؛ تُبنى على أدوات الجلسة |
| 5 | Artifacts | — (لا REST لقائمة المخرجات) | **فجوة** — المخرجات تُجمع من أحداث الجلسات/الأدوات عبر WS؛ لا endpoint لقائمة معرض. يُصمَّم التجميع من `session.events.since` + أحداث الأدوات، ويُعلَّم كتجميع لا كقائمة أصلية |
| 6 | Capabilities — Skills | `GET /v1/skills` + WS `skills.reload` | **قراءة مربوطة**؛ التثبيت عبر deep link `hermes://skill/install` أو أوامر `/` (يُتحقق) |
| 6 | Capabilities — Tools | `GET /v1/toolsets` | **قراءة مربوطة**؛ التفعيل/الإيقاف: لا endpoint — **فجوة** (يُتحقق إن كان عبر أوامر `/` أو إعداد) |
| 6 | Capabilities — MCP | (لا REST) + WS `reload.mcp` | **فجوة** — القائمة والإضافة/التحرير بلا API؛ إعادة التحميل فقط موجودة |
| 6 | Capabilities — Plugins | WS `plugins.list` (قراءة) | **قراءة جزئية**؛ التثبيت/الإزالة: لا endpoint — **فجوة** |
| 6 | Capabilities — Connectors | (لا endpoint وُجد) | **فجوة** — تبويب موثّق بالسكرين (103 تطبيقًا) بلا API مكتشف؛ يُفحص كود الـ connectors أثناء البناء |
| 7 | Messaging | (لا REST) | **فجوة** — الإعداد عبر config (بلا API)؛ QR تليغرام وإعادة التشغيل تتطلب كتابة config + إعادة تشغيل بوابة (بلا API). يُبنى كواجهة إعداد تُرسل عبر الـ BFF (قرار تصميم) أو يُعلَّم غير مربوط |
| 8 | Cron | REST `/api/jobs*` + WS `cron.*` | **مربوط** |
| 9 | File browser (لوحة) | (لا REST للملفات) | **فجوة جزئية** — القائمة/المعاينة عبر أدوات الجلسة (`file` tools) عبر WS؛ لا endpoint مباشر. يُصمَّم على أدوات الجلسة + `complete_path` |
| 10 | Terminal (لوحة) | WS `shell.exec` | **جزئي** — أمر واحد 30ث لجلسة محلية فقط؛ **لا PTY دائم** عبر البوابة. "فتح في تيرمينال خارجي" ديسكتوب فقط (غير قابل للنقل) |
| 11 | Git review (لوحة) | (لا REST) | **فجوة جزئية** — الفروقات/الـ stage عبر أدوات Git في الجلسة؛ تُبنى على أدوات الجلسة |
| 12 | Preview/المتصفح الداخلي | WS `preview.restart` + أحداث الأدوات | **جزئي** — العرض عبر أحداث الجلسة؛ Annotate عبر Composer (`image.attach_bytes` + تعليقات) |
| 13 | Memory Graph | (لا API للذاكرة) | **فجوة** — `memory_write_api: false` ولا endpoint قراءة للذاكرة؛ البيانات من `/journey` / أحداث الجلسة / `session.context_breakdown`. يُصمَّم كعرض مُجمَّع ويُعلَّم |
| 14 | Subagents (إطار) | WS `worker.*` + `subagent.*` + runs `steer/stop` | **مربوط** |
| 15 | Agents | — | **غير موثّق** — لا صفحة تُبنى (اسم فقط) |
| 16 | Command Center | — | **غير موثّق** — اختصار + عنصر شريط حالة فقط |
| 17 | Settings (كل الأقسام) | WS `config.get` (قراءة مقيّدة) + أوامر `/` (كتابة جزئية) | **جزئي — فجوة حرجة** (§3). كل قسم يُبنى بما هو موثّق ويُعلَّم ما بلا مسار |
| 17 | Settings → Providers | — | **فجوة** (§3) — قرار تصميم مطلوب |
| 17 | Settings → Gateways | — | **فجوة** — سجل البوابات إعداد محلي بلا API؛ يُبنى كإدارة في الـ BFF أو يُعلَّم |
| 17 | Settings → Web Access | — | **حكم خاص** — وظيفته تشغيل الـ Webapp من التطبيق الأصلي؛ في نسخة الويب يُعاد تعريفه (قرار تصميم D-WebAccess) |
| 18 | Onboarding | WS `setup.status`, `setup.runtime_check` + REST models | **مربوط جزئيًا** — حالة الإعداد موجودة؛ إدخال المفاتيح يعود لفجوة Providers |
| 19 | HUD | — | **ديسكتوب فقط** — لا نسخة ويب |
| 20 | Quick Entry | — | **ديسكتوب فقط** — لا نسخة ويب |
| 21 | Command Palette | عميل فقط + نفس endpoints الصفحات | **عميل فقط** — الأوامر تُنفَّذ عبر APIs الصفحات |
| 22 | Kanban (بلاجن) | WS `kanban.run` | **مربوط جزئيًا** (يُتحقق توقيعه) |
| 22 | Call Ledger (بلاجن) | (لا endpoint وُجد) | **فجوة** — مصدر البيانات غير مكتشف؛ يُفحص كود البلاجن أثناء البناء |
| 22 | Model Leaderboard (بلاجن) | (لا endpoint وُجد) | **فجوة** — كالسابق |
| 22 | Memory Wiki (بلاجن) | WS `session.list`/`messages` (مُجمَّع) | **جزئي** — يُبنى كعرض مُجمَّع من الجلسات |

## 5) لماذا الـ BFF إلزامي (وليس اختياريًا)
1. **مفتاح البوابة (`API_SERVER_KEY`) لا يجوز أن يصل المتصفح** — أي مفتاح في كود الواجهة أو `localStorage` = تسريب كامل للبوابة. الـ BFF وحده يحمل المفتاح ويتحدث مع البوابة من الشبكة الداخلية.
2. **التذاكر**: `POST /api/webapp/socket-ticket` يتطلب توكن جلسة الداشبورد — أيضًا لا يصل المتصفح مباشرة؛ الـ BFF يصكّ التذكرة لكل مستخدم بعد مصادقته.
3. **العزل**: البوابة نفسها متعددة البروفايلات (`/p/<profile>/` + `profile_mismatch` fail-closed)، لكن **لا شيء يمنع متصفحًا يحمل المفتاح من طلب أي بروفايل**. الـ BFF هو الذي يربط كل طلب ببروفايل صاحبه ويرفض غيره (403).
4. **الإعدادات**: كتابة الإعدادات بلا API تعني أن الـ BFF (أو أداة على المضيف) هو من يكتب `config.yaml` نيابةً عن المستخدم بعد التحقق — وإلا بقيت صفحات الإعدادات قراءة فقط.
5. **نطاق الـ BFF**: مصادقة المستخدمين + مخزن البروفايلات (مشفر) + وكيل (proxy) مقيّد للبوابة + صكّ التذاكر + كتابة الإعدادات المسموح بها. **لا منطق وكيل ولا تنفيذ نماذج في الـ BFF** — Hermes ينفذ.

## 6) الفجوات الحرجة (ملخص — للتقرير النهائي)
1. **كتابة الإعدادات**: لا `config.set`؛ الكتابة عبر أوامر `/` فقط (جزئي، لكل إعداد يُتحقق).
2. **مفاتيح المزودين / MCP / البلاجنز / التيرمينال config**: لا قراءة ولا كتابة عبر البوابة إطلاقًا.
3. **التيرمينال**: لا PTY دائم — `shell.exec` أمر واحد 30ث لجلسة محلية فقط.
4. **الملفات/Git/المخرجات/خريطة الذاكرة**: لا REST مباشر — تُبنى على أدوات الجلسة عبر WS (تجميع، لا قوائم أصلية).
5. **Connectors / Call Ledger / Model Leaderboard**: تبويبات/صفحات موثقة بلا API مكتشف.
6. **Messaging**: الإعداد + إعادة التشغيل بلا API.
7. **توقيعات طرق WS الفرعية**: أسماء مثبتة، توقيعات تُتحقق أثناء البناء.
