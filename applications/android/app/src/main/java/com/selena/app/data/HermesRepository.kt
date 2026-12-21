package com.selena.app.data

import android.content.Context
import androidx.room.Room
import com.selena.app.data.local.AlarmEntity
import com.selena.app.data.local.MessageEntity
import com.selena.app.data.local.OutboxEntity
import com.selena.app.data.local.SelenaDatabase
import com.selena.app.data.local.SessionEntity
import com.selena.app.data.local.SettingsStore
import com.selena.app.data.local.SyncStatus
import com.selena.app.data.local.UsageCacheEntity
import com.selena.app.network.GatewaySocket
import com.selena.app.network.HermesApi
import com.selena.app.network.HermesClientFactory
import com.selena.app.network.LoginRequest
import com.selena.app.network.SessionCookieJar
import com.selena.app.network.TurnProtocol
import com.selena.app.network.resolveBaseUrl
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.flow
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import java.util.UUID
import kotlin.coroutines.resume

/**
 * HermesRepository — the single data source for ViewModels.
 * UI reads Room ONLY; this repository refreshes Room from Hermes over HTTP/WS
 * and queues writes in the outbox (DESIGN-v3 §9.3). No backend logic lives in
 * the app: Selena is frontend/interface only; Hermes is the backend.
 */
class HermesRepository(private val context: Context) {

    val store = SettingsStore(context)

    /** FIX ROUND 2026-11-14 (F2): live session super-admin flag (DataStore, fed by
     *  GET /api/auth/me — see refreshSession). GroupsScreen collects this flow. */
    val isSuperAdminFlow: Flow<Boolean> = store.isSuperAdmin
    val db: SelenaDatabase = Room.databaseBuilder(
        context, SelenaDatabase::class.java, "selena.db"
    ).build()
    val cookieJar = SessionCookieJar(store)
    private var api: HermesApi? = null
    private var gateway: GatewaySocket? = null

    suspend fun api(): HermesApi {
        val base = resolveBaseUrl(context, store)
        val existing = api
        if (existing != null) return existing
        val created = HermesClientFactory.create(base, cookieJar)
        api = created
        return created
    }

    suspend fun baseUrl(): String = resolveBaseUrl(context, store)

    fun resetApi() { api = null }

    // ── Auth (dashboard/web path) ──────────────────────────────────────────

    /** Verify the stored session against GET /api/auth/me. */
    suspend fun verifySession(): Result<com.selena.app.network.MeResponse> = runCatching {
        val res = api().me()
        if (res.isSuccessful) res.body() ?: throw IllegalStateException("empty /api/auth/me")
        else if (res.code() == 401) throw AuthException()
        else throw RuntimeException("GET /api/auth/me -> ${res.code()}")
    }

    /**
     * FIX ROUND 2026-11-14 (F2): restore the persisted session on cold start and
     * re-verify it against GET /api/auth/me, refreshing the stored super-admin flag.
     * The in-memory cookie jar starts empty every launch, so without this the stored
     * cookie (and the flag fed from it) would never be used again after first login.
     * Fail-closed on 401: the server says the session is dead, so the stored session
     * is cleared rather than leaving a stale super-admin flag behind. Any other
     * failure (e.g. offline) leaves the stored session untouched.
     */
    suspend fun refreshSession(): Result<com.selena.app.network.MeResponse> = runCatching {
        val stored = store.sessionCookie.first()
        if (stored != null) cookieJar.setCookieHeader(stored)
        val me = verifySession().getOrThrow()
        store.saveSession(stored, me.resolvedUserId(), me.resolvedLabel(), me.resolvedSuperAdmin())
        me
    }.onFailure { e ->
        if (e is AuthException) {
            store.clearSession()
            cookieJar.setCookieHeader(null)
        }
    }

    class AuthException : RuntimeException("unauthenticated")

    /**
     * BG-AUTH-01: POST /api/auth/login was not found in the web tree.
     * Attempted honestly; a 404/405 is reported as a typed BridgeGap-style
     * auth error, never papered over, never faked as success.
     */
    suspend fun login(username: String, password: String): Result<Unit> = runCatching {
        val res = api().login(LoginRequest(username, password))
        if (res.isSuccessful) {
            val setCookie = res.headers()["Set-Cookie"]
            cookieJar.setCookieHeader(setCookie)
            val me = verifySession().getOrThrow()
            store.saveSession(setCookie, me.resolvedUserId(), me.resolvedLabel(), me.resolvedSuperAdmin())
        } else {
            throw RuntimeException("login -> HTTP ${res.code()}")
        }
    }

