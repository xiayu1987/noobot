/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import java.io.ByteArrayInputStream
import java.io.DataInputStream
import java.io.EOFException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Test

class AdbTransportTest {
    private fun decode(vararg bytes: Int): ShellResult {
        val input = object : ByteArrayInputStream(ByteArray(bytes.size) { bytes[it].toByte() }) {
            override fun read(buffer: ByteArray, offset: Int, size: Int) = super.read(buffer, offset, minOf(size, 1))
        }
        return readShellResult(DataInputStream(input))
    }

    @Test fun fragmentedOutputAndNonzeroExit() {
        assertEquals(ShellResult(7, "ab", "c"), decode(1,2,0,0,0,97,98,2,1,0,0,0,99,3,1,0,0,0,7))
    }

    @Test fun emptySuccess() {
        assertEquals(ShellResult(0, "", ""), decode(3,1,0,0,0,0))
    }

    @Test fun truncatedStreamHasNoResult() {
        assertThrows(EOFException::class.java) { decode(1,2,0,0,0,97) }
        assertThrows(EOFException::class.java) { decode(2,1,0,0,0,98) }
    }

    @Test fun invalidOrOversizedFrames() {
        assertThrows(IllegalArgumentException::class.java) { decode(1,1,0,4,0) }
        assertThrows(IllegalArgumentException::class.java) { decode(3,0,0,0,0) }
        assertThrows(IllegalArgumentException::class.java) { decode(9,0,0,0,0) }
    }
}
