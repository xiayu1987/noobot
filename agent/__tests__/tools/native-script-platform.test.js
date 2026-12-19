/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";

import {
  buildRestrictedProcessEnv,
  resolveBrowserExecutable,
  resolveLibreOfficeExecutable,
  terminateProcessTree,
} from "@noobot/platform-compatibility/process";
import { cleanupNativeTaskDirectory } from "../../src/tools/execution/native-script-cleanup.js";
import {
  resolveNativeScriptProcess,
  probeNativeScriptProcess,
} from "../../src/tools/execution/native-script-process.js";
import { getExecutionCapabilities } from "../../src/tools/execution/runtime/execution-runtime.js";

test("host registration reports native core independently of optional extensions", async () => {
  const capabilities = await getExecutionCapabilities();
  assert.equal(capabilities.nativeScript, true);
  assert.equal(Object.hasOwn(capabilities, "nativeExtensions"), false);
});

test("native process probe requires a successful IPC handshake", async () => {
  assert.equal(await probeNativeScriptProcess({ runtimeEnv: {} }), false);
  assert.equal(
    await probeNativeScriptProcess({ runtimeEnv: { NOOBOT_ANDROID_NODE_PATH: process.execPath } }),
    true,
  );
  assert.equal(
    await probeNativeScriptProcess({
      runtimeEnv: { NOOBOT_ANDROID_NODE_PATH: "/missing/noobot-node" },
    }),
    false,
  );
});

test("native script uses the packaged Android Node CLI with a restricted library search path", () => {
  const environment = { PATH: "/system/bin", HOME: "/task" };
  const result = resolveNativeScriptProcess({
    env: environment,
    runtimeEnv: {
      NOOBOT_ANDROID_NODE_PATH: "/data/app/noobot/lib/arm64/libnoobot_node.so",
      LD_LIBRARY_PATH: "/untrusted/inherited/path",
      SECRET: "must-not-pass",
    },
    executablePath: "/embedded/node",
  });

  assert.equal(result.executable, "/data/app/noobot/lib/arm64/libnoobot_node.so");
  assert.deepEqual(result.env, {
    PATH: "/system/bin",
    HOME: "/task",
    LD_LIBRARY_PATH: "/data/app/noobot/lib/arm64",
  });
  assert.deepEqual(environment, { PATH: "/system/bin", HOME: "/task" });
});

test("native script keeps the embedded runtime on platforms without an Android CLI", () => {
  const environment = { PATH: "/usr/bin", HOME: "/task" };
  const result = resolveNativeScriptProcess({
    env: environment,
    runtimeEnv: { SECRET: "must-not-pass" },
    executablePath: "/embedded/node",
  });

  assert.equal(result.executable, "/embedded/node");
  assert.equal(result.env, environment);
});

test("native task cleanup applies the cross-platform lock retry contract", async () => {
  const calls = [];
  await cleanupNativeTaskDirectory("C:/runtime/native_tasks/task-1", {
    rmImpl: async (directory, options) => calls.push({ directory, options }),
  });

  assert.deepEqual(calls, [
    {
      directory: "C:/runtime/native_tasks/task-1",
      options: {
        recursive: true,
        force: true,
        maxRetries: TURN_THRESHOLDS.tools.nativeTaskCleanupMaxRetries,
        retryDelay: TIME_THRESHOLDS.tools.nativeTaskCleanupRetryDelayMs,
      },
    },
  ]);
});

test("native process environment isolates task paths on Linux and macOS", () => {
  for (const platform of ["linux", "darwin"]) {
    const environment = buildRestrictedProcessEnv({
      home: "/task",
      temp: "/temp",
      platform,
      sourceEnv: { PATH: "/usr/bin", SECRET: "must-not-pass" },
    });
    assert.deepEqual(environment, {
      PATH: "/usr/bin",
      HOME: "/task",
      TMPDIR: "/temp",
      LANG: "C.UTF-8",
      ELECTRON_RUN_AS_NODE: "1",
    });
  }
});

test("native process environment keeps required Windows process variables", () => {
  const environment = buildRestrictedProcessEnv({
    home: "C:/task",
    temp: "C:/temp",
    platform: "win32",
    sourceEnv: {
      PATH: "C:/Windows/System32",
      SystemRoot: "C:/Windows",
      WINDIR: "C:/Windows",
      ComSpec: "C:/Windows/System32/cmd.exe",
      PATHEXT: ".COM;.EXE;.BAT;.CMD",
      SystemDrive: "C:",
      SECRET: "must-not-pass",
    },
  });

  assert.deepEqual(environment, {
    PATH: "C:/Windows/System32",
    HOME: "C:/task",
    TMPDIR: "C:/temp",
    LANG: "C.UTF-8",
    ELECTRON_RUN_AS_NODE: "1",
    SystemRoot: "C:/Windows",
    WINDIR: "C:/Windows",
    ComSpec: "C:/Windows/System32/cmd.exe",
    PATHEXT: ".COM;.EXE;.BAT;.CMD",
    SystemDrive: "C:",
    USERPROFILE: "C:/task",
    TEMP: "C:/temp",
    TMP: "C:/temp",
  });
  assert.equal(environment.SECRET, undefined);
});

