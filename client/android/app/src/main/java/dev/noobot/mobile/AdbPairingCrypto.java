/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package dev.noobot.mobile;

public final class AdbPairingCrypto {
    static { System.loadLibrary("noobot_adb_pairing"); }

    private final boolean alice;
    private final byte[] local;
    private final byte[] peer;
    private boolean started;
    private long handle;

    public AdbPairingCrypto(boolean alice, byte[] local, byte[] peer) {
        this.alice = alice;
        this.local = local;
        this.peer = peer;
    }

    public synchronized byte[] generateMessage(byte[] password) {
        if (started) throw new IllegalStateException("Pairing already started or closed");
        started = true;
        byte[] message = new byte[32];
        handle = begin(alice, local, peer, password, message);
        if (handle == 0) throw new IllegalStateException("Cannot initialize pairing");
        return message;
    }

    public synchronized byte[] processMessage(byte[] message) {
        if (handle == 0) throw new IllegalStateException("No active pairing");
        try {
            return finish(handle, message);
        } finally {
            destroy();
        }
    }

    public synchronized void destroy() {
        started = true;
        if (handle != 0) release(handle);
        handle = 0;
    }

    private static native long begin(boolean alice, byte[] local, byte[] peer, byte[] password, byte[] message);
    private static native byte[] finish(long handle, byte[] message);
    private static native void release(long handle);
}