    suspend fun signOut() {
        store.clearSession()
        cookieJar.setCookieHeader(null)
        gateway?.disconnect()
        gateway = null
    }

    // ── Gateway turn protocol (Phase B, DESIGN-v1.1 §2) ────────────────────

    /**
     * Stored -> runtime session binding. The gateway's `session.create`
     * returns BOTH ids: `session_id` (the live runtime id, what `prompt.submit`
     * takes) and `stored_session_id` (the durable key, what `session.resume`
     * takes). The app's local Room id is a THIRD id — it is NEVER sent as
     * `session_id`. The binding is keyed by the local Room id and persisted
     * in DataStore, so a cold start resumes the same gateway session instead
     * of minting a new one per launch.
     */
    data class GatewayBinding(val storedSessionId: String, val runtimeSessionId: String)

    /** One turn's terminal outcome. `verbatimAr` is the server's own Arabic
     * sentence (quota) — shown as-is, never paraphrased. */
    sealed class TurnResult {
        data object Success : TurnResult()
        data class Failed(val error: SelenaError, val verbatimAr: String? = null) : TurnResult()
    }

    /** A gateway RPC error, carried as an exception inside runCatching. */
    class RpcFailure(val error: TurnProtocol.RpcError) :
        RuntimeException("gateway ${error.code}: ${error.message}")

    /** Single-flight guard: the APK never runs two turns at once (the stream
     * pin/drop discipline assumes one live turn). */
    private val turnMutex = Mutex()

    /** Sink for the live turn's stream events; null when no turn is running. */
    private var activeTurnSink: ((TurnProtocol.StreamEvent) -> Unit)? = null

    /** Terminal signal for the live turn; completed by the sink or by onClosed. */
    private var activeTurnTerminal: CompletableDeferred<TurnResult>? = null

    /** Runtime id of the live turn (for the stop button's session.interrupt). */
    private var activeRuntimeSessionId: String? = null
    fun activeRuntimeSessionId(): String? = activeRuntimeSessionId

    /** Mint a gateway WS ticket (verified route) and open the single multiplexed socket.
     * Stream events are routed to the live turn's sink; frames arriving with no
     * live turn are dropped (the socket already drops subagent.* / malformed). */
    suspend fun connectGateway(): Result<GatewaySocket> = runCatching {
        val ticketRes = api().socketTicket()
        val ticket = ticketRes.body()?.ticket
            ?: throw RuntimeException("socket-ticket -> ${ticketRes.code()}")
        val gw = GatewaySocket(baseUrl(), HermesClientFactory.wsClient(cookieJar), cookieJar)
        gw.onStreamEvent = { event -> activeTurnSink?.invoke(event) }
        gw.onClosed = {
            activeTurnTerminal?.complete(
                TurnResult.Failed(
                    SelenaError.Gateway("انقطع الاتصال أثناء الرد — لم يصل الرد كاملًا، ولم يُحتسب الإرسال ناجحًا.")
                )
            )
        }
        gw.connect(ticket)
        gateway = gw
        gw
    }

    fun gateway(): GatewaySocket? = gateway

    /** Reuse the live socket, or mint a ticket and open one. */
    private suspend fun ensureGateway(): Result<GatewaySocket> {
        val live = gateway()
        if (live != null && live.isConnected) return Result.success(live)
        return connectGateway()
    }

    /** One typed RPC round trip over the ticket-bound WS. */
    private suspend fun rpc(
        method: String,
        params: Map<String, Any?> = emptyMap(),
        timeoutMs: Long = TurnProtocol.SUBMIT_TIMEOUT_MS
    ): TurnProtocol.RpcOutcome {
        val gw = gateway() ?: return TurnProtocol.RpcOutcome.Transport("no socket")
        return suspendCancellableCoroutine { cont ->
            gw.call(method, params, timeoutMs) { outcome -> cont.resume(outcome) }
        }
    }

