package com.selena.app

import com.selena.app.data.P2Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P2 settings slice — JVM unit tests for the pure logic (key registry,
 * §36 gating, masking, outbox params, result parsing). No Android, no network.
 * Mirrors TurnProtocolTest.kt: an `error` field is a failure, a denied key is
 * never sent, and a secret value is never rendered.
 */
class P2SettingsTest {

    private val runtimeId = "20261114_045000_abcdef12"

    // ------------------------------------------------------------ owned refs

    @Test fun `all 47 owned refs are registered`() {
        assertEquals(47, P2Settings.OWNED_REFS.size)
        for (ref in listOf(
            "R-03", "S-01", "S-02", "S-03", "S-04", "S-05", "S-06", "S-07",
            "S-08", "S-09", "S-10", "S-12", "S-14", "S-15", "S-16", "S-18",
            "S-19", "S-20", "S-32", "S-33", "S-34", "S-35", "S-36", "S-37",
            "S-38", "S-39", "S-40", "S-41", "S-42", "S-43", "S-44", "S-45",
            "S-46", "S-47", "S-48", "S-49", "S-50", "S-51", "S-58", "S-59",
            "S-60", "S-61", "S-62", "S-63", "S-72", "S-73", "S-74"
        )) {
            assertTrue("missing ref $ref", ref in P2Settings.OWNED_REFS)
        }
    }

    // ------------------------------------------------------------ key registry (config-subpages.ts)

    @Test fun `model main fields are the traced schema fields`() {
        val keys = P2Settings.FIELDS_BY_REF["S-01"]!!.map { it.key }
        assertTrue(keys.contains("model"))
        assertTrue(keys.contains("model_context_length"))
        assertTrue(keys.contains("agent.reasoning_effort"))
        assertTrue(keys.contains("agent.service_tier"))
    }

    @Test fun `chat behaviour fields are traced, not invented`() {
        val keys = P2Settings.FIELDS_BY_REF["S-32"]!!.map { it.key }
        assertEquals(listOf("display.personality", "timezone", "display.show_reasoning", "personality"), keys)
    }

    @Test fun `browser network fields are traced`() {
        val keys = P2Settings.FIELDS_BY_REF["S-41"]!!.map { it.key }
        assertEquals(listOf("browser.allow_private_urls", "browser.auto_local_for_private_urls"), keys)
    }

    @Test fun `terminal rows have no fields — honest gated state, no fake rows`() {
        assertTrue(P2Settings.FIELDS_BY_REF["S-35"]!!.isEmpty())
        assertTrue(P2Settings.FIELDS_BY_REF["S-50"]!!.isEmpty())
    }

    @Test fun `prefix keys are marked as prefixes, never expanded`() {
        assertTrue(P2Settings.isPrefixKey("memory."))
        assertTrue(P2Settings.isPrefixKey("security."))
        assertFalse(P2Settings.isPrefixKey("model"))
        val s42 = P2Settings.FIELDS_BY_REF["S-42"]!!
        assertEquals(listOf("memory."), s42.map { it.key })
    }

    // ------------------------------------------------------------ §36 gating (selena_isolation.py)

    @Test fun `normal-user set allowlist is exactly model fast reasoning yolo`() {
        assertEquals(setOf("model", "fast", "reasoning", "yolo"), P2Settings.NORMAL_USER_SET_KEYS)
    }

    @Test fun `normal-user get blocklist is full prompt profile`() {
        assertEquals(setOf("full", "prompt", "profile"), P2Settings.NORMAL_USER_GET_BLOCKED)
    }

    @Test fun `schema fields are not ws-writable for a normal user`() {
        val s48 = P2Settings.FIELDS_BY_REF["S-48"]!!
        assertTrue(s48.all { !it.wsWritable })
        val s42 = P2Settings.FIELDS_BY_REF["S-42"]!!
        assertTrue(s42.all { !it.wsWritable })
    }

