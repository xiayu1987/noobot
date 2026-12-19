/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.os.Bundle
import java.security.KeyStore
import java.security.cert.CertificateException
import java.security.cert.X509Certificate

internal object IdentityCheck {
    @JvmStatic
    fun run(context: Context, result: Bundle) {
        check(context.packageName == "dev.noobot.mobile.securitytest")
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        check(!store.aliases().hasMoreElements())
        fun current() = store.getCertificate(store.aliases().toList().single()) as X509Certificate
        val transport = AdbTransport()
        try {
            transport.createIdentity()
            val old = current()
            val peer = AdbPeer(null)
            peer.checkServerTrusted(arrayOf(old), "RSA")
            val digest = checkNotNull(peer.observed)
            val pin = context.noBackupFilesDir.resolve("adb-peer-v2.sha256")
            check(!pin.exists())
            transport.persistPeer(context, digest)
            transport.persistPeer(context, digest)
            val changed = digest.copyOf().apply { this[0] = this[0].inc() }
            val overwrite = runCatching { transport.persistPeer(context, changed) }
            check(overwrite.exceptionOrNull() is IllegalStateException)
            check(AdbTransport.expectedPeer(context).contentEquals(digest))
            result.putBoolean("pinOverwriteRejected", true)
            AdbPeer(digest).checkServerTrusted(arrayOf(old), "RSA")
            result.putBoolean("matchingPeer", true)
            AdbTransport.forget(context)
            check(!AdbTransport.hasIdentity())
            transport.createIdentity()
            check(!pin.exists())
            result.putBoolean("pinRemoved", true)
            val fresh = current()
            check(!old.publicKey.encoded.contentEquals(fresh.publicKey.encoded))
            result.putBoolean("sameProcessRotation", true)
            val pinned = AdbPeer(digest)
            check(
                runCatching { pinned.checkServerTrusted(arrayOf(fresh), "RSA") }.exceptionOrNull()
                    is CertificateException
            )
            check(pinned.observed == null)
            result.putBoolean("changedPeerRejected", true)
        } finally {
            AdbTransport.forget(context)
            check(!AdbTransport.hasIdentity())
        }
    }
}
