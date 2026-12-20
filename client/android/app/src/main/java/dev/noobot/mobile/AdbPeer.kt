/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import java.security.MessageDigest
import java.security.cert.CertificateException
import java.security.cert.X509Certificate
import java.security.interfaces.RSAPublicKey
import javax.net.ssl.X509TrustManager

internal class AdbPeer(private val expected: ByteArray?) : X509TrustManager {
    @Volatile var observed: ByteArray? = null
        private set
    @Volatile var changed = false
        private set

    override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
    override fun checkClientTrusted(chain: Array<X509Certificate>, auth: String) {
        throw CertificateException("Client mode only")
    }
    override fun checkServerTrusted(chain: Array<X509Certificate>, auth: String) {
        val leaf = chain.firstOrNull() ?: throw CertificateException("Missing peer")
        leaf.checkValidity()
        val key = leaf.publicKey as? RSAPublicKey ?: throw CertificateException("Expected RSA")
        if (key.modulus.bitLength() < ADB_RSA_KEY_BITS) throw CertificateException("Weak key")
        val digest = MessageDigest.getInstance("SHA-256").digest(key.encoded)
        if (expected != null && !MessageDigest.isEqual(expected, digest)) {
            changed = true
            throw CertificateException("Peer changed")
        }
        observed = digest
    }
}