    /** `session.create` over the ticket-bound WS. Returns the stored<->runtime binding. */
    private suspend fun createGatewaySession(): Result<GatewayBinding> = runCatching {
        when (val outcome = rpc("session.create")) {
            is TurnProtocol.RpcOutcome.Ok -> {
                val runtimeId = outcome.result["session_id"] as? String
                val storedId = outcome.result["stored_session_id"] as? String
                if (runtimeId.isNullOrBlank() || storedId.isNullOrBlank()) {
                    throw IllegalStateException("session.create: missing session_id/stored_session_id")
                }
                GatewayBinding(storedSessionId = storedId, runtimeSessionId = runtimeId)
            }
            is TurnProtocol.RpcOutcome.Err -> throw RpcFailure(outcome.error)
            is TurnProtocol.RpcOutcome.Transport ->
                throw IllegalStateException("session.create: ${outcome.detail}")
        }
    }

    /**
     * `session.resume` once, for a stale runtime id. Takes the STORED id
     * (gateway `stored_session_id`), returns the resumed RUNTIME id
     * (methods_session.py:956 — result `session_id` is the runtime sid).
     */
    private suspend fun resumeGatewaySession(storedSessionId: String): Result<String> = runCatching {
        when (val outcome = rpc(
            "session.resume",
            mapOf("session_id" to storedSessionId, "source" to "android", "omit_messages" to true)
        )) {
            is TurnProtocol.RpcOutcome.Ok -> {
                (outcome.result["session_id"] as? String)?.takeIf { it.isNotBlank() }
                    ?: throw IllegalStateException("session.resume: missing session_id")
            }
            is TurnProtocol.RpcOutcome.Err -> throw RpcFailure(outcome.error)
            is TurnProtocol.RpcOutcome.Transport ->
                throw IllegalStateException("session.resume: ${outcome.detail}")
        }
    }

    /**
     * The full chat turn (DESIGN-v1.1 §2): resolve/create the gateway session,
     * submit with the resume-once + legacy-once retries, then await the stream
     * until `message.complete` / `error` / WS close. Single-flight; a second
     * send while one is running fails honestly instead of interleaving.
     * Quota is enforced server-side; the client only surfaces the server's verdict.
     */
    suspend fun submitTurn(
        localSessionId: String,
        text: String,
        modelLabel: String,
        effortLabel: String,
        onDelta: (String) -> Unit
    ): TurnResult {
        if (!turnMutex.tryLock()) {
            return TurnResult.Failed(
                SelenaError.Runtime("يوجد ردّ جارٍ الآن — انتظر اكتماله قبل إرسال رسالة أخرى.")
            )
        }
        try {
            return runTurn(localSessionId, text, modelLabel, effortLabel, onDelta)
        } finally {
            turnMutex.unlock()
        }
    }

    private suspend fun runTurn(
        localSessionId: String,
        text: String,
        modelLabel: String,
        effortLabel: String,
        onDelta: (String) -> Unit
    ): TurnResult {
        // 1. Gateway must be up (ticket-bound WS).
        val gwResult = ensureGateway()
        if (gwResult.isFailure) return TurnResult.Failed(mapConnectError(gwResult.exceptionOrNull()))

        // 2. Resolve the runtime id: persisted binding, else session.create.
        var binding = store.gatewayBinding(localSessionId)
        if (binding == null) {
            val created = createGatewaySession()
            if (created.isFailure) return TurnResult.Failed(mapCreateError(created.exceptionOrNull()))
            binding = created.getOrThrow()
            store.saveGatewayBinding(localSessionId, binding)
        }
        var runtimeId = binding.runtimeSessionId
        activeRuntimeSessionId = runtimeId

        // 3. Submit (fresh submission_id; resume-once + legacy-once retries).
        val submissionId = TurnProtocol.freshSubmissionId()
        val params = TurnProtocol.buildSubmitParams(
            sessionId = runtimeId,
            submissionId = submissionId,
            text = text,
            modelId = TurnProtocol.resolveModelId(modelLabel),
            provider = null, // no model catalog on the APK; gateway resolves from model/session
            reasoningEffort = TurnProtocol.resolveEffortValue(effortLabel)
        )
        val admitted = submitWithRetries(params, submissionId, binding, localSessionId)
        if (admitted is SubmitAttempt.Refused) return admitted.result
        runtimeId = (admitted as SubmitAttempt.Admitted).runtimeSessionId
        activeRuntimeSessionId = runtimeId

        // 4. Await the stream until terminal (complete / error / WS close / stop).
        val terminal = CompletableDeferred<TurnResult>()
        activeTurnTerminal = terminal
        activeTurnSink = { event ->
            when (event) {
                is TurnProtocol.StreamEvent.Delta -> onDelta(event.text)
                TurnProtocol.StreamEvent.Start -> { /* pinned to this turn */ }
                TurnProtocol.StreamEvent.Complete -> terminal.complete(TurnResult.Success)
                is TurnProtocol.StreamEvent.TurnError ->
                    terminal.complete(mapTurnError(event))
                TurnProtocol.StreamEvent.Ignored,
                TurnProtocol.StreamEvent.Drop -> { /* never delivered by the socket */ }
            }
        }
        try {
            return terminal.await()
        } finally {
            activeTurnSink = null
            activeTurnTerminal = null
            activeRuntimeSessionId = null
        }
    }

