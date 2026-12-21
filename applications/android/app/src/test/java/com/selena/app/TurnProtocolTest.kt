package com.selena.app

import com.selena.app.network.TurnProtocol
import com.selena.app.network.TurnProtocol.RpcOutcome
import com.selena.app.network.TurnProtocol.StreamEvent
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Phase B (DESIGN-v1.1 §10, proof 1) — JVM unit tests for the turn protocol.
 * Pure Kotlin + Gson: parser, error mapping, binding. No Android, no network.
 *
 * The binding rule under test throughout: a locally generated UUID is NEVER
 * sent as `session_id` — only a runtime id from `session.create` is.
 */
class TurnProtocolTest {

    private val localUuid = "11111111-2222-3333-4444-555555555555"
    private val runtimeId = "20261114_045000_abcdef12"
    private val storedId = "stored-abcdef12"

    // ------------------------------------------------------------ RPC parsing

    @Test fun `rpc ok result parses`() {
        val out = TurnProtocol.parseRpcResponse(
            """{"jsonrpc":"2.0","id":1,"result":{"session_id":"$runtimeId","stored_session_id":"$storedId"}}"""
        )
        assertTrue(out is RpcOutcome.Ok)
        val ok = out as RpcOutcome.Ok
        assertEquals(runtimeId, ok.result["session_id"])
        assertEquals(storedId, ok.result["stored_session_id"])
    }

    @Test fun `rpc error field is a typed failure, never a success`() {
        val out = TurnProtocol.parseRpcResponse(
            """{"jsonrpc":"2.0","id":1,"error":{"code":4001,"message":"session not found"}}"""
        )
        assertTrue(out is RpcOutcome.Err)
        val err = (out as RpcOutcome.Err).error
        assertEquals(4001, err.code)
        assertEquals("session not found", err.message)
    }

    @Test fun `rpc null frame is transport failure`() {
        assertTrue(TurnProtocol.parseRpcResponse(null) is RpcOutcome.Transport)
    }

    @Test fun `rpc malformed frame is transport failure`() {
        assertTrue(TurnProtocol.parseRpcResponse("not json {") is RpcOutcome.Transport)
        assertTrue(TurnProtocol.parseRpcResponse("""{"jsonrpc":"2.0","id":1}""") is RpcOutcome.Transport)
    }

    @Test fun `rpc 4402 carries credits_exhausted reason`() {
        val out = TurnProtocol.parseRpcResponse(
            """{"jsonrpc":"2.0","id":1,"error":{"code":4402,"message":"الباقة المجانية لحد اليوم خلص","data":{"reason":"credits_exhausted"}}}"""
        )
        val err = (out as RpcOutcome.Err).error
        assertTrue(TurnProtocol.isCreditsExhausted(err))
    }

    // ------------------------------------------------------------ stream parsing

    @Test fun `delta extracts payload text only`() {
        val ev = TurnProtocol.parseStreamFrame(
            """{"type":"message.delta","payload":{"text":"مرحبا","rendered":"<b>مرحبا</b>"}}"""
        )
        assertEquals(StreamEvent.Delta("مرحبا"), ev)
    }

    @Test fun `delta with no text yields empty delta, not a crash`() {
        assertEquals(
            StreamEvent.Delta(""),
            TurnProtocol.parseStreamFrame("""{"type":"message.delta","payload":{}}""")
        )
    }

    @Test fun `complete and start parse`() {
        assertEquals(StreamEvent.Complete, TurnProtocol.parseStreamFrame("""{"type":"message.complete","payload":{}}"""))
        assertEquals(StreamEvent.Start, TurnProtocol.parseStreamFrame("""{"type":"message.start","payload":{}}"""))
    }

    @Test fun `turn error event carries layer code and server message`() {
        val ev = TurnProtocol.parseStreamFrame(
            """{"type":"error","payload":{"layer":"quota","code":"quota_exceeded","message":"الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا اشترك"}}"""
        )
        assertEquals(
            StreamEvent.TurnError(
                layer = "quota",
                code = "quota_exceeded",
                serverMessage = "الباقة المجانية لحد اليوم خلص، لو حابب تكمل معانا اشترك"
            ),
            ev
        )
    }

