/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { EventEmitter, once } from "node:events";
import test from "node:test";
import {
  createProcessTreeTerminator,
  terminateProcessTree,
  createProcessTreeResource,
  processResourceMatches,
} from "../src/process.js";

test("Windows termination propagates process snapshot failures", async () => {
  const failure = Object.assign(new Error("snapshot denied"), { code: 1 });
  const options = {
    graceMs: 100,
    settleMs: 100,
    controlTimeoutMs: 1000,
    platform: "win32",
    windowsProcessesImpl: {
      open: () => null,
      snapshot: () => {
        throw failure;
      },
    },
    processKill: () => {},
  };
  await assert.rejects(terminateProcessTree(42, options), failure);
});

test("a process group termination failure cannot become a direct-child termination", async () => {
  const failure = Object.assign(new Error("group denied"), { code: "EPERM" });
  const calls = [];
  await assert.rejects(
    terminateProcessTree(43, {
      graceMs: 100,
      settleMs: 100,
      controlTimeoutMs: 1000,
      platform: "linux",
      execFileImpl: (command, args, options, done) => done(null, "43 S\n"),
      processKill: (pid, signal) => {
        calls.push([pid, signal]);
        throw failure;
      },
    }),
    failure,
  );
  assert.deepEqual(calls, [[-43, "SIGTERM"]]);
});

test("termination waits for both process tree removal and the external cleanup hook", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 44 });
  let releaseHook;
  let calls = 0;
  const terminator = createProcessTreeTerminator(child, {
    graceMs: 100,
    settleMs: 100,
    controlTimeoutMs: 1000,
    onTerminate: () =>
      new Promise((resolve) => {
        releaseHook = resolve;
      }),
    terminateProcess: async (pid, options) => {
      assert.equal(pid, 44);
      assert.deepEqual(options, { graceMs: 100, settleMs: 100, controlTimeoutMs: 1000 });
      calls++;
      child.emit("close");
    },
  });
  const pending = terminator.terminate();
  assert.equal(terminator.terminate(), pending);
  let settled = false;
  pending.then(() => {
    settled = true;
  });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(settled, false);
  releaseHook();
  await pending;
  assert.equal(calls, 1);
  assert.equal(child.listenerCount("close"), 0);
});

test("termination does not require child output pipes to close", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 47 });
  const calls = [];
  const terminator = createProcessTreeTerminator(child, {
    graceMs: 1,
    settleMs: 100,
    controlTimeoutMs: 1000,
    terminateProcess: async (pid, options) => {
      calls.push([pid, options]);
      child.emit("exit", null, "SIGTERM");
    },
  });
  await terminator.terminate();
  assert.deepEqual(calls, [[47, { graceMs: 1, settleMs: 100, controlTimeoutMs: 1000 }]]);
  assert.equal(child.listenerCount("exit"), 0);
  assert.equal(child.listenerCount("close"), 0);
});

test("termination preserves process tree cleanup failures", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 45 });
  const failure = new Error("process tree still alive");
  const terminator = createProcessTreeTerminator(child, {
    graceMs: 1,
    settleMs: 1,
    controlTimeoutMs: 1000,
    terminateProcess: async () => {
      throw failure;
    },
  });
  await assert.rejects(terminator.terminate(), failure);
  await assert.rejects(terminator.wait(), failure);
});

test("failed termination can retry while wait preserves the previous failure", async () => {
  const failure = new Error("cleanup denied");
  let calls = 0;
  const terminator = createProcessTreeTerminator(
    { pid: 49 },
    {
      graceMs: 0,
      settleMs: 100,
      controlTimeoutMs: 1000,
      terminateProcess: async () => {
        if (++calls === 1) throw failure;
      },
    },
  );
  const first = terminator.terminate();
  await assert.rejects(first, failure);
  assert.equal(terminator.wait(), first);
  await assert.rejects(terminator.wait(), failure);
  const second = terminator.terminate();
  assert.notEqual(second, first);
  assert.equal(terminator.terminate(), second);
  await second;
  assert.equal(calls, 2);
});

function windowsFixture(pid, options) {
  const handle = {
    token: "2026-11-26T00:00:00.0000000Z",
    alive: () => options.alive,
    terminate: () => {
      options.alive = false;
    },
    close: () => {
      options.closed++;
    },
  };
  const system = {
    snapshot: () => (options.alive ? new Map([[pid, options.parent]]) : new Map()),
    open: (id) => (id === pid && options.alive ? handle : null),
  };
  const budgets = {
    platform: "win32",
    graceMs: 0,
    settleMs: 100,
    controlTimeoutMs: 1000,
    windowsProcessesImpl: system,
  };
  return { system, handle, budgets };
}

test("Windows termination finds descendants after the parent exits and retains them for retry", async () => {
  const state = { alive: true, parent: 500, closed: 0 };
  const { budgets, handle } = windowsFixture(510, state);
  const failure = new Error("termination denied");
  const terminate = handle.terminate;
  handle.terminate = () => {
    throw failure;
  };
  await assert.rejects(terminateProcessTree(500, budgets), failure);
  assert.equal(state.closed, 1);
  state.parent = 999;
  handle.terminate = terminate;
  await terminateProcessTree(500, budgets);
  assert.equal(state.alive, false);
  assert.equal(state.closed, 2);
});

test("Windows exit confirmation starts after discovery and forced termination", async (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const state = { alive: true, parent: 1, closed: 0 };
  const { budgets, system, handle } = windowsFixture(520, state);
  const calls = [];
  const snapshot = system.snapshot;
  system.snapshot = (timeout) => {
    calls.push(timeout);
    clock += 800;
    return snapshot();
  };
  handle.terminate = () => {
    clock += 800;
    state.alive = false;
  };
  await terminateProcessTree(520, budgets);
  assert.deepEqual(calls, [1000, 1000]);
  assert.equal(state.closed, 1);
});