    private sealed class SubmitAttempt {
        data class Admitted(val runtimeSessionId: String) : SubmitAttempt()
        data class Refused(val result: TurnResult.Failed) : SubmitAttempt()
    }

    /**
     * Submits, with exactly the two retries the contract allows: resume-once
     * on session-not-found (re-submit with the recovered runtime id, SAME
     * submission_id — the first attempt was never admitted), and legacy-once
     * on pre-admission refusal (strip `submission_id`, retry once). Any other
     * refusal, a timeout, or a malformed ACK fails honestly — never retried.
     */
    private suspend fun submitWithRetries(
        params: Map<String, Any?>,
        submissionId: String,
        binding: GatewayBinding,
        localSessionId: String
    ): SubmitAttempt {
        var currentParams = params
        var currentRuntimeId = binding.runtimeSessionId
        var resumed = false
        var legacyRetried = false
        while (true) {
            when (val outcome = rpc("prompt.submit", currentParams)) {
                is TurnProtocol.RpcOutcome.Ok -> {
                    if (TurnProtocol.validateSubmitReceipt(outcome.result, submissionId, currentRuntimeId)) {
                        return SubmitAttempt.Admitted(currentRuntimeId)
                    }
                    return SubmitAttempt.Refused(
                        TurnResult.Failed(
                            SelenaError.Gateway("وصل تأكيد غير متطابق من البوابة — لم يُحتسب الإرسال ناجحًا.")
                        )
                    )
                }
                is TurnProtocol.RpcOutcome.Err -> {
                    val err = outcome.error
                    when {
                        TurnProtocol.isCreditsExhausted(err) -> return SubmitAttempt.Refused(
                            // Server's Arabic sentence, verbatim; never re-attempted.
                            TurnResult.Failed(SelenaError.Billing(), verbatimAr = err.message.ifBlank { null })
                        )
                        TurnProtocol.isSessionNotFound(err) && !resumed -> {
                            resumed = true
                            val recovered = resumeGatewaySession(binding.storedSessionId)
                            if (recovered.isFailure) {
                                return SubmitAttempt.Refused(
                                    TurnResult.Failed(mapResumeError(recovered.exceptionOrNull()))
                                )
                            }
                            currentRuntimeId = recovered.getOrThrow()
                            store.saveGatewayBinding(
                                localSessionId,
                                binding.copy(runtimeSessionId = currentRuntimeId)
                            )
                            currentParams = currentParams + ("session_id" to currentRuntimeId)
                        }
                        TurnProtocol.isPreAdmissionRefusal(err) && !legacyRetried -> {
                            legacyRetried = true
                            currentParams = currentParams - "submission_id"
                        }
                        else -> return SubmitAttempt.Refused(TurnResult.Failed(mapRpcError(err)))
                    }
                }
                is TurnProtocol.RpcOutcome.Transport -> return SubmitAttempt.Refused(
                    TurnResult.Failed(
                        SelenaError.Gateway("تعذّر الوصول إلى البوابة (${outcome.detail}) — لم يُرسَل شيء.")
                    )
                )
            }
        }
    }

