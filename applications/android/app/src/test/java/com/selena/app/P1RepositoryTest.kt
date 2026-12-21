package com.selena.app

import com.google.gson.JsonParser
import com.selena.app.data.P1Parsing
import com.selena.app.data.SelenaError
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P1 unit tests — pure parsing / state mapping / error mapping (same rule
 * as TurnProtocolTest: pure Kotlin + Gson, no Android, no network).
 * Every expectation below is pinned to a live-server shape quoted in
 * HermesApi.kt (dashboard routers in /usr/local/lib/hermes-agent).
 */
class P1RepositoryTest {

    // ------------------------------------------------------------ HTTP mapping

    @Test fun `401 maps to Auth`() {
        assertTrue(P1Parsing.mapHttpError(401, "GET /api/status") is SelenaError.Auth)
    }

    @Test fun `403 maps to honest admin-only Runtime, never a crash`() {
        val err = P1Parsing.mapHttpError(403, "GET /api/profiles")
        assertTrue(err is SelenaError.Runtime)
        // NOTE: the Arabic text is "للمشرف الأعلى" — the alef of the
        // definite article elides after the preposition ل, so the
        // substring without the leading alef is the correct check.
        assertTrue(err.hintAr.contains("مشرف الأعلى"))
    }

    @Test fun `403 is a typed AdminDenied, and the predicate is what the ViewModels branch on`() {
        val err403 = P1Parsing.mapHttpError(403, "GET /api/profiles")
        assertTrue(err403 is SelenaError.AdminDenied)
        assertTrue(P1Parsing.isAdminDenied(err403))
        assertTrue(P1Parsing.adminOnlyError() is SelenaError.AdminDenied)
        assertTrue(P1Parsing.isAdminDenied(P1Parsing.adminOnlyError()))
        assertFalse(P1Parsing.isAdminDenied(P1Parsing.mapHttpError(500, "GET /api/cron/jobs")))
        assertFalse(P1Parsing.isAdminDenied(SelenaError.Runtime("خطأ تنفيذ عادي")))
    }

    @Test fun `404 maps to Endpoint`() {
        assertTrue(P1Parsing.mapHttpError(404, "GET /api/logs") is SelenaError.Endpoint)
    }

    @Test fun `500 maps to Gateway`() {
        assertTrue(P1Parsing.mapHttpError(500, "GET /api/cron/jobs") is SelenaError.Gateway)
    }

    // ------------------------------------------------------------ cron state

    @Test fun `cron state labels are Arabic and derived from enabled`() {
        assertEquals("متوقفة", P1Parsing.cronStateAr("active", false))
        assertEquals("متوقفة", P1Parsing.cronStateAr("paused", true))
        assertEquals("اكتملت", P1Parsing.cronStateAr("completed", true))
        assertEquals("خطأ", P1Parsing.cronStateAr("error", true))
        assertEquals("تعمل الآن", P1Parsing.cronStateAr("running", true))
        assertEquals("مفعّلة", P1Parsing.cronStateAr("active", true))
    }

    // ------------------------------------------------------------ media parsing

    @Test fun `media list envelope parses pinned entry keys`() {
        val entries = P1Parsing.parseMediaList(
            """{"user":"u1","count":2,"entries":[
              {"name":"a.png","path":"/jail/a.png","size":1234,"mtime":1790000000.0,
               "mime_type":"image/png","kind":"image","source":"delivered",
               "download_url":"/api/files/download?path=%2Fjail%2Fa.png",
               "preview_url":"/api/media/proxy?x=1"},
              {"name":"b.pdf","path":"/jail/b.pdf","size":99,"mime_type":"application/pdf",
               "kind":"file","source":"jail"}
            ]}"""
        )
        assertEquals(2, entries.size)
        assertEquals("a.png", entries[0].name)
        assertEquals("image", entries[0].kind)
        assertEquals("delivered", entries[0].source)
        assertTrue(entries[0].isImage())
        assertEquals("/api/files/download?path=%2Fjail%2Fa.png", entries[0].downloadUrl)
        assertFalse(entries[1].isImage())
        assertNull(entries[1].previewUrl)
    }

    @Test fun `media list with missing entries is empty, never invented`() {
        assertTrue(P1Parsing.parseMediaList("""{"user":"u1","count":0}""").isEmpty())
        assertTrue(P1Parsing.parseMediaList(null).isEmpty())
        assertTrue(P1Parsing.parseMediaList("not json").isEmpty())
    }

    // ------------------------------------------------------------ model options