test("Windows exit confirmation deadline is not renewed while a process survives", async (t) => {
  let clock = 0;
  t.mock.method(performance, "now", () => clock);
  const state = { alive: true, parent: 1, closed: 0 };
  const { budgets, handle, system } = windowsFixture(521, state);
  const snapshot = system.snapshot;
  system.snapshot = (timeout) => {
    assert.equal(timeout, 1000);
    clock += 60;
    return snapshot();
  };
  handle.terminate = () => {};
  await assert.rejects(terminateProcessTree(521, budgets), /did not exit after forced termination/);
  state.alive = false;
  await terminateProcessTree(521, budgets);
  assert.equal(state.closed, 1);
});

test("termination preserves hook failures after completing process cleanup", async () => {
  const child = Object.assign(new EventEmitter(), { pid: 46 });
  const failure = new Error("external cleanup failed");
  const terminator = createProcessTreeTerminator(child, {
    graceMs: 100,
    settleMs: 100,
    controlTimeoutMs: 1000,
    onTerminate: () => {
      throw failure;
    },
    terminateProcess: async () => {
      child.emit("close");
    },
  });
  await assert.rejects(terminator.terminate(), failure);
});

test("process group termination escalates while descendants survive the leader", async () => {
  const signals = [];
  await terminateProcessTree(48, {
    graceMs: 1,
    settleMs: 100,
    controlTimeoutMs: 1000,
    platform: "linux",
    processKill: (pid, signal) => {
      assert.equal(pid, -48);
      if (signal === 0) {
        if (signals.includes("SIGKILL")) {
          throw Object.assign(new Error("Process group gone"), { code: "ESRCH" });
        }
        return;
      }
      signals.push(signal);
    },
  });
  assert.deepEqual(signals, ["SIGTERM", "SIGKILL"]);
});

for (const outcome of ["gone", "reused", "alive"]) {
  test(`Windows termination rechecks the pinned identity after failure (${outcome})`, async () => {
    const state = { alive: true, parent: 1, closed: 0 };
    const { budgets, handle } = windowsFixture(530, state);
    const failure = new Error("native termination failed");
    handle.terminate = () => {
      if (outcome === "gone") state.alive = false;
      throw failure;
    };
    const operation = terminateProcessTree(530, budgets);
    if (outcome === "gone") await operation;
    else {
      await assert.rejects(operation, failure);
      if (outcome === "reused") {
        handle.token = "2026-11-27T00:00:00.0000000Z";
        handle.terminate = () => assert.fail("reused PID terminated");
      } else state.alive = false;
      await terminateProcessTree(530, budgets);
      assert.equal(state.alive, outcome === "reused");
    }
    assert.equal(state.closed, outcome === "reused" ? 2 : 1);
  });
}

test("Windows rejects changed ancestry before any termination and does not retain unverified descendants", async () => {
  const state = { alive: true, parent: 540, closed: 0 };
  const { budgets, system, handle } = windowsFixture(541, state);
  const snapshot = system.snapshot;
  let reads = 0;
  system.snapshot = () => {
    if (++reads === 2) state.parent = 999;
    return snapshot();
  };
  handle.terminate = () => assert.fail("unverified descendant terminated");
  await assert.rejects(terminateProcessTree(540, budgets), /ancestry changed/);
  await terminateProcessTree(540, budgets);
  assert.equal(state.closed, 1);
  assert.equal(state.alive, true);
});

test("Windows rejects a changed root token and releases the handle without signalling", async () => {
  const state = { alive: true, parent: 1, closed: 0 };
  const { budgets, handle } = windowsFixture(550, state);
  handle.terminate = () => assert.fail("unverified process terminated");
  await assert.rejects(
    terminateProcessTree(550, {
      ...budgets,
      resource: { pid: 550, startToken: "earlier-instance" },
    }),
    /identity changed/,
  );
  assert.equal(state.closed, 1);
});

for (const parentExits of [false, true]) {
  test(
    `native Windows termination leaves no live grandchild (parent exits first: ${parentExits})`,
    {
      skip: process.platform !== "win32",
      timeout: 15000,
    },
    async (t) => {
      const source = `
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, ['-e', 'process.send(process.pid); setInterval(() => {}, 1000)'], {
      stdio: ['ignore', 'ignore', 'ignore', 'ipc']
    });
    child.once('message', pid => process.send(pid, () => { if (${parentExits}) process.exit(0); }));
    setInterval(() => {}, 1000);
  `;
      const child = spawn(process.execPath, ["-e", source], {
        stdio: ["ignore", "ignore", "ignore", "ipc"],
        windowsHide: true,
      });
      const budgets = { graceMs: 0, settleMs: 5000, controlTimeoutMs: 30000 };
      const owner = createProcessTreeResource(child.pid);
      t.after(async () => {
        if (processResourceMatches(owner)) await terminateProcessTree(owner.pid, budgets);
      });
      const [grandchildPid] = await once(child, "message");
      const descendant = createProcessTreeResource(grandchildPid);
      t.after(async () => {
        if (processResourceMatches(descendant)) await terminateProcessTree(descendant.pid, budgets);
      });
      if (parentExits && child.exitCode === null) await once(child, "exit");
      const terminator = createProcessTreeTerminator(child, budgets);
      await terminator.terminate();
      for (const pid of [child.pid, grandchildPid]) {
        assert.throws(() => process.kill(pid, 0), { code: "ESRCH" });
      }
    },
  );
}