test("native process environment forces packaged Electron into Node mode", () => {
  const environment = buildRestrictedProcessEnv({
    home: "/task",
    temp: "/temp",
    platform: "linux",
    sourceEnv: { PATH: "/usr/bin", ELECTRON_RUN_AS_NODE: "" },
  });

  assert.equal(environment.ELECTRON_RUN_AS_NODE, "1");
});

test("native capability processes do not inherit Electron Node mode", () => {
  const environment = buildRestrictedProcessEnv({
    home: "/task",
    temp: "/temp",
    platform: "linux",
    sourceEnv: { PATH: "/usr/bin", ELECTRON_RUN_AS_NODE: "1" },
    runElectronAsNode: false,
  });

  assert.equal(environment.ELECTRON_RUN_AS_NODE, undefined);
  assert.equal(environment.PATH, "/usr/bin");
});

test("native process environment preserves only declared network proxy variables", () => {
  const environment = buildRestrictedProcessEnv({
    home: "/task",
    temp: "/temp",
    platform: "linux",
    sourceEnv: {
      PATH: "/usr/bin",
      HTTPS_PROXY: "http://127.0.0.1:7890",
      NO_PROXY: "127.0.0.1,localhost",
      SECRET: "must-not-pass",
    },
  });

  assert.equal(environment.HTTPS_PROXY, "http://127.0.0.1:7890");
  assert.equal(environment.NO_PROXY, "127.0.0.1,localhost");
  assert.equal(environment.SECRET, undefined);
});

test("native LibreOffice executable uses the host-resolved dependency path", () => {
  assert.equal(
    resolveLibreOfficeExecutable({
      platform: "win32",
      sourceEnv: {
        LIBRE_OFFICE_EXE: "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
      },
    }),
    "C:\\Program Files\\LibreOffice\\program\\soffice.exe",
  );
  assert.equal(resolveLibreOfficeExecutable({ platform: "win32", sourceEnv: {} }), "soffice.com");
  assert.equal(resolveLibreOfficeExecutable({ platform: "darwin", sourceEnv: {} }), "libreoffice");
});

test("native browser executable prefers the client-resolved dependency path", () => {
  assert.equal(
    resolveBrowserExecutable({
      playwrightExecutable: "/standard-cache/chromium",
      sourceEnv: { NOOBOT_PLAYWRIGHT_CHROMIUM_PATH: "/client/chromium" },
    }),
    "/client/chromium",
  );
  assert.equal(
    resolveBrowserExecutable({
      playwrightExecutable: "/standard-cache/chromium",
      sourceEnv: {},
    }),
    "/standard-cache/chromium",
  );
});

test("native process termination waits for the Windows process tree to exit", async () => {
  const calls = [];
  let releaseSnapshot;
  let alive = true;
  const terminated = terminateProcessTree(123, {
    graceMs: 100,
    settleMs: 100,
    controlTimeoutMs: 1000,
    platform: "win32",
    execFileImpl: (...args) => {
      calls.push(args);
      releaseSnapshot = () => {
        alive = false;
        args[3](null, "[]");
      };
    },
    processKill: () => {
      if (!alive) throw Object.assign(new Error("gone"), { code: "ESRCH" });
    },
  });
  let settled = false;
  terminated.then(() => {
    settled = true;
  });
  await Promise.resolve();
  assert.equal(settled, false);
  assert.equal(calls[0][0], "powershell.exe");
  assert.match(calls[0][1].at(-1), /SELECT ProcessId, ParentProcessId, CreationDate/);
  releaseSnapshot();
  await terminated;
  assert.equal(settled, true);
});

test("native process termination uses detached groups on Linux and macOS", async () => {
  for (const platform of ["linux", "darwin"]) {
    const processKillCalls = [];
    await terminateProcessTree(456, {
      graceMs: 0,
      settleMs: 100,
      controlTimeoutMs: 1000,
      platform,
      processKill: (target, signal) => {
        assert.equal(target, -456);
        if (signal === 0) throw Object.assign(new Error("gone"), { code: "ESRCH" });
        processKillCalls.push([target, signal]);
      },
    });
    assert.deepEqual(processKillCalls, [[-456, "SIGKILL"]]);
  }
});
