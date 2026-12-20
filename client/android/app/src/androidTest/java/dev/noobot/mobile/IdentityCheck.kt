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
    private fun coldReply(context: Context, result: Bundle) {
        val pairing = context.getSharedPreferences("adb-pairing", Context.MODE_PRIVATE)
        check(pairing.edit().putString("nonce", "expired-test-request")
            .putLong("deadline", Long.MAX_VALUE).commit())
        synchronized(AdbSession) {
            AdbSession.connect(context, "123456", "expired-test-request")
            check(pairing.all.isEmpty())
            AdbSession.forget(context)
        }
        check(pairing.all.isEmpty())
        check(AdbSession.status.value == R.string.adb_forgotten)
        result.putBoolean("coldReplyConsumesPairing", true)
    }

    @JvmStatic
    fun run(context: Context, result: Bundle) {
        check(context.packageName == "dev.noobot.mobile.securitytest")
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        check(!store.aliases().hasMoreElements())
        coldReply(context, result)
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
            val invalid = runCatching { transport.persistPeer(context, byteArrayOf(1)) }
            check(invalid.exceptionOrNull() is IllegalArgumentException)
            check(AdbTransport.expectedPeer(context).contentEquals(digest))
            result.putBoolean("invalidPinRejected", true)
            val pinned = AdbPeer(digest)
            pinned.checkServerTrusted(arrayOf(old), "RSA")
            result.putBoolean("matchingPeer", true)
            reset(context, result, pin)
            transport.createIdentity()
            val fresh = current()
            check(!old.publicKey.encoded.contentEquals(fresh.publicKey.encoded))
            result.putBoolean("sameProcessRotation", true)
            val rejected = AdbPeer(digest)
            val failure = runCatching { rejected.checkServerTrusted(arrayOf(fresh), "RSA") }.exceptionOrNull()
            check(failure is CertificateException)
            check(rejected.changed)
            result.putBoolean("changedPeerRejected", true)
        } finally {
            AdbSession.forget(context)
            check(!AdbTransport.hasIdentity())
        }
    }

    private fun reset(context: Context, result: Bundle, pin: java.io.File) {
        val pairing = context.getSharedPreferences("adb-pairing", Context.MODE_PRIVATE)
        AdbSession.begin(context)
        check(AdbSession.status.value == R.string.adb_wait)
        val nonce = checkNotNull(pairing.getString("nonce", null))
        AdbSession.connect(context, "123456", "stale-request")
        check(AdbSession.status.value == R.string.adb_wait)
        check(pairing.getString("nonce", null) == nonce)
        result.putBoolean("staleReplyPreservesPairing", true)
        check(pairing.edit().putLong("deadline", 1L).commit())
        AdbSession.connect(context, "123456", nonce)
        check(pairing.all.isEmpty())
        check(AdbSession.status.value == R.string.adb_pair_error)
        check(AdbSession.sessionId().isEmpty())
        result.putBoolean("expiredPairingCleared", true)
        AdbSession.begin(context)
        val cancelledNonce = checkNotNull(pairing.getString("nonce", null))
        AdbSession.forget(context)
        check(!AdbTransport.hasIdentity())
        check(!AdbTransport.hasPeerPin(context))
        check(!pin.exists())
        check(pairing.all.isEmpty())
        check(AdbSession.sessionId().isEmpty())
        check(!AdbSession.isConnected())
        check(AdbSession.approvalMode.value == AdbApprovalMode.UNSELECTED)
        check(AdbSession.review.value == null)
        check(AdbSession.status.value == R.string.adb_forgotten)
        AdbSession.connect(context, "123456", cancelledNonce)
        check(AdbSession.status.value == R.string.adb_forgotten)
        check(AdbSession.sessionId().isEmpty())
        check(!AdbTransport.hasIdentity())
        result.putBoolean("resetCancelsPairing", true)
        result.putBoolean("stalePairingReplyRejected", true)
    }
}
