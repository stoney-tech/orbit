package com.example.orbittv

internal class TvPressColors(private val selected: Boolean, private val original: Int) {
    fun resolve(defaultEmerald: Boolean): Int {
        if (!defaultEmerald) return original
        return (original and 0xff000000.toInt()) or (if (selected) 0x256354 else 0x2b4d44)
    }

    companion object {
        fun music(television: Boolean, automotive: Boolean, luminous: Boolean) =
            television && !automotive && luminous
    }
}
