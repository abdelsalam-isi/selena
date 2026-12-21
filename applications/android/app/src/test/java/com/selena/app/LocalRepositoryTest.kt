package com.selena.app

import com.selena.app.data.LocalLogic
import com.selena.app.data.local.FileMetaEntity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * P3-local + P4-blocked slice — JVM unit tests for the pure logic in
 * LocalLogic (palette index, artifact filters, settings mapping, pet table,
 * shortcut defaults, hidden-ref rules). No Android, no network, no Room —
 * following TurnProtocolTest.kt.
 *
 * The rule under test throughout: nothing hidden or blocked is ever faked —
 * kanban never appears in the palette, artifact filters only ever narrow
 * real local rows, and owner-gated rows expose their gate, not content.
 */
class LocalRepositoryTest {

    private fun file(id: String, name: String, kind: String) =
        FileMetaEntity(id = id, name = name, kind = kind, sizeBytes = null, updatedAt = 0L)

    // ------------------------------------------------------------ kanban hide

    @Test fun `hidden refs are exactly R-22 K-01 K-02`() {
        assertEquals(setOf("R-22", "K-01", "K-02"), LocalLogic.HIDDEN_REFS)
        assertTrue(LocalLogic.isHiddenRef("R-22"))
        assertTrue(LocalLogic.isHiddenRef("K-01"))
        assertTrue(LocalLogic.isHiddenRef("K-02"))
        assertFalse(LocalLogic.isHiddenRef("R-20"))
        assertFalse(LocalLogic.isHiddenRef("C-07"))
        assertFalse(LocalLogic.isHiddenRef("S-71"))
    }

    @Test fun `palette search for kanban returns nothing`() {
        assertTrue(LocalLogic.paletteSearch("كانبان").isEmpty())
        assertTrue(LocalLogic.paletteSearch("kanban").isEmpty())
        assertTrue(LocalLogic.paletteSearch("K-01").isEmpty())
        assertTrue(LocalLogic.paletteSearch("K-02").isEmpty())
        assertTrue(LocalLogic.paletteSearch("R-22").isEmpty())
        assertTrue(LocalLogic.paletteSearch("لوحات").isEmpty())
        assertTrue(LocalLogic.paletteSearch("مهمة").none { it.ref == "K-02" })
    }

    @Test fun `palette search for board word returns real rows but no kanban`() {
        val results = LocalLogic.paletteSearch("لوحة")
        assertTrue(results.isNotEmpty())
        assertTrue(results.none { it.ref in LocalLogic.HIDDEN_REFS })
        // The real "لوحة" rows: session files pane + bot routines pane.
        assertTrue(results.any { it.ref == "C-08" })
        assertTrue(results.any { it.ref == "B-15" })
    }

    @Test fun `palette blank query returns everything except hidden refs`() {
        val results = LocalLogic.paletteSearch("")
        assertTrue(results.none { it.ref in LocalLogic.HIDDEN_REFS })
        assertTrue(results.any { it.ref == "R-01" })
        assertTrue(results.any { it.ref == "C-07" })
        assertTrue(results.any { it.ref == "S-71" })
        assertTrue(results.any { it.ref == "C-09" })
        assertTrue(results.any { it.ref == "R-20" })
    }

    @Test fun `palette search finds normal rows by name alias and ref`() {
        assertTrue(LocalLogic.paletteSearch("المحادثة").any { it.ref == "R-01" })
        assertTrue(LocalLogic.paletteSearch("ستارماب").any { it.ref == "R-14" })
        assertTrue(LocalLogic.paletteSearch("بوت جديد").any { it.ref == "B-06" })
        assertTrue(LocalLogic.paletteSearch("S-22").any { it.ref == "S-22" })
        assertTrue(LocalLogic.paletteSearch("s-22").any { it.ref == "S-22" })
    }

    @Test fun `palette visible predicate is the negation of hidden`() {
        assertFalse(LocalLogic.isPaletteVisible("R-22"))
        assertTrue(LocalLogic.isPaletteVisible("R-01"))
        assertTrue(LocalLogic.isPaletteVisible("S-52"))
    }

    // ------------------------------------------------------------ artifact filters

    @Test fun `artifact ref maps to the right filter`() {
        assertEquals(LocalLogic.ArtifactKind.IMAGE, LocalLogic.artifactFilterForRef("A-01"))
        assertEquals(LocalLogic.ArtifactKind.FILE, LocalLogic.artifactFilterForRef("A-02"))
        assertEquals(LocalLogic.ArtifactKind.LINK, LocalLogic.artifactFilterForRef("A-03"))
        assertNull(LocalLogic.artifactFilterForRef("R-08"))
    }

    @Test fun `artifact kind follows stored kind first`() {
        assertEquals(LocalLogic.ArtifactKind.IMAGE, LocalLogic.artifactKindOf("image", "report.pdf"))
        assertEquals(LocalLogic.ArtifactKind.LINK, LocalLogic.artifactKindOf("link", "notes.txt"))
        assertEquals(LocalLogic.ArtifactKind.LINK, LocalLogic.artifactKindOf("link", "photo.png"))
    }

