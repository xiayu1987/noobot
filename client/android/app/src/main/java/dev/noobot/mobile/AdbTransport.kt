/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.Context
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import io.github.muntashirakon.adb.AbsAdbConnectionManager
import io.github.muntashirakon.adb.android.AdbMdns
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.IOException
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.cert.Certificate
import java.util.concurrent.ArrayBlockingQueue
import java.util.concurrent.TimeUnit

internal const val ADB_RSA_KEY_BITS = 2048
private const val PEER_DIGEST_BYTES = 32
private const val CONNECTION_TIMEOUT_SECONDS = 10L
private const val DISCOVERY_TIMEOUT_SECONDS = 15L
private const val MAX_TCP_PORT = 65535
private const val SHELL_BUFFER_BYTES = 8192
private const val SHELL_OUTPUT_LIMIT_BYTES = 262144
private const val SHELL_EXIT_PACKET = 3

internal class AdbTransport : AbsAdbConnectionManager() {
    companion object {
        private const val LEGACY_ALIAS = "noobot-wireless-debugging"
        private const val ALIAS = "$LEGACY_ALIAS-v2"

        private fun store() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

        fun hasIdentity() = store().containsAlias(ALIAS)

        private fun pin(context: Context) =
            android.util.AtomicFile(context.noBackupFilesDir.resolve("adb-peer-v2.sha256"))

        fun hasPeerPin(context: Context) =
            pin(context).baseFile.isFile && pin(context).readFully().size == PEER_DIGEST_BYTES

        fun expectedPeer(context: Context) =
            pin(context).readFully().also { check(it.size == PEER_DIGEST_BYTES) }

        @Synchronized
        fun forget(context: Context) {
            pin(context).delete()
            android.util.AtomicFile(context.noBackupFilesDir.resolve("adb-peer.sha256")).delete()
            check(!pin(context).baseFile.exists())
            store().apply {
                deleteEntry(ALIAS)
                if (containsAlias(LEGACY_ALIAS)) deleteEntry(LEGACY_ALIAS)
                check(!containsAlias(ALIAS) && !containsAlias(LEGACY_ALIAS))
            }
        }
    }

    init {
        setApi(Build.VERSION.SDK_INT)
        setTimeout(CONNECTION_TIMEOUT_SECONDS, TimeUnit.SECONDS)
        setThrowOnUnauthorised(true)
    }

    override fun getPrivateKey() = store().getKey(ALIAS, null) as PrivateKey

    override fun getCertificate(): Certificate = store().getCertificate(ALIAS)

    private lateinit var pairingName: String
    override fun getDeviceName() = pairingName

    private lateinit var peer: AdbPeer

    override fun peerTrust() = peer

    internal fun persistPeer(context: Context, digest: ByteArray) {
        require(digest.size == PEER_DIGEST_BYTES)
        val file = pin(context)
        val output = file.startWrite()
        try {
            output.write(digest)
            file.finishWrite(output)
        } catch (error: IOException) {
            file.failWrite(output)
            throw error
        }
        check(file.readFully().contentEquals(digest))
    }

    private fun discover(context: Context, type: String): Int {
        val ports = ArrayBlockingQueue<Int>(1)
        val discovery =
            AdbMdns(context, type) { _, port -> if (port in 1..MAX_TCP_PORT) ports.offer(port) }
        discovery.start()
        try {
            return checkNotNull(ports.poll(DISCOVERY_TIMEOUT_SECONDS, TimeUnit.SECONDS))
        } finally {
            discovery.stop()
        }
    }

    var failureMessage = R.string.adb_failed
        private set

    fun open(context: Context, code: String?, current: () -> Boolean) {
        pairingName = if (context.packageName == "dev.noobot.mobile") "Noobot" else context.packageName
        if (code != null) {
            failureMessage = R.string.adb_pair_discovery
            val port = discover(context, AdbMdns.SERVICE_TYPE_TLS_PAIRING)
            failureMessage = R.string.adb_identity_error
            synchronized(AdbSession) {
                check(current())
                if (!hasIdentity()) createIdentity()
            }
            peer = AdbPeer(null)
            failureMessage = R.string.adb_pair_error
            check(pair("127.0.0.1", port, code))
            checkNotNull(peer.observed)
        }
        failureMessage = R.string.adb_identity_error
        check(current() && hasIdentity())
        failureMessage = R.string.adb_verify_peer
        peer = AdbPeer(if (code != null) null else expectedPeer(context))
        failureMessage = R.string.adb_connect_discovery
        val port = discover(context, AdbMdns.SERVICE_TYPE_TLS_CONNECT)
        failureMessage = R.string.adb_verify_peer
        val connected = try {
            connect("127.0.0.1", port)
        } finally {
            if (peer.changed) failureMessage = R.string.adb_peer_changed
        }
        if (!connected || peer.observed == null || !current()) {
            check(false)
        }
        failureMessage = R.string.adb_probe_error
        AdbProof.verify(context.packageName, ::runShell)
        synchronized(AdbSession) {
            check(current())
            if (code != null) persistPeer(context, checkNotNull(peer.observed))
        }
    }

    internal fun createIdentity() {
        check(!hasIdentity())
        val generator =
            KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_RSA, "AndroidKeyStore")
        generator.initialize(
            KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
                .setKeySize(ADB_RSA_KEY_BITS)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setDigests(
                    KeyProperties.DIGEST_NONE,
                    KeyProperties.DIGEST_SHA256,
                    KeyProperties.DIGEST_SHA384,
                    KeyProperties.DIGEST_SHA512,
                )
                .setSignaturePaddings(
                    KeyProperties.SIGNATURE_PADDING_RSA_PKCS1,
                    KeyProperties.SIGNATURE_PADDING_RSA_PSS,
                )
                .build()
        )
        generator.generateKeyPair()
    }

    fun runShell(command: String) =
        openStream("shell,v2,raw:$command").use { stream ->
            readShellResult(DataInputStream(stream.openInputStream()))
        }
}

internal data class ShellResult(val exitCode: Int, val stdout: String, val stderr: String)

internal fun readShellResult(input: DataInputStream): ShellResult {
    val out = ByteArrayOutputStream()
    val err = ByteArrayOutputStream()
    val buffer = ByteArray(SHELL_BUFFER_BYTES)
    var remaining = SHELL_OUTPUT_LIMIT_BYTES
    while (true) {
        val type = input.readUnsignedByte()
        var length = Integer.reverseBytes(input.readInt())
        if (type == SHELL_EXIT_PACKET) {
            require(length == 1)
            return ShellResult(
                input.readUnsignedByte(),
                out.toString("UTF-8"),
                err.toString("UTF-8"),
            )
        }
        require(type == 1 || type == 2)
        require(length in 0..remaining)
        remaining -= length
        val sink = if (type == 1) out else err
        while (length > 0) {
            val count = minOf(buffer.size, length)
            input.readFully(buffer, 0, count)
            sink.write(buffer, 0, count)
            length -= count
        }
    }
}