    @Test fun `model options tolerate the providers envelope`() {
        val root = JsonParser.parseString(
            """{"providers":[
              {"id":"deepseek","label":"DeepSeek","configured":true,
               "models":[{"id":"deepseek-chat","label":"DeepSeek Chat"},
                         {"id":"deepseek-reasoner"}]},
              {"id":"openai","models":[]}
            ]}"""
        ).asJsonObject
        val groups = P1Parsing.parseModelOptions(root)
        assertEquals(2, groups.size)
        assertEquals("deepseek", groups[0].providerId)
        assertEquals(2, groups[0].models.size)
        assertEquals("deepseek-chat", groups[0].models[0].modelId)
        assertEquals("DeepSeek Chat", groups[0].models[0].modelLabel)
        assertNull(groups[0].models[1].modelLabel)
        assertTrue(groups[0].models[0].configured == true)
        assertTrue(groups[1].models.isEmpty())
    }

    @Test fun `model options with no providers is empty`() {
        assertTrue(P1Parsing.parseModelOptions(null).isEmpty())
        assertTrue(
            P1Parsing.parseModelOptions(JsonParser.parseString("{}").asJsonObject).isEmpty()
        )
    }

    @Test fun `auxiliary slots parse tasks array`() {
        val root = JsonParser.parseString(
            """{"tasks":[
              {"task":"vision","label":"الرؤية","provider":"openai","model":"gpt-4o"},
              {"task":"title","provider":"","model":""}
            ],"main":{"provider":"deepseek","model":"deepseek-chat"}}"""
        ).asJsonObject
        val slots = P1Parsing.parseAuxiliary(root)
        assertEquals(2, slots.size)
        assertEquals("vision", slots[0].task)
        assertEquals("gpt-4o", slots[0].model)
        assertEquals("title", slots[1].task)
    }

    // ------------------------------------------------------------ projects tree

    @Test fun `projects tree reads tree array with nested children`() {
        val root = JsonParser.parseString(
            """{"tree":[
              {"name":"default","kind":"profile","children":[
                {"name":"selena","kind":"project","path":"/srv/selena"},
                {"name":"gym","kind":"project"}
              ]}
            ]}"""
        ).asJsonObject
        val nodes = P1Parsing.parseProjectsTree(root)
        assertEquals(1, nodes.size)
        assertEquals("default", nodes[0].name)
        assertEquals(2, nodes[0].children.size)
        assertEquals("/srv/selena", nodes[0].children[0].path)
    }

    @Test fun `projects tree with unknown envelope is empty`() {
        assertTrue(P1Parsing.parseProjectsTree(null).isEmpty())
        assertTrue(
            P1Parsing.parseProjectsTree(JsonParser.parseString("""{"other":1}""").asJsonObject).isEmpty()
        )
    }

    // ------------------------------------------------------------ cron runs

    @Test fun `cron runs accept a bare array and a wrapped envelope`() {
        val bare = P1Parsing.parseCronRuns(
            """[{"id":"cron_output:j1:latest","status":"ok","title":"نجح","preview":"done"}]"""
        )
        assertEquals(1, bare.size)
        assertEquals("ok", bare[0].status)
        val wrapped = P1Parsing.parseCronRuns(
            """{"runs":[{"id":"r2","status":"error","error":"boom"}]}"""
        )
        assertEquals(1, wrapped.size)
        assertEquals("boom", wrapped[0].error)
        assertTrue(P1Parsing.parseCronRuns(null).isEmpty())
        assertTrue(P1Parsing.parseCronRuns("garbage").isEmpty())
    }

    // ------------------------------------------------------------ credential pool

    @Test fun `credential pool surfaces provider and counts only, never secrets`() {
        val root = JsonParser.parseString(
            """{"providers":[
              {"provider":"openai","entries":[{"index":1,"label":"main"},{"index":2}]},
              {"provider":"deepseek","entries":[]}
            ]}"""
        ).asJsonObject
        val summaries = P1Parsing.parseCredentialPool(root)
        assertEquals(2, summaries.size)
        assertEquals("openai", summaries[0].provider)
        assertEquals(2, summaries[0].entryCount)
        assertEquals(listOf(1, 2), summaries[0].entryIndexes)
        assertEquals(0, summaries[1].entryCount)
    }

    // ------------------------------------------------------------ display helpers

    @Test fun `format helpers never invent a value`() {
        assertEquals("—", P1Parsing.formatTokens(null))
        assertEquals("300,000", P1Parsing.formatTokens(300_000))
        assertEquals("—", P1Parsing.formatBytes(null))
        assertEquals("512 بايت", P1Parsing.formatBytes(512))
        assertEquals("2.0 ك.ب", P1Parsing.formatBytes(2048))
        assertNull(P1Parsing.usageShare(100, null))
        assertNull(P1Parsing.usageShare(null, 300_000))
        assertEquals(0.5f, P1Parsing.usageShare(150_000, 300_000))
        assertEquals(1.0f, P1Parsing.usageShare(400_000, 300_000))
    }
}
