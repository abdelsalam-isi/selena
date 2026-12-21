package com.selena.app

import com.selena.app.data.P2DirectoryParsing
import com.selena.app.data.P2DirectoryRepository
import com.selena.app.data.SelenaError
import com.selena.app.network.TurnProtocol
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P2-directory unit tests — pure logic only (parsing, state mapping,
 * denial handling, cache+retry), following TurnProtocolTest.kt.
 * No Android, no network, no gateway. Method names are never asserted
 * from memory: the repo documents the traced contract; these tests pin
 * the parsing/mapping behaviour that the UI depends on.
 */
class P2DirectoryTest {

    // ------------------------------------------------------------ RPC errors

    @Test fun `4031 is a denial, not an error card`() {
        val err = TurnProtocol.RpcError(4031, "method not allowed")
        val failure = P2DirectoryParsing.rpcErrorToFailure(err, "groups.list")
        val denial = P2DirectoryParsing.denialOf(failure)
        assertEquals("groups.list", denial?.method)
        assertTrue(denial?.reasonAr?.contains("method not allowed") == true)
    }

    @Test fun `4031 connectors unavailable maps to denial`() {
        val err = TurnProtocol.RpcError(4031, "Connectors are not available.")
        val denial = P2DirectoryParsing.denialOf(P2DirectoryParsing.rpcErrorToFailure(err, "connectors.list"))
        assertEquals("connectors.list", denial?.method)
    }

    @Test fun `401 maps to auth, 4402 to billing, other codes to gateway`() {
        assertTrue(P2DirectoryParsing.rpcErrorToFailure(TurnProtocol.RpcError(401, "x"), "session.list") is SelenaError.Auth)
        assertTrue(P2DirectoryParsing.rpcErrorToFailure(TurnProtocol.RpcError(4402, "x"), "prompt.submit") is SelenaError.Billing)
        assertTrue(P2DirectoryParsing.rpcErrorToFailure(TurnProtocol.RpcError(5006, "boom"), "session.list") is SelenaError.Gateway)
    }

    @Test fun `non-denial error has no denial`() {
        assertNull(P2DirectoryParsing.denialOf(SelenaError.Gateway("boom")))
        assertNull(P2DirectoryParsing.denialOf(SelenaError.Auth()))
    }

    @Test fun `rpc error field is a failure never a success`() {
        val out = TurnProtocol.parseRpcResponse(
            """{"jsonrpc":"2.0","id":1,"error":{"code":4031,"message":"method not allowed"}}"""
        )
        assertTrue(out is TurnProtocol.RpcOutcome.Err)
        assertEquals(4031, (out as TurnProtocol.RpcOutcome.Err).error.code)
    }

    // ------------------------------------------------------------ Parsing

