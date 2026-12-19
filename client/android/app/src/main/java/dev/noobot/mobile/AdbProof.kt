/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile

import android.content.ContentProvider
import android.content.ContentValues
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle
import java.util.UUID
import java.util.concurrent.atomic.AtomicReference

class AdbProof : ContentProvider() {
    companion object {
        private const val SHELL_UID = 2000
        private val pending = AtomicReference<Pair<String, String>?>()

        internal fun verify(app: String, execute: (String) -> ShellResult) {
            val challenge = UUID.randomUUID().toString() to UUID.randomUUID().toString()
            check(pending.compareAndSet(null, challenge))
            try {
                val result = execute(
                    "/system/bin/content call --uri content://$app.adbproof --method verify --arg ${challenge.first}"
                )
                check(result.exitCode == 0 && pending.get() == null && result.stdout.contains(challenge.second))
            } finally {
                pending.compareAndSet(challenge, null)
            }
        }
    }

    override fun onCreate() = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        if (Binder.getCallingUid() != SHELL_UID) throw SecurityException("Local shell required")
        val challenge = pending.get() ?: return Bundle.EMPTY
        return if (method == "verify" && arg == challenge.first && pending.compareAndSet(challenge, null)) {
            Bundle().apply { putString("proof", challenge.second) }
        } else Bundle.EMPTY
    }

    override fun query(uri: Uri, projection: Array<out String>?, selection: String?,
        selectionArgs: Array<out String>?, sortOrder: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, selectionArgs: Array<out String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, selectionArgs: Array<out String>?) = 0
}
