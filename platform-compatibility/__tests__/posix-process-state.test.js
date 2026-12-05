/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { resolveLocalSocketPath, terminateProcessTree } from "../src/process.js";

for (const snapshot of ["52 Z\n53 S\n", "53 S\n"]) {
  for (const deniedSignal of [0, "SIGTERM"]) {
    test(`POSIX termination confirms exited members after EPERM (${deniedSignal}, ${snapshot.trim()})`, async () => {
      let queries = 0;
      await terminateProcessTree(52, {
        platform: "darwin",
        graceMs: 100,
        settleMs: 100,
        controlTimeoutMs: 1000,
        processKill: (pid, signal) => {
          assert.equal(pid, -52);
          if (signal === deniedSignal) throw Object.assign(new Error("denied"), { code: "EPERM" });
        },
        execFileImpl: (command, args, options, done) => {
          assert.equal(command, "ps");
          assert.deepEqual(args, ["-A", "-o", "pgid=", "-o", "stat="]);
          assert.equal(options.timeout, 1000);
          queries++;
          done(null, snapshot);
        },
      });
      assert.ok(queries > 0);
    });
  }
}

for (const snapshot of ["52 S\n52 Z\n", "malformed output\n"]) {
  test(`POSIX termination cannot confirm exit from ${snapshot.trim()}`, async () => {
    await assert.rejects(
      terminateProcessTree(52, {
        platform: "darwin",
        graceMs: 0,
        settleMs: 100,
        controlTimeoutMs: 1000,
        processKill: () => {
          throw Object.assign(new Error("denied"), { code: "EPERM" });
        },
        execFileImpl: (command, args, options, done) => done(null, snapshot),
      }),
      snapshot.startsWith("52") ? /denied/ : /Invalid process group state snapshot/,
    );
  });
}

test("POSIX termination propagates state query failures", async () => {
  const failure = new Error("snapshot failed");
  await assert.rejects(
    terminateProcessTree(52, {
      platform: "darwin",
      graceMs: 0,
      settleMs: 100,
      controlTimeoutMs: 1000,
      processKill: () => {
        throw Object.assign(new Error("denied"), { code: "EPERM" });
      },
      execFileImpl: (command, args, options, done) => done(failure),
    }),
    failure,
  );
});

test("local socket addresses fit POSIX limits independently of temporary directory depth", () => {
  for (const platform of ["darwin", "linux"]) {
    const address = resolveLocalSocketPath("noobot-model-audit-" + "a".repeat(24), { platform });
    assert.equal(address, "/tmp/noobot-model-audit-" + "a".repeat(24));
    assert.ok(Buffer.byteLength(address) < 104);
  }
  assert.equal(resolveLocalSocketPath("audit", { platform: "win32" }), "\\\\.\\pipe\\audit");
  for (const name of ["", "../audit", "a".repeat(91), "中文"]) {
    assert.throws(() => resolveLocalSocketPath(name), TypeError);
  }
});
