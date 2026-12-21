package com.selena.app.network

import com.google.gson.JsonElement
import com.google.gson.JsonParser
import java.util.UUID

/**
 * Phase B chat fix (Option C, DESIGN-v1.1 §2) — the gateway turn protocol, pure
 * Kotlin + Gson, no Android imports, so it is unit-testable on the JVM.
 *
 * Contract, quoted from the live gateway/webapp (verified 2026-11-14, read-only):
 *  - `prompt.submit` over the ticket-bound WS: `{session_id, text, submission_id,
 *    selena_chat_surface: true}` + per-turn stamps `model` / `provider` /
 *    `reasoning_effort` ONLY when a real value was picked (desktop submit.ts
 *    ~1084-1100; :3100 hermes-agent.ts:1260-1294). `submission_id` is a fresh
 *    UUID per submit (dedupe + receipt); the WS ack is `{status,
 *    turn_isolation}` — NOT an AdmissionReceipt (no admission_id /
 *    execution_generation on WS; desktop submit.ts:1234-1244 validates the
 *    echo only when the key is present).
 *  - Stream frames are JSON envelopes with `type` + `payload`; frames WITH an
 *    `id` are RPC responses, WITHOUT an `id` are stream events
 *    (gateway-events.ts). Reply text = `message.delta` -> `payload.text`
 *    (prompt_turn.py:973-976, stream_segments.py:68); `payload["rendered"]`
 *    is NEVER reply text. Terminal events: `message.complete` / `error`.
 *  - Deltas pin to the session that received `message.start`; an explicit
 *    `session_id` always wins; an unscoped stream with no live turn is
 *    dropped; `subagent.*` NEVER attaches to focused chat (dropped).
 *  - Pre-admission refusal (desktop submit.ts:213): code 4094, or code 4000
 *    whose message mentions `submission_id` -> strip `submission_id` and
 *    retry ONCE (legacy `hermes serve` contract).
 *  - Session-not-found (methods_session.py:872, 1180, 1326, 1357): codes
 *    4001 / 4007, message "session not found" -> `session.resume` once,
 *    re-submit with the recovered runtime id.
 *  - Credits exhausted (prompt_turn.py:209-214): JSON-RPC 4402 with
 *    data.reason == "credits_exhausted" -> the server's Arabic sentence is
 *    shown VERBATIM; the turn is never re-attempted.
 *  - Never retry on timeout, malformed ACK, or ambiguous retry.
 *  - NEVER send a locally generated UUID as `session_id`; NEVER submit on a
 *    session with no gateway owner — only a runtime id from `session.create`
 *    over the ticket-bound WS (selena_isolation claims-filtering scopes
 *    session methods to the caller; ownerless sessions PASS server-side).
 */
object TurnProtocol {

    /** RPC round-trip budget (desktop SUBMIT_TIMEOUT_MS / :3100 SUBMIT_TIMEOUT_MS). */
    const val SUBMIT_TIMEOUT_MS: Long = 30_000L

    /** Receipt statuses the desktop accepts (submit.ts:1234-1244). */
    val ACCEPTED_RECEIPT_STATUSES: Set<String> =
        setOf("queued", "started", "streaming", "terminal", "unknown")

    // ------------------------------------------------------------------ JSON

    private fun jsonToAny(element: JsonElement?): Any? = when {
        element == null || element.isJsonNull -> null
        element.isJsonPrimitive -> {
            val p = element.asJsonPrimitive
            when {
                p.isString -> p.asString
                p.isBoolean -> p.asBoolean
                p.isNumber -> p.asNumber
                else -> p.asString
            }
        }
        element.isJsonObject -> element.asJsonObject.entrySet()
            .associate { (key, value) -> key to jsonToAny(value) }
        element.isJsonArray -> element.asJsonArray.map { jsonToAny(it) }
        else -> null
    }

    private fun parseObject(raw: String): com.google.gson.JsonObject? = runCatching {
        JsonParser.parseString(raw).asJsonObject
    }.getOrNull()