    @Test fun `model is ws-writable but its schema neighbours are not`() {
        val s01 = P2Settings.FIELDS_BY_REF["S-01"]!!.associateBy { it.key }
        assertTrue(s01["model"]!!.wsWritable)
        assertFalse(s01["model_context_length"]!!.wsWritable)
        assertFalse(s01["agent.reasoning_effort"]!!.wsWritable)
        assertFalse(s01["agent.service_tier"]!!.wsWritable)
    }

    @Test fun `approvals mode is ws-readable but not ws-writable`() {
        val s37 = P2Settings.FIELDS_BY_REF["S-37"]!!.associateBy { it.key }
        assertTrue(s37["approvals.mode"]!!.wsReadable)
        assertFalse(s37["approvals.mode"]!!.wsWritable)
    }

    // ------------------------------------------------------------ config.set params (fail-closed)

    @Test fun `allowed key with a runtime session id builds session-scoped params`() {
        val params = P2Settings.buildConfigSetParams("model", "deepseek-v4-flash", runtimeId)
        assertEquals("model", params!!["key"])
        assertEquals("deepseek-v4-flash", params["value"])
        assertEquals(runtimeId, params["session_id"])
        assertFalse(params.containsKey("scope"))
    }

    @Test fun `denied key never builds params — never sent`() {
        assertNull(P2Settings.buildConfigSetParams("theme", "dark", runtimeId))
        assertNull(P2Settings.buildConfigSetParams("approvals.mode", "manual", runtimeId))
        assertNull(P2Settings.buildConfigSetParams("terminal.cwd", "/tmp", runtimeId))
        assertNull(P2Settings.buildConfigSetParams("voice.voice_chat_mode", "push", runtimeId))
        assertNull(P2Settings.buildConfigSetParams("agent.max_turns", "10", runtimeId))
    }

    @Test fun `allowed key without a runtime session id never builds params`() {
        assertNull(P2Settings.buildConfigSetParams("model", "deepseek-v4-flash", null))
        assertNull(P2Settings.buildConfigSetParams("model", "deepseek-v4-flash", ""))
        assertNull(P2Settings.buildConfigSetParams("reasoning", "high", null))
    }

    // ------------------------------------------------------------ masking

    @Test fun `mask is fixed — never the value, never its length`() {
        assertEquals("••••••••", P2Settings.maskSecret("s3cr3t-value"))
        assertEquals("••••••••", P2Settings.maskSecret("x"))
        assertEquals("••••••••", P2Settings.maskSecret(null))
        assertEquals(P2Settings.maskSecret("short"), P2Settings.maskSecret("a-much-longer-secret-value"))
    }

    @Test fun `secret key names are detected`() {
        assertTrue(P2Settings.isSecretKey("api_key"))
        assertTrue(P2Settings.isSecretKey("openai.api_key"))
        assertTrue(P2Settings.isSecretKey("db.password"))
        assertTrue(P2Settings.isSecretKey("auth.token"))
        assertTrue(P2Settings.isSecretKey("credential"))
        assertFalse(P2Settings.isSecretKey("model"))
        assertFalse(P2Settings.isSecretKey("theme"))
    }

    // ------------------------------------------------------------ result parsing

    @Test fun `session list keeps rows with an id, drops rows without one`() {
        val rows = P2Settings.parseSessions(
            mapOf(
                "sessions" to listOf(
                    mapOf("id" to "s1", "title" to "First", "archived" to false),
                    mapOf("session_id" to "s2", "title" to "Second"),
                    mapOf("title" to "No id at all"),
                    mapOf("id" to "  ", "title" to "Blank id")
                )
            )
        )
        assertEquals(listOf("s1", "s2"), rows.map { it.id })
        assertEquals("First", rows[0].title)
        assertFalse(rows[0].archived)
    }

