/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
package io.github.muntashirakon.adb;

import android.os.Bundle;
import java.util.Arrays;

public final class PairingCheck {
    private PairingCheck() {}

    public static void benchmark(Bundle result) {
        long start = System.nanoTime();
        exchange(true);
        result.putLong("firstUs", (System.nanoTime() - start) / 1000);
        for (int i = 0; i < 20; i++) exchange(i % 2 == 0);
        long heap = android.os.Debug.getNativeHeapAllocatedSize();
        long[][] timings = new long[2][100];
        for (int i = 0; i < 100; i++) {
            for (int j = 0; j < 2; j++) {
                start = System.nanoTime();
                exchange(j == 0);
                timings[j][i] = (System.nanoTime() - start) / 1000;
            }
        }
        result.putLong("nativeDeltaBytes", android.os.Debug.getNativeHeapAllocatedSize() - heap);
        for (int j = 0; j < 2; j++) {
            Arrays.sort(timings[j]);
            String name = j == 0 ? "match" : "mismatch";
            result.putLong(name + "P50Us", timings[j][49]);
            result.putLong(name + "P95Us", timings[j][94]);
        }
    }

    public static void run(Bundle result) {
        for (int i = 0; i < 32; i++) exchange(i % 2 == 0);
        result.putInt("exchanges", 32);
        PairingAuthCtx ctx = PairingAuthCtx.createAlice(new byte[70]);
        try {
            if (ctx.initCipher(new byte[31])) throw new IllegalStateException("Invalid size accepted");
        } finally {
            ctx.destroy();
            ctx.destroy();
        }
        if (ctx.initCipher(new byte[32])) throw new IllegalStateException("Closed context reused");
        result.putBoolean("invalidAndClosedRejected", true);
    }

    private static void exchange(boolean match) {
        byte[] password = new byte[70];
        PairingAuthCtx alice = PairingAuthCtx.createAlice(password);
        if (!match) password[0] = 1;
        PairingAuthCtx bob = PairingAuthCtx.createBob(password);
        try {
            if (!alice.initCipher(bob.getMsg()) || !bob.initCipher(alice.getMsg()))
                throw new IllegalStateException("Pairing failed");
            byte[] payload = new byte[8192];
            byte[] received = bob.decrypt(alice.encrypt(payload));
            if (match ? !Arrays.equals(payload, received) : received != null)
                throw new IllegalStateException("Unexpected authentication result");
            if (match && !Arrays.equals(payload, alice.decrypt(bob.encrypt(payload))))
                throw new IllegalStateException("Reverse exchange failed");
        } finally {
            alice.destroy();
            bob.destroy();
        }
    }
}
