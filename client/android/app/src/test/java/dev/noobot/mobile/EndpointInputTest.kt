/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import org.junit.Assert.assertEquals
import org.junit.Test

class EndpointInputTest {
    private val url = "https://api.example.test/v1"

    @Test fun repeatedPasteProducesOneAddress() {
        val raw = "$url\n$url\n$url"
        assertEquals(83, raw.length)
        assertEquals(url, endpointInput(raw))
        assertEquals(url, endpointInput(" $url\r\n\r\n$url \r"))
    }

    @Test fun neverSelectsOrJoinsDifferentInputs() {
        for (raw in listOf("$url\n${url}a", "$url\n/path", "https://\nexample.test", "${url}?a=1\n${url}?a=2")) {
            assertEquals(raw, endpointInput(raw))
        }
    }

    @Test fun keepsSingleLineEditsAndInvalidDuplicates() {
        for (raw in listOf("", "https:/", url, "$url?q=%0A", "ftp://a", "http://u@host", "http://a:99999")) {
            assertEquals(raw, endpointInput(raw))
        }
        for (raw in listOf("ftp://a", "http://u@host", "http://a:99999")) {
            assertEquals("$raw\n$raw", endpointInput("$raw\n$raw"))
        }
    }
}
