package com.example.orbittv

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class TvDefaultEmeraldTest {
    @Test fun onlyStockEmeraldAndNeutralQualify() {
        for (theme in TvTheme.entries) for (mode in GlassAppearance.entries) {
            val colors = TvColorSettings(theme = theme)
            val material = GlassMaterial(mode = mode)
            assertEquals(theme == TvTheme.EMERALD && mode == GlassAppearance.NEUTRAL,
                colors.isDefaultEmerald(material))
            assertFalse(colors.copy(rgbEnabled = true).isDefaultEmerald(material))
            assertFalse(colors.copy(customAccent = theme.accent).isDefaultEmerald(material))
        }
    }
}