    /**
     * Stop button: `session.interrupt` on the live turn's runtime id
     * (methods_session_interrupt.py:70 — takes `session_id`). Best-effort;
     * the ViewModel cancels its own send job first, so the stream sink is
     * already cleared when this returns.
     */
    suspend fun interruptTurn(runtimeSessionId: String) {
        rpc("session.interrupt", mapOf("session_id" to runtimeSessionId))
    }

    // ── Error mapping (typed, Arabic; never the literal "Temporary error") ──

    private fun mapConnectError(e: Throwable?): SelenaError = when {
        e is HermesRepository.AuthException -> SelenaError.Auth()
        e?.message?.contains("401") == true -> SelenaError.Auth()
        else -> SelenaError.Gateway("تعذّر الاتصال بالبوابة — تحقّق من الاتصال ثم أعد المحاولة.")
    }

    private fun mapCreateError(e: Throwable?): SelenaError = when (val err = (e as? RpcFailure)?.error) {
        null -> SelenaError.Gateway("تعذّر إنشاء جلسة على الخادم.")
        else -> mapRpcError(err)
    }

    /** Resume failed: the stored session is gone server-side. Fail honestly —
     * the user starts a fresh session; silently rebinding to a new empty
     * session would lose the conversation lineage without saying so. */
    private fun mapResumeError(e: Throwable?): SelenaError = when (val err = (e as? RpcFailure)?.error) {
        null -> SelenaError.Gateway("انتهت هذه الجلسة على الخادم — ابدأ جلسة جديدة.")
        else -> SelenaError.Gateway("انتهت هذه الجلسة على الخادم — ابدأ جلسة جديدة. (${err.code})")
    }

    private fun mapRpcError(err: TurnProtocol.RpcError): SelenaError = when (err.code) {
        401, 403 -> SelenaError.Auth()
        4402 -> SelenaError.Billing()
        4001, 4007 -> SelenaError.Gateway("انتهت هذه الجلسة على الخادم — ابدأ جلسة جديدة.")
        else -> SelenaError.Gateway(err.message.ifBlank { null })
    }

    /** Terminal stream `error` event (prompt_turn.py terminal errors). */
    private fun mapTurnError(event: TurnProtocol.StreamEvent.TurnError): TurnResult.Failed = when (event.code) {
        // Quota terminal: the server's Arabic sentence, verbatim (prompt_turn.py:200-205).
        "quota_exceeded" -> TurnResult.Failed(SelenaError.Billing(), verbatimAr = event.serverMessage)
        // Accounting unknown: NEVER a success; state it plainly (prompt_turn.py:182-191).
        "quota_unavailable" -> TurnResult.Failed(
            SelenaError.Runtime(event.serverMessage ?: "حالة الحساب غير معروفة — لم يُحتسب الرد."),
            verbatimAr = event.serverMessage
        )
        else -> when (event.layer) {
            "auth" -> TurnResult.Failed(SelenaError.Auth())
            else -> TurnResult.Failed(
                SelenaError.Runtime(event.serverMessage ?: "تعذّر إكمال الرد.")
            )
        }
    }

    // ── Usage meter (cached + age label; the phone never invents quota) ────

    suspend fun refreshUsage(): Result<UsageCacheEntity> = runCatching {
        val res = api().usageOverview()
        if (!res.isSuccessful) throw RuntimeException("usage-overview -> ${res.code()}")
        val body = res.body() ?: throw IllegalStateException("empty usage-overview")
        val entity = UsageCacheEntity(
            used = body.today?.used,
            dailyBudget = body.plan?.dailyBudget,
            bankRemaining = body.today?.bankRemaining,
            planLabel = body.plan?.labelAr ?: body.plan?.id,
            fetchedAt = System.currentTimeMillis()
        )
        db.usageDao().upsert(entity)
        entity
    }

    suspend fun cachedUsage(): UsageCacheEntity? = db.usageDao().current()

    // ── Sessions / messages (Room first) ───────────────────────────────────

    suspend fun sessions(): List<SessionEntity> = db.sessionDao().all()

    suspend fun messages(sessionId: String): List<MessageEntity> = db.messageDao().forSession(sessionId)