    @Test fun `artifact kind inferred from name when stored kind is generic`() {
        assertEquals(LocalLogic.ArtifactKind.IMAGE, LocalLogic.artifactKindOf("file", "photo.PNG"))
        assertEquals(LocalLogic.ArtifactKind.IMAGE, LocalLogic.artifactKindOf(null, "shot.webp"))
        assertEquals(LocalLogic.ArtifactKind.LINK, LocalLogic.artifactKindOf("file", "https://example.com/x"))
        assertEquals(LocalLogic.ArtifactKind.FILE, LocalLogic.artifactKindOf("file", "doc.pdf"))
        assertEquals(LocalLogic.ArtifactKind.FILE, LocalLogic.artifactKindOf("", "archive.zip"))
    }

    @Test fun `filter narrows real rows and never invents any`() {
        val rows = listOf(
            file("1", "a.png", "image"),
            file("2", "b.pdf", "file"),
            file("3", "https://example.com", "link"),
            file("4", "c.jpg", "file")
        )
        val images = LocalLogic.filterArtifacts(rows, LocalLogic.ArtifactKind.IMAGE)
        assertEquals(listOf("1", "4"), images.map { it.id })
        val files = LocalLogic.filterArtifacts(rows, LocalLogic.ArtifactKind.FILE)
        assertEquals(listOf("2"), files.map { it.id })
        val links = LocalLogic.filterArtifacts(rows, LocalLogic.ArtifactKind.LINK)
        assertEquals(listOf("3"), links.map { it.id })
        assertEquals(rows, LocalLogic.filterArtifacts(rows, null))
        assertTrue(LocalLogic.filterArtifacts(emptyList(), LocalLogic.ArtifactKind.IMAGE).isEmpty())
    }

    // ------------------------------------------------------------ appearance mapping

    @Test fun `theme mode parse defaults to system on unknown`() {
        assertEquals(LocalLogic.ThemeMode.DARK, LocalLogic.parseThemeMode("dark"))
        assertEquals(LocalLogic.ThemeMode.LIGHT, LocalLogic.parseThemeMode("light"))
        assertEquals(LocalLogic.ThemeMode.SYSTEM, LocalLogic.parseThemeMode("system"))
        assertEquals(LocalLogic.ThemeMode.SYSTEM, LocalLogic.parseThemeMode(null))
        assertEquals(LocalLogic.ThemeMode.SYSTEM, LocalLogic.parseThemeMode("nope"))
    }

    @Test fun `font scale parse defaults to medium on unknown`() {
        assertEquals(LocalLogic.FontScale.SMALL, LocalLogic.parseFontScale("small"))
        assertEquals(LocalLogic.FontScale.LARGE, LocalLogic.parseFontScale("large"))
        assertEquals(LocalLogic.FontScale.MEDIUM, LocalLogic.parseFontScale(null))
        assertEquals(LocalLogic.FontScale.MEDIUM, LocalLogic.parseFontScale("huge"))
    }

    @Test fun `font scale factors order small medium large`() {
        assertTrue(LocalLogic.FontScale.SMALL.factor < LocalLogic.FontScale.MEDIUM.factor)
        assertTrue(LocalLogic.FontScale.MEDIUM.factor < LocalLogic.FontScale.LARGE.factor)
        assertEquals(1.0f, LocalLogic.FontScale.MEDIUM.factor, 0.0f)
    }

    @Test fun `default appearance is dark bundled theme with pet on`() {
        val d = LocalLogic.DEFAULT_APPEARANCE
        assertEquals("سيلينا", d.themeName)
        assertEquals(LocalLogic.ThemeMode.DARK, d.themeMode)
        assertEquals(LocalLogic.FontScale.MEDIUM, d.chatFontScale)
        assertTrue(d.petEnabled)
        assertEquals("IDLE", d.petMoodId)
    }

    // ------------------------------------------------------------ pet moods

    @Test fun `pet mood table is 14 moods over 13 distinct mp4 files`() {
        assertEquals(14, LocalLogic.PET_MOODS.size)
        assertEquals(13, LocalLogic.PET_MOOD_FILES.size)
        assertTrue(LocalLogic.PET_MOOD_FILES.all { it.endsWith(".mp4") })
        assertTrue(LocalLogic.PET_MOOD_FILES.distinct().size == LocalLogic.PET_MOOD_FILES.size)
    }

    @Test fun `speaking reuses working mp4 and eating-cake is not bundled`() {
        val speaking = LocalLogic.petMoodById("SPEAKING")
        assertEquals("working.mp4", speaking?.assetFile)
        assertFalse(LocalLogic.PET_MOOD_FILES.contains(LocalLogic.PET_MISSING_ASSET))
        assertEquals("eating-cake.mp4", LocalLogic.PET_MISSING_ASSET)
    }