    @Test fun `subagent frames are dropped, never attached to chat`() {
        assertEquals(
            StreamEvent.Drop,
            TurnProtocol.parseStreamFrame("""{"type":"subagent.delta","payload":{"text":"secret"}}""")
        )
        assertEquals(
            StreamEvent.Drop,
            TurnProtocol.parseStreamFrame("""{"type":"subagent.start","payload":{}}""")
        )
    }

    @Test fun `reasoning deltas are ignored, not reply text`() {
        assertEquals(
            StreamEvent.Ignored,
            TurnProtocol.parseStreamFrame("""{"type":"reasoning.delta","payload":{"text":"thinking..."}}""")
        )
        assertEquals(
            StreamEvent.Ignored,
            TurnProtocol.parseStreamFrame("""{"type":"thinking.delta","payload":{"text":"thinking..."}}""")
        )
    }

    @Test fun `tool and status frames are ignored`() {
        assertEquals(
            StreamEvent.Ignored,
            TurnProtocol.parseStreamFrame("""{"type":"tool.start","payload":{"tool":"read_file"}}""")
        )
        assertEquals(
            StreamEvent.Ignored,
            TurnProtocol.parseStreamFrame("""{"type":"status.update","payload":{"status":"working"}}""")
        )
        assertEquals(
            StreamEvent.Ignored,
            TurnProtocol.parseStreamFrame("""{"type":"clarify.request","payload":{"question":"؟"}}""")
        )
    }

    @Test fun `frames with id are rpc responses, dropped by the stream parser`() {
        assertEquals(
            StreamEvent.Drop,
            TurnProtocol.parseStreamFrame("""{"id":7,"result":{"status":"queued"}}""")
        )
    }

    @Test fun `malformed stream frame is dropped`() {
        assertEquals(StreamEvent.Drop, TurnProtocol.parseStreamFrame("garbage {"))
        assertEquals(StreamEvent.Drop, TurnProtocol.parseStreamFrame("""{"no":"type"}"""))
    }

    // ------------------------------------------------------------ error signals

    @Test fun `pre-admission refusal is 4094 or 4000 mentioning submission_id`() {
        assertTrue(TurnProtocol.isPreAdmissionRefusal(TurnProtocol.RpcError(4094, "unknown param")))
        assertTrue(
            TurnProtocol.isPreAdmissionRefusal(
                TurnProtocol.RpcError(4000, "unknown parameter: submission_id")
            )
        )
        assertFalse(TurnProtocol.isPreAdmissionRefusal(TurnProtocol.RpcError(4000, "bad text")))
        assertFalse(TurnProtocol.isPreAdmissionRefusal(TurnProtocol.RpcError(4001, "session not found")))
    }

    @Test fun `session-not-found is 4001 or 4007 or the message`() {
        assertTrue(TurnProtocol.isSessionNotFound(TurnProtocol.RpcError(4001, "session not found")))
        assertTrue(TurnProtocol.isSessionNotFound(TurnProtocol.RpcError(4007, "session not found")))
        assertTrue(TurnProtocol.isSessionNotFound(TurnProtocol.RpcError(4999, "Session Not Found")))
        assertFalse(TurnProtocol.isSessionNotFound(TurnProtocol.RpcError(4000, "bad text")))
    }

    @Test fun `credits-exhausted needs 4402 plus the reason`() {
        assertTrue(
            TurnProtocol.isCreditsExhausted(
                TurnProtocol.RpcError(4402, "x", mapOf("reason" to "credits_exhausted"))
            )
        )
        assertFalse(TurnProtocol.isCreditsExhausted(TurnProtocol.RpcError(4402, "x", null)))
        assertFalse(
            TurnProtocol.isCreditsExhausted(
                TurnProtocol.RpcError(4402, "x", mapOf("reason" to "other"))
            )
        )
    }

    // ------------------------------------------------------------ receipt validation

