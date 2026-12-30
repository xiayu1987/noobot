/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { Worker } from "node:worker_threads";
import { isPlainObject, isFunction } from "@noobot/shared/value";
import {
  ACCESSIBILITY_SCRIPT_LIMITS as limits,
  accessibilityError,
  accessibilityFailure,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";
import { createAccessibilityBroker } from "./broker.js";
import { createScriptClock, runWorkerSession } from "./worker-session.js";

function validateInput({ script_body, arguments: args = {} }) {
  if (
    typeof script_body !== "string" ||
    !script_body.trim() ||
    Buffer.byteLength(script_body) > limits.sourceBytes
  ) {
    throw accessibilityError("INVALID_SCRIPT_SOURCE");
  }
  const argumentsJson = JSON.stringify(args);
  if (!isPlainObject(args) || Buffer.byteLength(argumentsJson) > limits.argumentBytes)
    throw accessibilityError("INVALID_SCRIPT_ARGUMENTS");
  return { script_body, argumentsJson };
}

async function commitCaptures({ outcome, broker, signal, assertSession, publishCaptures, clock }) {
  const captures = broker.takeCaptures();
  if (!outcome.ok) return;
  signal?.throwIfAborted();
  await assertSession();
  signal?.throwIfAborted();
  if (clock.elapsed() >= limits.durationMs) throw accessibilityError("SCRIPT_TIMEOUT");
  if (broker.failure || !captures.length) return;
  if (!isFunction(publishCaptures)) throw accessibilityError("CAPTURE_PUBLISHER_REQUIRED");
  return publishCaptures(captures);
}

function executionResult({ outcome, broker, publication, clock }) {
  const fatal = broker.failure;
  const error = fatal ? accessibilityFailure(fatal) : outcome.error;
  const ok = outcome.ok && !fatal;
  let state = "failed";
  if (ok) state = "completed";
  if (fatal?.state === "unknown") state = "unknown";
  return {
    ok,
    state,
    ...(ok
      ? { result: JSON.parse(outcome.json), ...publication }
      : { error: error.code, code: error.code, details: error }),
    metrics: {
      ...broker.metrics,
      cpuMs: outcome.cpuMs,
      durationMs: Math.round(clock.elapsed()),
    },
  };
}

export async function runAccessibilityScript(
  input,
  { execute, assertSession, signal, publishCaptures },
) {
  const workerData = validateInput(input);
  signal?.throwIfAborted();
  await assertSession();
  const clock = createScriptClock();
  const controller = new AbortController();
  const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
  const broker = createAccessibilityBroker({ execute, clock, assertSession, signal: combined });
  const worker = new Worker(new URL("./worker.js", import.meta.url), {
    workerData,
    resourceLimits: { maxOldGenerationSizeMb: limits.workerMemoryMb },
    env: {},
    execArgv: [],
  });
  const outcome = await runWorkerSession({
    worker,
    broker,
    signal: combined,
    assertSession,
    close: () => controller.abort(),
    clock,
  });
  let publication;
  try {
    publication = await commitCaptures({
      outcome,
      broker,
      signal,
      assertSession,
      publishCaptures,
      clock,
    });
  } catch (error) {
    outcome.ok = false;
    outcome.error = accessibilityFailure(error);
  }
  return executionResult({ outcome, broker, publication, clock });
}
