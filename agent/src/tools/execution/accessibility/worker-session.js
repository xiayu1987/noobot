/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  ACCESSIBILITY_SCRIPT_LIMITS as limits,
  accessibilityError,
  accessibilityFailure,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";

async function dispatch(message, broker) {
  try {
    return { ok: true, value: await broker.invoke(JSON.parse(message.payload)) };
  } catch (error) {
    return { ok: false, error: accessibilityFailure(error).code };
  }
}

export async function runWorkerSession({ worker, broker, signal, assertSession, close }) {
  let inflight;
  let checkingSession;
  let ended = false;
  let resolveOutcome;
  const outcome = new Promise((resolve) => {
    resolveOutcome = resolve;
  });
  const finish = (value) => {
    if (ended) return;
    ended = true;
    resolveOutcome(value);
  };
  const failure = (error) => finish({ ok: false, error: accessibilityFailure(error) });
  const cancel = () => failure(accessibilityError("SCRIPT_CANCELLED"));
  const reply = async (message) => {
    const payload = JSON.stringify(await dispatch(message, broker));
    if (Buffer.byteLength(payload) > limits.messageBytes) throw accessibilityError("MESSAGE_LIMIT");
    if (!ended) worker.postMessage({ type: "reply", id: message.id, payload });
  };
  const receive = (message) => {
    if (ended) return;
    if (message.type === "result") {
      if (inflight || broker.busy) failure(accessibilityError("UNAWAITED_DEVICE_CALL"));
      else finish(message);
      return;
    }
    if (
      message.type !== "call" ||
      typeof message.payload !== "string" ||
      Buffer.byteLength(message.payload) > limits.messageBytes ||
      inflight
    ) {
      failure(accessibilityError("INVALID_SCRIPT_IPC"));
      return;
    }
    inflight = reply(message)
      .catch(failure)
      .finally(() => {
        inflight = undefined;
      });
  };
  const monitor = () => {
    if (ended || checkingSession) return;
    checkingSession = assertSession()
      .catch(failure)
      .finally(() => {
        checkingSession = undefined;
      });
  };
  const exit = (code) => {
    if (!ended) failure(accessibilityError(`SCRIPT_WORKER_EXIT_${code}`));
  };
  let timer;
  let sessionTimer;
  try {
    timer = setTimeout(() => failure(accessibilityError("SCRIPT_TIMEOUT")), limits.durationMs);
    sessionTimer = setInterval(monitor, limits.monitorMs);
    signal.addEventListener("abort", cancel, { once: true });
    worker.on("error", failure);
    worker.on("message", receive);
    worker.on("exit", exit);
    if (signal.aborted) cancel();
    return await outcome;
  } finally {
    ended = true;
    clearTimeout(timer);
    clearInterval(sessionTimer);
    signal.removeEventListener("abort", cancel);
    broker.close();
    close();
    await worker.terminate();
    worker.off("error", failure);
    worker.off("message", receive);
    worker.off("exit", exit);
    await inflight;
    await checkingSession;
  }
}