    // ------------------------------------------------------------ RPC outcome

    data class RpcError(
        val code: Int,
        val message: String,
        val data: Map<String, Any?>? = null
    )

    sealed class RpcOutcome {
        /** `result` is the parsed result object (empty when it is not an object). */
        data class Ok(val resultJson: String, val result: Map<String, Any?>) : RpcOutcome()
        data class Err(val error: RpcError) : RpcOutcome()
        /** No usable reply: null / malformed / timed-out / send failed. */
        data class Transport(val detail: String) : RpcOutcome()
    }

    /**
     * Parses one JSON-RPC response frame. Replaces the old `raw == null`
     * success test that made D-1 silent: an `error` field is now a typed
     * failure, never a success.
     */
    @Suppress("UNCHECKED_CAST")
    fun parseRpcResponse(raw: String?): RpcOutcome {
        if (raw == null) return RpcOutcome.Transport("null frame")
        val obj = parseObject(raw) ?: return RpcOutcome.Transport("malformed json")
        val errorEl = obj.get("error")
        if (errorEl != null && errorEl.isJsonObject) {
            val errObj = errorEl.asJsonObject
            val code = runCatching { errObj.get("code")?.asInt }.getOrNull() ?: -1
            val message = errObj.get("message")?.asString ?: ""
            val data = (jsonToAny(errObj.get("data")) as? Map<String, Any?>)
            return RpcOutcome.Err(RpcError(code, message, data))
        }
        val resultEl = obj.get("result")
        if (resultEl == null || resultEl.isJsonNull) {
            return RpcOutcome.Transport("no result or error field")
        }
        val result = (jsonToAny(resultEl) as? Map<String, Any?>) ?: emptyMap()
        return RpcOutcome.Ok(resultJson = resultEl.toString(), result = result)
    }

    // ------------------------------------------------------------ stream events

    sealed class StreamEvent {
        /** One chunk of reply text — append ONLY this to the in-progress message. */
        data class Delta(val text: String) : StreamEvent()
        /** Turn stream opened for this session (pins deltas to it). */
        data object Start : StreamEvent()
        /** Turn finished cleanly — settle (mark the queued message SYNCED). */
        data object Complete : StreamEvent()
        /** Terminal turn error — partial stream is NOT a reply; drop the bubble. */
        data class TurnError(
            val layer: String?,
            val code: String?,
            val serverMessage: String?
        ) : StreamEvent()
        /** Recognised but never rendered (tool cards, reasoning, status, asks). */
        data object Ignored : StreamEvent()
        /** Unparsable frame or `subagent.*` — never attaches to focused chat. */
        data object Drop : StreamEvent()
    }

    /** Event types recognised but never rendered as reply text. */
    private val IGNORED_TYPES: Set<String> = setOf(
        "message.interim",
        "tool.start", "tool.progress", "tool.complete", "tool.generating",
        "status.update",
        "clarify.request",
        "connection.request",
        "secret.request",
        "sudo.request",
        "reasoning.available",
        "browser.progress",
        "reasoning.delta",
        "thinking.delta"
    )

    /**
     * Parses one stream frame (no `id`). Frames WITH an `id` are RPC
     * responses and are dropped here — the socket routes them to pending calls.
     */
    fun parseStreamFrame(raw: String): StreamEvent {
        val obj = parseObject(raw) ?: return StreamEvent.Drop
        val idEl = obj.get("id")
        if (idEl != null && !idEl.isJsonNull) return StreamEvent.Drop
        val type = obj.get("type")?.asString ?: return StreamEvent.Drop
        if (type.startsWith("subagent.")) return StreamEvent.Drop
        if (type.startsWith("vault.")) return StreamEvent.Ignored
        val payload = obj.get("payload")?.takeIf { it.isJsonObject }?.asJsonObject
        return when (type) {
            "message.delta" -> StreamEvent.Delta(payload?.get("text")?.asString ?: "")
            "message.start" -> StreamEvent.Start
            "message.complete" -> StreamEvent.Complete
            "error" -> StreamEvent.TurnError(
                layer = payload?.get("layer")?.asString,
                code = payload?.get("code")?.asString,
                serverMessage = payload?.get("message")?.asString
                    ?: payload?.get("text")?.asString
                    ?: obj.get("message")?.asString
            )
            in IGNORED_TYPES -> StreamEvent.Ignored
            else -> StreamEvent.Ignored
        }
    }