    @Test fun `receipt with matching echo validates`() {
        assertTrue(
            TurnProtocol.validateSubmitReceipt(
                mapOf("submission_id" to "sub-1", "session_id" to runtimeId, "status" to "queued"),
                "sub-1", runtimeId
            )
        )
    }

    @Test fun `receipt without echo validates like the webapp ws ack`() {
        assertTrue(
            TurnProtocol.validateSubmitReceipt(
                mapOf("status" to "queued", "turn_isolation" to true),
                "sub-1", runtimeId
            )
        )
    }

    @Test fun `receipt with mismatched echo fails`() {
        assertFalse(
            TurnProtocol.validateSubmitReceipt(
                mapOf("submission_id" to "other", "status" to "queued"),
                "sub-1", runtimeId
            )
        )
        assertFalse(
            TurnProtocol.validateSubmitReceipt(
                mapOf("admission_id" to "other", "status" to "queued"),
                "sub-1", runtimeId
            )
        )
    }

    @Test fun `receipt with mismatched session fails`() {
        assertFalse(
            TurnProtocol.validateSubmitReceipt(
                mapOf("submission_id" to "sub-1", "session_id" to "someone-else", "status" to "queued"),
                "sub-1", runtimeId
            )
        )
    }

    @Test fun `receipt with unknown status fails`() {
        assertFalse(
            TurnProtocol.validateSubmitReceipt(
                mapOf("submission_id" to "sub-1", "status" to "exploded"),
                "sub-1", runtimeId
            )
        )
    }

    // ------------------------------------------------------------ stamps + params

    @Test fun `model stamp only for the verified label`() {
        assertEquals("deepseek-v4-flash", TurnProtocol.resolveModelId("DeepSeek V4 · Flash"))
        assertNull(TurnProtocol.resolveModelId("DeepSeek V4.1"))
        assertNull(TurnProtocol.resolveModelId("Gemini Live"))
    }

    @Test fun `a pill label is never a model id`() {
        for (label in listOf("DeepSeek V4 · Flash", "DeepSeek V4.1", "Gemini Live")) {
            val id = TurnProtocol.resolveModelId(label)
            assertTrue(id == null || id != label)
        }
    }

    @Test fun `effort stamp maps the three pills`() {
        assertEquals("low", TurnProtocol.resolveEffortValue("Low"))
        assertEquals("medium", TurnProtocol.resolveEffortValue("Med"))
        assertEquals("high", TurnProtocol.resolveEffortValue("High"))
        assertNull(TurnProtocol.resolveEffortValue("Ultra"))
    }

    @Test fun `submit params never carry the local uuid as session_id`() {
        val params = TurnProtocol.buildSubmitParams(
            sessionId = runtimeId,
            submissionId = "sub-1",
            text = "hello",
            modelId = TurnProtocol.resolveModelId("DeepSeek V4 · Flash"),
            provider = null,
            reasoningEffort = TurnProtocol.resolveEffortValue("Med")
        )
        assertEquals(runtimeId, params["session_id"])
        assertFalse(params["session_id"] == localUuid)
        assertEquals("sub-1", params["submission_id"])
        assertEquals("hello", params["text"])
        assertEquals(true, params["selena_chat_surface"])
        assertEquals("deepseek-v4-flash", params["model"])
        assertEquals("medium", params["reasoning_effort"])
        assertFalse(params.containsKey("provider"))
    }

    @Test fun `submit params omit unpicked stamps`() {
        val params = TurnProtocol.buildSubmitParams(
            sessionId = runtimeId,
            submissionId = "sub-1",
            text = "hello",
            modelId = TurnProtocol.resolveModelId("Gemini Live"),
            provider = null,
            reasoningEffort = null
        )
        assertFalse(params.containsKey("model"))
        assertFalse(params.containsKey("reasoning_effort"))
        assertEquals(runtimeId, params["session_id"])
    }

    @Test fun `fresh submission ids are unique uuids`() {
        val a = TurnProtocol.freshSubmissionId()
        val b = TurnProtocol.freshSubmissionId()
        assertTrue(a != b)
        assertEquals(36, a.length)
    }
}
