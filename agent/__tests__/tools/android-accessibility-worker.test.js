/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, getEventListeners } from "node:events";
import { Worker } from "node:worker_threads";
import { runWorkerSession } from "../../src/tools/execution/accessibility/worker-session.js";

function session(worker) {
  const controller = new AbortController();
  let closed = false;
  return {
    worker,
    signal: controller.signal,
    assertSession: async () => {},
    broker: {
      close: () => {
        closed = true;
      },
    },
    close: () => controller.abort(),
    verify() {
      assert.equal(closed, true);
      assert.equal(controller.signal.aborted, true);
      assert.equal(getEventListeners(controller.signal, "abort").length, 0);
      assert.equal(worker.listenerCount("message"), 0);
      assert.equal(worker.listenerCount("exit"), 0);
      assert.equal(worker.listenerCount("error"), 0);
    },
  };
}

for (const phase of ["error", "message", "exit"]) {
  test(`worker listener initialization failure at ${phase} releases execution resources`, async () => {
    const worker = new EventEmitter();
    let terminated = false;
    worker.on = function (event, listener) {
      if (event === phase) throw new Error("registration failed");
      return EventEmitter.prototype.on.call(this, event, listener);
    };
    worker.terminate = async () => {
      terminated = true;
    };
    const options = session(worker);
    await assert.rejects(runWorkerSession(options), /registration failed/);
    options.verify();
    assert.equal(terminated, true);
  });
}

test("real worker bootstrap exception is reported and fully terminated", async () => {
  const worker = new Worker("throw new Error('bootstrap failure')", { eval: true });
  const options = session(worker);
  const result = await runWorkerSession(options);
  assert.equal(result.ok, false);
  assert.equal(result.error.code, "SCRIPT_RUNTIME_ERROR");
  assert.match(result.error.message, /bootstrap failure/);
  assert.equal(worker.threadId, -1);
  options.verify();
});
