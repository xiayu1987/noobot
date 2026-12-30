/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { createUserInteractionBridge } from "../../ws/chat-websocket/user-interaction-bridge.js";
import { findPendingInteraction } from "../../ws/chat-websocket/pending-interaction-registry.js";

for (const source of [
  "phone",
  "pc",
  "cancel",
  "cancel-before-display",
  "timeout",
  "reject",
  "invalid",
  "display",
  "terminal",
  "publication",
  "slow",
]) {
  test(`one terminal decision: ${source}`, async () => {
    const phone = Promise.withResolvers();
    const started = Promise.withResolvers();
    const skipped = ["slow", "publication", "cancel-before-display"].includes(source);
    let displaySignal;
    const commits = [];
    const controller = new AbortController();
    const ownerUserId = "user-1";
    const { userInteractionBridge } = createUserInteractionBridge({
      ownerUserId,
      interactionTimeoutMs: ["timeout", "slow"].includes(source) ? 50 : 3000,
      writeRuntimeEvent: async () => ({ ok: true }),
      translateText: () => "timeout",
      commitInteractionRequest: async ({ payload }) => {
        commits.push(payload);
        if (source === "publication") throw new Error(source);
        if (source === "slow" && commits.length === 1) await delay(100);
        if (source === "terminal" && commits.length === 2) throw new Error(source);
      },
    });
    const input = {
      authority: {
        session: { userId: ownerUserId, sessionId: "session-1", parentSessionId: "" },
        turn: { dialogProcessId: "dialog-1", turnScopeId: "turn-1" },
        persistenceScope: null,
      },
      interactionId: crypto.randomUUID(),
      toolName: "execute_android_accessibility",
      content: "test",
      presentation: {
        signal: controller.signal,
        present(fields, expiresAt, signal) {
          displaySignal = signal;
          assert.equal(fields.requestId, commits[0].requestId);
          assert.equal(fields.interactionId, input.interactionId);
          signal.addEventListener("abort", () => phone.reject(signal.reason), { once: true });
          started.resolve();
          return phone.promise;
        },
      },
    };
    const result = userInteractionBridge.requestUserInteraction(input);
    const { requestId } = commits[0];
    assert.equal(commits[0].presentation, undefined);
    const item = findPendingInteraction({ requestId, ownerUserId });
    if (!skipped) await Promise.race([started.promise, result]);
    if (source.startsWith("cancel")) controller.abort();
    if (source === "pc") {
      item.resolve({ confirmed: true });
      assert.equal(userInteractionBridge.requestUserInteraction(input), result);
      phone.resolve({ confirmed: false });
    }
    if (source === "invalid") item.resolve({ confirmed: "false" });
    if (source === "display") phone.reject(new Error(source));
    if (["phone", "reject", "terminal"].includes(source))
      phone.resolve({ confirmed: source !== "reject" });
    const success = ["phone", "pc", "reject"].includes(source);
    if (success) assert.equal((await result).confirmed, source !== "reject");
    else
      await assert.rejects(
        result,
        new RegExp(source === "slow" ? "timeout" : source.split("-")[0]),
      );
    item.resolve({ confirmed: false });
    assert.equal(findPendingInteraction({ requestId, ownerUserId }), null);
    assert.equal(commits.length, source === "publication" ? 1 : 2);
    if (source !== "publication")
      assert.equal(commits[1].lifecycle, success || source === "terminal" ? "resolved" : "failed");
    if (skipped) assert.equal(displaySignal, undefined);
    else assert.equal(displaySignal.aborted, true);
  });
}