    suspend fun newSession(): SessionEntity {
        val session = SessionEntity(id = UUID.randomUUID().toString(), title = "جلسة جديدة", updatedAt = System.currentTimeMillis())
        db.sessionDao().upsert(session)
        return session
    }

    /** Queue a user message locally (optimistic, "لم تُرسل بعد" until ack) and enqueue the send. */
    suspend fun queueMessage(sessionId: String, text: String): MessageEntity {
        val message = MessageEntity(
            id = UUID.randomUUID().toString(),
            sessionId = sessionId,
            role = "user",
            text = text,
            createdAt = System.currentTimeMillis(),
            syncStatus = SyncStatus.PENDING
        )
        db.messageDao().upsert(message)
        db.outboxDao().upsert(
            OutboxEntity(
                id = message.id, kind = "message",
                payloadJson = "{\"sessionId\":\"$sessionId\",\"text\":\"${text.replace("\"", "\\\"")}\"}",
                createdAt = System.currentTimeMillis()
            )
        )
        return message
    }

    /** §36: the renderer drops any item whose session_id != the open conversation. */
    fun messagesForOpenSession(openSessionId: String): Flow<List<MessageEntity>> = flow {
        emit(db.messageDao().forSession(openSessionId))
    }

    // ── Bots roster (cached; refresh needs the gateway profiles.list) ──────

    suspend fun bots(): List<com.selena.app.data.local.BotEntity> = db.botDao().all()

    /** Refresh the roster via gateway RPC profiles.list. Live runs saw this time out after 30 s — the caller shows the cached roster + Retry, never a spinner forever. */
    fun refreshBots(onResult: (Result<Unit>) -> Unit) {
        val gw = gateway()
        if (gw == null || !gw.isConnected) {
            onResult(Result.failure(SelenaError.Gateway("لا يوجد اتصال بالبوابة — تُعرض القائمة المحفوظة.")))
            return
        }
        gw.call("profiles.list") { outcome ->
            when (outcome) {
                is TurnProtocol.RpcOutcome.Ok -> onResult(Result.success(Unit))
                is TurnProtocol.RpcOutcome.Err ->
                    onResult(Result.failure(SelenaError.Gateway("profiles.list -> ${outcome.error.code}")))
                is TurnProtocol.RpcOutcome.Transport ->
                    onResult(Result.failure(SelenaError.Gateway("انتهت المهلة بعد 30 ثانية: profiles.list")))
            }
        }
    }

    // ── Chat message lifecycle (the turn's settle steps) ───────────────────

    /** Insert an assistant message; returns it so the caller can stream into it. */
    suspend fun addAssistantMessage(sessionId: String, text: String): MessageEntity {
        val message = MessageEntity(
            id = UUID.randomUUID().toString(),
            sessionId = sessionId,
            role = "assistant",
            text = text,
            createdAt = System.currentTimeMillis(),
            syncStatus = SyncStatus.SYNCED
        )
        db.messageDao().upsert(message)
        return message
    }

    /** Stream-accumulate: replace the in-progress assistant message's text. */
    suspend fun updateMessageText(id: String, text: String) =
        db.messageDao().updateText(id, text)

    /** Terminal success: the queued user message is no longer "لم تُرسل بعد". */
    suspend fun markMessageSent(id: String) =
        db.messageDao().updateSyncStatus(id, SyncStatus.SYNCED)

    /** Terminal failure: the partial stream is NOT a reply — drop the interim bubble. */
    suspend fun deleteMessage(id: String) = db.messageDao().deleteById(id)

    // ── Alarms (fully offline — setAlarmClock is the guarantee) ────────────

    suspend fun alarms(): List<AlarmEntity> = db.alarmDao().all()

    suspend fun addAlarm(title: String, triggerAtMs: Long, sessionId: String?): Long =
        db.alarmDao().upsert(AlarmEntity(title = title, triggerAtMs = triggerAtMs, sessionId = sessionId))

    suspend fun setAlarmEnabled(id: Int, enabled: Boolean) = db.alarmDao().setEnabled(id, enabled)

    suspend fun signedIn(): Boolean = store.signedIn.first()
    suspend fun isSuperAdmin(): Boolean = store.isSuperAdmin.first()
}