    @Test fun `session list never invents an owner`() {
        val rows = P2Settings.parseSessions(mapOf("sessions" to listOf(mapOf("id" to "s1"))))
        assertEquals(1, rows.size)
        // The row carries no owner field at all: claims-filtering is the server's job.
        assertNull(rows[0].title)
    }

    @Test fun `plugins list parses rich and thin rows`() {
        val rich = P2Settings.parsePlugins(
            mapOf(
                "plugins" to listOf(
                    mapOf("key" to "kanban", "name" to "Kanban", "version" to "1.2", "enabled" to true, "description" to "Boards", "status" to "ok")
                )
            )
        )
        assertEquals(1, rich.size)
        assertEquals("kanban", rich[0].key)
        assertEquals("Kanban", rich[0].name)
        assertEquals("1.2", rich[0].version)
        assertTrue(rich[0].enabled)
        val thin = P2Settings.parsePlugins(
            mapOf("plugins" to listOf(mapOf("name" to "x", "version" to "?", "enabled" to false)))
        )
        assertEquals("x", thin[0].key)
        assertFalse(thin[0].enabled)
    }

    @Test fun `tools list parses toolsets with tool names`() {
        val rows = P2Settings.parseToolsets(
            mapOf(
                "toolsets" to listOf(
                    mapOf("name" to "files", "tools" to listOf(mapOf("name" to "read_file"), mapOf("name" to "write_file"))),
                    mapOf("name" to "empty", "tools" to emptyList<Any>())
                )
            )
        )
        assertEquals(listOf("files", "empty"), rows.map { it.name })
        assertEquals(listOf("read_file", "write_file"), rows[0].toolNames)
        assertTrue(rows[1].toolNames.isEmpty())
    }

    @Test fun `vault items drop any secret field that ever arrives`() {
        val items = P2Settings.parseVaultItems(
            mapOf(
                "items" to listOf(
                    mapOf(
                        "id" to "v1", "kind" to "login", "label" to "GitHub",
                        "origin" to "github.com", "identifier" to "user@example.com",
                        "backend" to "local",
                        "value" to "hunter2", "password" to "hunter2", "secret" to "hunter2"
                    )
                )
            )
        )
        assertEquals(1, items.size)
        assertEquals("v1", items[0].id)
        assertEquals("user@example.com", items[0].identifier)
        // VaultItem has no value/password/secret field at all — nothing to leak.
    }

    @Test fun `vault sources parse status rows`() {
        val sources = P2Settings.parseVaultSources(
            mapOf(
                "sources" to listOf(
                    mapOf("name" to "local", "display_name" to "Hermes vault", "enabled" to true, "needs_unlock" to false, "unlocked" to true, "installed" to true),
                    mapOf("name" to "1password", "display_name" to "1Password", "enabled" to false, "needs_unlock" to true, "unlocked" to false, "installed" to false)
                )
            )
        )
        assertEquals(listOf("local", "1password"), sources.map { it.name })
        assertTrue(sources[0].unlocked)
        assertFalse(sources[1].installed)
    }

    @Test fun `approvals parse pending rows`() {
        val rows = P2Settings.parseApprovals(
            mapOf(
                "approvals" to listOf(
                    mapOf("request_id" to "r1", "kind" to "shell", "summary" to "Run rm?"),
                    mapOf("id" to "r2", "type" to "file")
                )
            )
        )
        assertEquals(listOf("r1", "r2"), rows.map { it.requestId })
        assertEquals("Run rm?", rows[0].summary)
    }

    @Test fun `config value reads value, and model from the provider getter`() {
        assertEquals("dark", P2Settings.parseConfigValue(mapOf("value" to "dark"), "theme"))
        assertEquals("deepseek-v4-flash", P2Settings.parseConfigValue(mapOf("model" to "deepseek-v4-flash", "provider" to "deepseek"), "provider"))
        assertNull(P2Settings.parseConfigValue(mapOf("other" to 1), "theme"))
    }
}