    @Test fun `profiles list parses roster rows`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"profiles":[{"name":"selena","display_name":"Selena","description":"main","model":"deepseek-v4-flash","skill_count":12},{"name":"helper","skill_count":0}]}}"""
        )
        val rows = P2DirectoryParsing.parseProfiles(result)
        assertEquals(2, rows.size)
        assertEquals("Selena", rows[0].displayName)
        assertEquals(12, rows[0].skillCount)
        assertEquals("helper", rows[1].name)
        assertNull(rows[1].displayName)
    }

    @Test fun `profiles list with no profiles key is empty, never invented`() {
        assertTrue(P2DirectoryParsing.parseProfiles(emptyMap()).isEmpty())
        assertTrue(P2DirectoryParsing.parseProfiles(mapOf("profiles" to emptyList<Any>())).isEmpty())
    }

    @Test fun `sessions parse claims-filtered rows`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"sessions":[{"id":"s1","title":"hello","started_at":1000},{"session_id":"s2","title":""}]}}"""
        )
        val rows = P2DirectoryParsing.parseSessions(result)
        assertEquals(2, rows.size)
        assertEquals("s1", rows[0].id)
        assertEquals(1000L, rows[0].startedAt)
        assertEquals("s2", rows[1].id)
    }

    @Test fun `toolsets parse with and without tools`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"toolsets":[{"name":"files","description":"fs","tools":[{"name":"read_file","description":"read"}]},{"name":"empty","description":"none"}]}}"""
        )
        val withTools = P2DirectoryParsing.parseToolsets(result, withTools = true)
        assertEquals(2, withTools.size)
        assertEquals("read_file", withTools[0].name)
        assertEquals("files", withTools[0].toolset)
        assertEquals("empty", withTools[1].name)
        val sets = P2DirectoryParsing.parseToolsets(result, withTools = false)
        assertEquals(2, sets.size)
        assertNull(sets[0].toolset)
    }

    @Test fun `skills parse rows, missing key is empty`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"skills":[{"name":"git","description":"git help","installed":true}]}}"""
        )
        val rows = P2DirectoryParsing.parseSkills(result)
        assertEquals(1, rows.size)
        assertEquals("git", rows[0].name)
        assertEquals(true, rows[0].installed)
        assertTrue(P2DirectoryParsing.parseSkills(emptyMap()).isEmpty())
    }

    @Test fun `groups parse member count from list or scalar`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"groups":[{"id":"g1","name":"team","members":["a","b"]},{"id":"g2","name":"solo","member_count":1}]}}"""
        )
        val rows = P2DirectoryParsing.parseGroups(result)
        assertEquals(2, rows.size)
        assertEquals(2, rows[0].memberCount)
        assertEquals(1, rows[1].memberCount)
    }

    @Test fun `mcp servers and connectors parse`() {
        val mcp = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"servers":[{"name":"gh","transport":"stdio","enabled":true}]}}"""
        )
        assertEquals("gh", P2DirectoryParsing.parseMcpServers(mcp)[0].name)
        val conn = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"connectors":[{"name":"telegram","status":"connected"}]}}"""
        )
        assertEquals("connected", P2DirectoryParsing.parseConnectors(conn)[0].status)
    }

    @Test fun `subagent list keeps only own-session rows as given`() {
        val result = P2DirectoryParsing.parseResultJson(
            """{"jsonrpc":"2.0","id":1,"result":{"subagents":[{"id":"a1","owner_session_id":"s1"}],"delegations":[]}}"""
        )
        val list = P2DirectoryParsing.parseSubagents(result)
        assertEquals(1, list.subagents.size)
        assertTrue(list.delegations.isEmpty())
    }

    @Test fun `malformed result json is empty, never a crash`() {
        assertTrue(P2DirectoryParsing.parseResultJson("not json {").isEmpty())
        assertTrue(P2DirectoryParsing.parseResultJson("""{"jsonrpc":"2.0","id":1}""").isEmpty())
    }

    // ------------------------------------------------------------ State mapping

    @Test fun `roster refresh failure keeps cached rows`() {
        val cached = listOf(P2DirectoryParsing.BotProfile("selena", "Selena", null, null, 3))
        val kept = P2DirectoryParsing.rosterAfterRefresh(cached, Result.failure(SelenaError.Gateway("timeout after 30000ms")))
        assertEquals(cached, kept)
        val fresh = P2DirectoryParsing.rosterAfterRefresh(
            cached,
            Result.success(listOf(P2DirectoryParsing.BotProfile("helper", null, null, null, 0)))
        )
        assertEquals("helper", fresh[0].name)
    }

    @Test fun `generation tree groups by owner session`() {
        val subs = listOf(
            mapOf<String, Any?>("id" to "a1", "owner_session_id" to "s1"),
            mapOf<String, Any?>("id" to "a2", "owner_session_id" to "s1"),
            mapOf<String, Any?>("id" to "a3", "owner_session_id" to "s2")
        )
        val tree = P2DirectoryParsing.generationTree(subs)
        assertEquals(2, tree["s1"]?.size)
        assertEquals(1, tree["s2"]?.size)
    }

    @Test fun `mention completions match prefix, cached roster only`() {
        val roster = listOf(
            P2DirectoryParsing.BotProfile("selena", "Selena", null, null, 1),
            P2DirectoryParsing.BotProfile("helper-bot", "Helper", null, null, 0),
            P2DirectoryParsing.BotProfile("selena-2", "Selena Two", null, null, 0)
        )
        assertEquals(2, P2DirectoryParsing.mentionCompletions(roster, "sel").size)
        assertEquals(1, P2DirectoryParsing.mentionCompletions(roster, "help").size)
        assertEquals(3, P2DirectoryParsing.mentionCompletions(roster, "").size)
        assertTrue(P2DirectoryParsing.mentionCompletions(roster, "zzz").isEmpty())
    }

    @Test fun `delete bot has no rpc - honest bridge gap`() {
        val gap = P2DirectoryRepository(
            gateway = { null },
            isSuperAdminFlow = kotlinx.coroutines.flow.flowOf(false)
        ).deleteBotUnsupported()
        assertEquals("B-10", gap.ref)
    }
}
