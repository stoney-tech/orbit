package com.example.orbittv

import android.os.Build
import java.io.ByteArrayOutputStream
import java.io.InputStream

internal fun InputStream.readUpTo(limit: Int): ByteArray {
    require(limit >= 0)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return readNBytes(limit)
    val buffer = ByteArray(minOf(limit, DEFAULT_BUFFER_SIZE))
    val output = ByteArrayOutputStream(buffer.size)
    var remaining = limit
    while (remaining > 0) {
        val chunk = minOf(remaining, buffer.size)
        val received = readUpTo(buffer, 0, chunk)
        output.write(buffer, 0, received)
        if (received < chunk) break
        remaining -= received
    }
    return output.toByteArray()
}

internal fun InputStream.readUpTo(buffer: ByteArray, offset: Int, length: Int): Int {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) return readNBytes(buffer, offset, length)
    if (offset < 0 || length < 0 || length > buffer.size - offset) throw IndexOutOfBoundsException()
    var received = 0
    while (received < length) {
        val count = read(buffer, offset + received, length - received)
        if (count < 0) break
        if (count == 0) {
            val next = read()
            if (next < 0) break
            buffer[offset + received] = next.toByte()
            received++
        } else {
            received += count
        }
    }
    return received
}
