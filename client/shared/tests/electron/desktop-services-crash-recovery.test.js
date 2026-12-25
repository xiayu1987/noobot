/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  createFixture,
  mockServiceHealth,
  mockProxyResponse,
  mockStartingService,
  withPlatform,
} from "./desktop-service-fixture.js";

async function waitFor(predicate, timeoutMs = 1000) {
  const startedAt = Date.now();
  while (!predicate()) {
    if (Date.now() - startedAt > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 30));

test("crash recovery clears the previous startup interruption", async () => {
  let recovering = false;
  let recoveries = 0;
  const fixture = await createFixture({
    packaged: true,
    managerOptions: {
      crashRestartDelaysMs: [0],
      fetchImpl: async (url) => {
        const isProxy = String(url).includes(":10062");
        const entry = isProxy ? /agent-proxy[/\\]agent-proxy\.js$/ : /service[/\\]app\.js$/;
        const listening = fixture.calls.some(
          (call) => !call.child.exited && entry.test(call.args[0]),
        );
        return isProxy
          ? mockProxyResponse(url, recovering && listening)
          : mockServiceHealth(listening);
      },
    },
  });
  fixture.manager.setBackendRecoveredHandler(async () => {
    recoveries += 1;
  });
  try {
    const startup = assert.rejects(
      fixture.manager.ensureServiceStarted(),
      /service exited during startup/,
    );
    await waitFor(() => fixture.calls.length === 2);
    fixture.calls[0].child.emit("exit", 1, null);
    await startup;
    recovering = true;
    fixture.calls[1].child.emit("exit", 1, null);
    await waitFor(() => recoveries === 1);
    assert.equal(fixture.calls.length, 4);
    assert.match(fixture.calls[2].args[0], /service[/\\]app\.js$/);
    assert.match(fixture.calls[3].args[0], /agent-proxy[/\\]agent-proxy\.js$/);
    assert.equal(fixture.statuses.at(-1).message, "Noobot backend restarted after crash.");
  } finally {
    fixture.manager.stopManagedService();
    await fixture.restore();
  }
});

test("a concurrent retry joins crash recovery before the replacement service launches", async () => {
  const preparations = [];
  let releasePreparation;
  const preparationGate = new Promise((resolve) => {
    releasePreparation = resolve;
  });
  const fixture = await createFixture({
    packaged: true,
    managerOptions: {
      crashRestartDelaysMs: [0],
      prepareRuntimeParams: async ({ workspaceRootPath }, { offline }) => {
        preparations.push({ workspaceRootPath, offline });
        if (preparations.length === 2) await preparationGate;
      },
    },
  });
  let recovered = false;
  fixture.manager.setBackendRecoveredHandler(() => {
    recovered = true;
  });
  try {
    await fixture.manager.ensureServiceStarted();
    fixture.calls[0].child.emit("exit", 1, null);
    await waitFor(() => preparations.length === 2);
    const probeCount = fixture.getHealthCalls();
    const retry = fixture.manager.ensureServiceStarted();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(fixture.getHealthCalls(), probeCount);
    assert.equal(fixture.calls.length, 2);
    releasePreparation();
    await retry;
    await waitFor(() => recovered);
    assert.equal(fixture.calls.length, 3);
    assert.equal(preparations[0].offline, true);
    assert.deepEqual(preparations, [preparations[0], preparations[0]]);
  } finally {
    releasePreparation();
    await fixture.manager.stopManagedService();
    await fixture.restore();
  }
});

test("an unready service endpoint does not permit offline preparation or spawn", async () => {
  const fixture = await createFixture({
    managerOptions: {
      fetchImpl: async () => mockServiceHealth(true, false),
      prepareRuntimeParams: async () => assert.fail("must not prepare runtime parameters"),
    },
  });
  try {
    await assert.rejects(fixture.manager.ensureServiceStarted(), /endpoint state is not_ready/);
    assert.equal(fixture.calls.length, 0);
  } finally {
    await fixture.restore();
  }
});

test("crashed service and agent proxy are restarted once when they exit together", async () => {
  await withPlatform("darwin", async () => {
    const fixture = await createFixture({
      packaged: true,
      managerOptions: { crashRestartDelaysMs: [0, 0] },
    });
    try {
      await fixture.manager.ensureServiceStarted();
      const [serviceCall, agentProxyCall] = fixture.calls;
      serviceCall.child.emit("exit", 4294930435, null);
      agentProxyCall.child.emit("exit", 4294930435, null);

      await waitFor(() => fixture.calls.length === 4);
      await settle();
      assert.equal(fixture.calls.length, 4);
      assert.match(fixture.calls[2].args[0], /service[/\\]app\.js$/);
      assert.match(fixture.calls[3].args[0], /agent-proxy[/\\]agent-proxy\.js$/);
      assert.equal(fixture.startupEvents.at(-1), "status:ready");

      fixture.calls[2].child.emit("exit", 1, null);
      fixture.calls[3].child.emit("exit", 1, null);
      await waitFor(() => fixture.calls.length === 6);
      await settle();
      assert.equal(fixture.calls.length, 6);
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});

test("intentional stop does not trigger crash restart", async () => {
  await withPlatform("darwin", async () => {
    const fixture = await createFixture({
      packaged: false,
      managerOptions: { crashRestartDelaysMs: [0, 0, 0] },
    });
    try {
      await fixture.manager.ensureServiceStarted();
      fixture.manager.stopManagedService();
      fixture.calls[0].child.emit("exit", 1, null);
      await settle();
      assert.equal(fixture.calls.length, 1);
    } finally {
      await fixture.restore();
    }
  });
});

test("crash restart stops after the restart budget is exhausted", async () => {
  await withPlatform("darwin", async () => {
    const fixture = await createFixture({
      packaged: false,
      managerOptions: { crashRestartDelaysMs: [0] },
    });
    try {
      await fixture.manager.ensureServiceStarted();
      fixture.calls[0].child.emit("exit", 1, null);
      await waitFor(() => fixture.calls.length === 2);
      await settle();
      fixture.calls[1].child.emit("exit", 1, null);
      await settle();
      assert.equal(fixture.calls.length, 2);
      assert.equal(fixture.startupEvents.at(-1), "status:error");
      assert.equal(fixture.statuses.at(-1).retryable, true);
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});

test("crash restart without a registered recovery handler still completes", async () => {
  await withPlatform("darwin", async () => {
    const fixture = await createFixture({
      packaged: false,
      managerOptions: { crashRestartDelaysMs: [0] },
    });
    try {
      await fixture.manager.ensureServiceStarted();
      fixture.calls[0].child.emit("exit", null, "SIGKILL");
      await waitFor(
        () => fixture.startupEvents.at(-1) === "status:ready" && fixture.calls.length === 2,
      );
      await settle();
      assert.equal(
        fixture.statuses.some((status) => String(status.message).includes("restart failed")),
        false,
      );
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});

test("signal-terminated service is reported and restarted, then recovery is notified", async () => {
  await withPlatform("darwin", async () => {
    let recoveries = 0;
    const fixture = await createFixture({
      packaged: false,
      managerOptions: {
        crashRestartDelaysMs: [0],
      },
    });
    fixture.manager.setBackendRecoveredHandler(async () => {
      recoveries += 1;
    });
    try {
      await fixture.manager.ensureServiceStarted();
      fixture.calls[0].child.emit("exit", null, "SIGKILL");
      await waitFor(() => recoveries === 1);
      assert.equal(fixture.calls.length, 2);
      const exitStatus = fixture.statuses.find((status) =>
        String(status.message).includes("exited unexpectedly"),
      );
      assert.equal(exitStatus.phase, "error");
      assert.match(exitStatus.message, /signal=SIGKILL/);
      assert.equal(fixture.startupEvents.at(-1), "status:ready");

      fixture.calls[1].child.emit("exit", 0, null);
      await settle();
      assert.equal(fixture.calls.length, 2);
      assert.equal(recoveries, 1);
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});

test("child exit during startup fails startup with the exit reason instead of auto restarting", async () => {
  await withPlatform("darwin", async () => {
    let recoveries = 0;
    const fixture = await createFixture({
      packaged: false,
      managerOptions: {
        crashRestartDelaysMs: [0, 0],
        agentProxyStartupTimeoutMs: 5000,
        fetchImpl: mockStartingService(() => false),
      },
    });
    fixture.manager.setBackendRecoveredHandler(async () => {
      recoveries += 1;
    });
    try {
      const startup = fixture.manager.ensureServiceStarted();
      await waitFor(() => fixture.calls.length === 1);
      fixture.calls[0].child.emit("exit", 1, null);
      await assert.rejects(startup, /service exited during startup \(code=1, signal=\)/);
      await settle();
      assert.equal(fixture.calls.length, 1);
      assert.equal(recoveries, 0);
      assert.equal(
        fixture.statuses.some((status) => String(status.message).startsWith("Restarting")),
        false,
      );
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});

test("crash restart yielded to an in-flight startup does not consume restart budget", async () => {
  await withPlatform("darwin", async () => {
    let inspections = 0;
    let releaseStartup = () => {};
    const startupGate = new Promise((resolve) => {
      releaseStartup = resolve;
    });
    const fixture = await createFixture({
      packaged: false,
      managerOptions: {
        crashRestartDelaysMs: [10],
        inspectDependencies: async () => {
          inspections += 1;
          if (inspections === 2) await startupGate;
          return [];
        },
      },
    });
    try {
      await fixture.manager.ensureServiceStarted();
      fixture.calls[0].child.emit("exit", 1, null);
      const startup = fixture.manager.ensureServiceStarted();
      await settle();
      assert.equal(fixture.calls.length, 1);
      releaseStartup();
      await startup;
      assert.equal(fixture.calls.length, 2);

      fixture.calls[1].child.emit("exit", 1, null);
      await waitFor(() => fixture.calls.length === 3);
      await settle();
      assert.equal(fixture.startupEvents.at(-1), "status:ready");
    } finally {
      fixture.manager.stopManagedService();
      await fixture.restore();
    }
  });
});
