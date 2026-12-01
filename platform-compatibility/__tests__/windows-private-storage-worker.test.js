/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { WindowsPrivateStorageWorker } from "../src/windows-private-storage-worker.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

const windows = { skip: process.platform !== "win32" };

test(
  "private storage worker reuses its process without reusing an operation result",
  windows,
  async (t) => {
    const worker = new WindowsPrivateStorageWorker(
      'if ($request.directory -eq "invalid") { throw "rejected request" }',
    );
    t.after(() => worker.worker?.child.kill());
    await worker.ensure("first", []);
    const pid = worker.worker.child.pid;
    await assert.rejects(worker.ensure("invalid", []), /rejected request/);
    await worker.ensure("last", []);
    assert.equal(worker.worker.child.pid, pid);
  },
);

test(
  "private storage worker process exit rejects every pending request without retrying",
  windows,
  async () => {
    const worker = new WindowsPrivateStorageWorker("exit 23");
    const results = await Promise.allSettled([
      worker.ensure("first", []),
      worker.ensure("second", []),
    ]);
    assert.deepEqual(
      results.map(({ status }) => status),
      ["rejected", "rejected"],
    );
    for (const result of results) assert.match(result.reason.message, /closed.*code=23/);
    assert.equal(worker.worker, null);
  },
);

test(
  "private storage worker rejects malformed responses rather than accepting missing facts",
  windows,
  async () => {
    const worker = new WindowsPrivateStorageWorker('[Console]::WriteLine("{}")');
    await assert.rejects(worker.ensure("first", []), /Invalid private storage worker response/);
    assert.equal(worker.worker, null);
  },
);

test("idle private storage worker does not keep its Node owner alive", windows, async () => {
  const moduleUrl = new URL("../src/windows-private-storage-worker.js", import.meta.url).href;
  const source = `import { WindowsPrivateStorageWorker } from ${JSON.stringify(moduleUrl)};
    const worker = new WindowsPrivateStorageWorker("");
    await worker.ensure("first", []);
    process.stdout.write("completed\\n");`;
  const result = await promisify(execFile)(
    process.execPath,
    ["--input-type=module", "--eval", source],
    {
      timeout: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    },
  );
  assert.equal(result.stdout.trim(), "completed");
  assert.equal(result.stderr, "");
});