    // ------------------------------------------------------------ error signals

    /** Pre-admission refusal: legacy server rejecting `submission_id` (submit.ts:213). */
    fun isPreAdmissionRefusal(error: RpcError): Boolean =
        error.code == 4094 ||
            (error.code == 4000 && error.message.contains("submission_id"))

    /** Session-not-found: resume once, re-submit with the recovered runtime id. */
    fun isSessionNotFound(error: RpcError): Boolean =
        error.code == 4001 || error.code == 4007 ||
            error.message.contains("session not found", ignoreCase = true)

    /** Quota: 4402 + data.reason == "credits_exhausted" (prompt_turn.py:209-214). */
    fun isCreditsExhausted(error: RpcError): Boolean =
        error.code == 4402 && error.data?.get("reason") == "credits_exhausted"

    /**
     * Receipt validation (desktop submit.ts:1234-1244). The WS ack carries no
     * admission_id, so the echo check applies ONLY when the key is present;
     * a mismatched echo or session, or an unknown status, is a FAILED
     * admission — never a success.
     */
    fun validateSubmitReceipt(
        result: Map<String, Any?>,
        submissionId: String,
        runtimeSessionId: String
    ): Boolean {
        val echo = (result["submission_id"] ?: result["admission_id"]) as? String
        if (echo != null && echo != submissionId) return false
        val sessionEcho = result["session_id"] as? String
        if (sessionEcho != null && sessionEcho != runtimeSessionId) return false
        val status = result["status"] as? String
        if (status != null && status !in ACCEPTED_RECEIPT_STATUSES) return false
        return true
    }

    // ------------------------------------------------------------ per-turn stamps

    /**
     * Pill LABEL -> real gateway model id. Only `deepseek-v4-flash` is
     * verified live on the gateway; the other two labels have NO verified
     * gateway id, so they are OMITTED (session default) — a label string
     * must NEVER be sent as a model id.
     */
    fun resolveModelId(pillLabel: String): String? = when (pillLabel) {
        "DeepSeek V4 · Flash" -> "deepseek-v4-flash"
        else -> null // "DeepSeek V4.1" (unverified id), "Gemini Live" (voice mode, not a text model)
    }

    /** Effort pill label -> gateway value (methods_prompt.py:945-975). */
    fun resolveEffortValue(pillLabel: String): String? = when (pillLabel) {
        "Low" -> "low"
        "Med" -> "medium"
        "High" -> "high"
        else -> null
    }

    /**
     * Builds the exact `prompt.submit` params (desktop submit.ts:1084-1100 +
     * :3100 submitParams). `sessionId` MUST be a runtime id from
     * `session.create` over the ticket-bound WS — never a local UUID.
     * `provider` is omitted: the APK has no model catalog, and the gateway
     * resolves the provider from the model/session default.
     */
    fun buildSubmitParams(
        sessionId: String,
        submissionId: String,
        text: String,
        modelId: String?,
        provider: String?,
        reasoningEffort: String?
    ): Map<String, Any?> {
        val params = linkedMapOf<String, Any?>(
            "session_id" to sessionId,
            "text" to text,
            "submission_id" to submissionId,
            "selena_chat_surface" to true
        )
        if (modelId != null) params["model"] = modelId
        if (provider != null) params["provider"] = provider
        if (reasoningEffort != null) params["reasoning_effort"] = reasoningEffort
        return params
    }

    /** Fresh dedupe/receipt id per submit. */
    fun freshSubmissionId(): String = UUID.randomUUID().toString()
}