    @Test fun `pet mood ids match the RobotMood enum names`() {
        val expected = setOf(
            "THINKING", "WORKING", "WAITING", "SPEAKING", "HAPPY", "ERROR",
            "IDLE", "ANGRY", "DRINKING_COFFEE", "TONGUE_OUT", "LAUGHING",
            "PROUD", "WORRIED", "WAVING"
        )
        assertEquals(expected, LocalLogic.PET_MOODS.map { it.id }.toSet())
        assertNull(LocalLogic.petMoodById("NOPE"))
        assertEquals("idle.mp4", LocalLogic.petMoodById("IDLE")?.assetFile)
    }

    // ------------------------------------------------------------ shortcuts

    @Test fun `shortcut defaults match the webapp actions file`() {
        val byId = LocalLogic.DEFAULT_SHORTCUTS.associateBy { it.id }
        assertEquals(listOf("mod+k", "mod+p"), byId.getValue("nav.commandPalette").defaults)
        assertEquals(listOf("mod+."), byId.getValue("nav.commandCenter").defaults)
        assertEquals(listOf("mod+,"), byId.getValue("nav.settings").defaults)
        assertEquals(listOf("/", "enter"), byId.getValue("composer.focus").defaults)
        assertEquals(listOf("mod+shift+m"), byId.getValue("composer.modelPicker").defaults)
        assertEquals(listOf("mod+b"), byId.getValue("view.toggleSidebar").defaults)
        assertEquals(listOf("mod+shift+h"), byId.getValue("view.toggleHud").defaults)
        assertEquals(listOf("shift+x"), byId.getValue("appearance.toggleMode").defaults)
        assertEquals(listOf("mod+/"), byId.getValue("keybinds.openPanel").defaults)
        assertEquals(listOf("ctrl+`"), byId.getValue("view.showTerminal").defaults)
    }

    @Test fun `desktop-only shortcuts are marked not applying on android`() {
        val byId = LocalLogic.DEFAULT_SHORTCUTS.associateBy { it.id }
        assertFalse(byId.getValue("view.toggleHud").androidApplies)
        assertFalse(byId.getValue("view.showTerminal").androidApplies)
        assertFalse(byId.getValue("view.toggleSidebar").androidApplies)
        assertTrue(byId.getValue("view.toggleHud").androidNoteAr?.isNotBlank() == true)
        assertTrue(byId.getValue("nav.commandPalette").androidApplies)
        assertTrue(byId.getValue("appearance.toggleMode").androidApplies)
    }

    @Test fun `shortcut override encode decode round-trips and corrupt input is empty`() {
        val overrides = mapOf("nav.commandPalette" to listOf("ctrl+alt+k"), "view.toggleHud" to emptyList())
        val raw = LocalLogic.encodeShortcutOverrides(overrides)
        assertEquals(overrides, LocalLogic.decodeShortcutOverrides(raw))
        assertEquals(emptyMap<String, List<String>>(), LocalLogic.decodeShortcutOverrides("garbage {"))
        assertEquals(emptyMap<String, List<String>>(), LocalLogic.decodeShortcutOverrides(null))
        assertEquals(emptyMap<String, List<String>>(), LocalLogic.decodeShortcutOverrides(""))
    }

    @Test fun `effective binding prefers override and falls back to default`() {
        val overrides = mapOf("nav.commandPalette" to listOf("ctrl+alt+k"))
        assertEquals(
            listOf("ctrl+alt+k"),
            LocalLogic.effectiveBinding("nav.commandPalette", overrides)
        )
        assertEquals(
            listOf("mod+,"),
            LocalLogic.effectiveBinding("nav.settings", overrides)
        )
        // Cleared binding stays cleared, never falls back to the default.
        assertEquals(
            emptyList<String>(),
            LocalLogic.effectiveBinding("nav.commandPalette", mapOf("nav.commandPalette" to emptyList()))
        )
        assertEquals(emptyList<String>(), LocalLogic.effectiveBinding("unknown.action", emptyMap()))
    }

    // ------------------------------------------------------------ P4 honest states

    @Test fun `gateway host-only rows carry their real alternative`() {
        val conn = LocalLogic.gatewayHostOnlyForRef("S-52")
        assertEquals("S-12", conn?.alternativeRef)
        val devices = LocalLogic.gatewayHostOnlyForRef("S-53")
        assertNull(devices?.alternativeRef)
        assertTrue(devices?.alternativeAr?.contains("لا بديل") == true)
        val updates = LocalLogic.gatewayHostOnlyForRef("S-54")
        assertEquals("S-64", updates?.alternativeRef)
        assertNull(LocalLogic.gatewayHostOnlyForRef("S-51"))
    }

    @Test fun `owner gates exist for S-71 and C-09 and nothing else`() {
        val local = LocalLogic.ownerGateForRef("S-71")
        assertTrue(local?.bodyAr?.contains("قرار") == true)
        val onboarding = LocalLogic.ownerGateForRef("C-09")
        assertTrue(onboarding?.bodyAr?.isNotBlank() == true)
        assertNull(LocalLogic.ownerGateForRef("S-70"))
        assertNull(LocalLogic.ownerGateForRef("R-20"))
    }

    @Test fun `update channel default is stable`() {
        assertEquals("stable", LocalLogic.UPDATE_CHANNEL_DEFAULT)
    }
}
