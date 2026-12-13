package com.example.orbittv

import java.security.MessageDigest

private const val hexDigits = "0123456789abcdef"

internal fun mediaKey(source: String): String {
    val digest = MessageDigest.getInstance("SHA-256").digest(source.toByteArray(Charsets.UTF_8))
    return buildString(digest.size * 2) {
        for (byte in digest) {
            val value = byte.toInt() and 0xff
            append(hexDigits[value ushr 4])
            append(hexDigits[value and 0x0f])
        }
    }
}

internal fun skipPosition(position: Long, duration: Long, offset: Long): Long {
    if (duration <= 0) return 0
    val current = position.coerceIn(0, duration)
    return current + offset.coerceIn(-current, duration - current)
}


internal fun <T> movedItem(items: List<T>, from: Int, to: Int): List<T> {
    if (from !in items.indices || to !in items.indices || from == to) return items
    return items.toMutableList().apply { add(to, removeAt(from)) }
}
