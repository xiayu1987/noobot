/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { parentPort, workerData } from "node:worker_threads";
import { getQuickJS } from "quickjs-emscripten";
import { isObjectLike, isPlainObject } from "@noobot/shared/value";
import {
  ACCESSIBILITY_SCRIPT_LIMITS as limits,
  ACCESSIBILITY_SCRIPT_METHODS as methods,
  ACCESSIBILITY_SELECTOR_FIELDS as selectors,
  ACCESSIBILITY_EVENT_NAMES as events,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import { createAccessibilitySdk } from "./sdk.js";
import contract from "@noobot/execution-isolation-protocol/android-accessibility-contract" with { type: "json" };

const engine = await getQuickJS();
const runtime = engine.newRuntime();
runtime.setMemoryLimit(limits.memoryBytes);
runtime.setMaxStackSize(limits.stackBytes);
const context = runtime.newContext();
const pending = new Map();
let sequence = 0;
let cpuMs = 0;
let sliceStart = 0;
let finished = false;
runtime.setInterruptHandler(() => cpuMs + performance.now() - sliceStart >= limits.cpuMs);
function run(action) {
  sliceStart = performance.now();
  try {
    return action();
  } finally {
    cpuMs += performance.now() - sliceStart;
  }
}
function complete(result) {
  if (finished) return;
  finished = true;
  parentPort.postMessage({ type: "result", ...result, cpuMs: Math.round(cpuMs) });
}
function errorValue(error) {
  const value = context.dump(error);
  return {
    code: value?.code || "SCRIPT_ERROR",
    message: String(value?.message || value),
    stack: value?.stack,
  };
}
function flush() {
  const result = run(() => runtime.executePendingJobs());
  if (result.error) {
    complete({ ok: false, error: errorValue(result.error) });
    result.error.dispose();
  }
}
const host = context.newFunction("callAndroid", (payload) => {
  if (pending.size) {
    complete({ ok: false, error: { code: "CONCURRENT_DEVICE_CALL" } });
    return context.undefined;
  }
  const text = context.getString(payload);
  if (Buffer.byteLength(text) > limits.messageBytes) throw new Error("MESSAGE_LIMIT");
  const deferred = context.newPromise();
  const id = ++sequence;
  pending.set(id, deferred);
  parentPort.postMessage({ type: "call", id, payload: text });
  return deferred.handle;
});
context.setProp(context.global, "__callAndroid", host);
host.dispose();
parentPort.on("message", (message) => {
  if (finished || message.type !== "reply") return;
  const deferred = pending.get(message.id);
  if (!deferred) {
    complete({ ok: false, error: { code: "INVALID_IPC_REPLY" } });
    return;
  }
  pending.delete(message.id);
  const value = context.newString(message.payload);
  deferred.resolve(value);
  value.dispose();
  deferred.dispose();
  flush();
  inspect();
});
const bootstrap = `(() => {
  const call = globalThis.__callAndroid;
  delete globalThis.__callAndroid;
  const isObjectLike = ${isObjectLike.toString()};
  const isPlainObject = ${isPlainObject.toString()};
  Object.defineProperty(globalThis, 'android', {value: (${createAccessibilitySdk.toString()})(call, {...${JSON.stringify({ methods, selectorFields: selectors, eventNames: events, timeoutRange: contract.integerRanges.timeoutMs })}, isPlainObject})});
  Object.defineProperty(globalThis, 'args', {value: JSON.parse(${JSON.stringify(workerData.argumentsJson)})});
})()`;
const initialized = run(() => context.evalCode(bootstrap, "accessibility-sdk.js"));
context.unwrapResult(initialized).dispose();
const source = `(async (android, args) => {\n${workerData.script_body}\n})(android, args).then(value => {
  const json = JSON.stringify(value === undefined ? null : value);
  if (json === undefined) throw new Error('RESULT_NOT_JSON');
  return json;
})`;
const evaluated = run(() => context.evalCode(source, "accessibility-script.js"));
function inspect() {
  if (finished) return;
  if (evaluated.error) {
    complete({ ok: false, error: errorValue(evaluated.error) });
    return;
  }
  const state = context.getPromiseState(evaluated.value);
  if (state.type === "pending") return;
  if (pending.size) {
    complete({ ok: false, error: { code: "UNAWAITED_DEVICE_CALL" } });
    return;
  }
  if (state.type === "rejected") {
    complete({ ok: false, error: errorValue(state.error) });
    state.error.dispose();
  } else {
    const json = context.getString(state.value);
    state.value.dispose();
    complete(
      Buffer.byteLength(json) <= limits.resultBytes
        ? { ok: true, json }
        : { ok: false, error: { code: "RESULT_LIMIT" } },
    );
  }
}
flush();
inspect();
