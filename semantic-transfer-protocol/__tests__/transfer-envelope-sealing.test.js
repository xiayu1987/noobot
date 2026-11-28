/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { deepFreeze } from "@noobot/shared/deep-freeze";
import {
  directTransfer,
  mergeTransferEnvelopes,
  sealTransferEnvelopes,
  validateTransferEnvelope,
} from "../src/index.js";

function source() {
  return structuredClone(
    directTransfer({
      transferId: "transfer-1",
      presentationMessageId: "message-1",
      identity: { sessionId: "session-1", producer: { type: "tool", id: "call-1" } },
      direction: "output",
      content: "original",
      intent: {
        source: "tool",
        reason: "semantic_transfer_tool_result",
        scenario: "tool",
        strategy: "tool_output",
      },
      meta: { attributes: { nested: [{ label: "original" }] } },
    }),
  );
}

test("sealed transfer snapshots own an immutable graph without freezing transport input", () => {
  const input = source();
  const sealed = sealTransferEnvelopes(input);
  input.payload.content = "changed";
  input.meta.attributes.nested[0].path = "/forbidden";
  assert.equal(sealed[0].payload.content, "original");
  assert.deepEqual(sealed[0].meta.attributes.nested, [{ label: "original" }]);
  assert.throws(() => {
    sealed[0].meta.attributes.nested[0].label = "changed";
  }, TypeError);
  assert.equal(sealTransferEnvelopes(sealed)[0], sealed[0]);
  assert.equal(mergeTransferEnvelopes(sealed, sealed).length, 1);
  assert.equal(Object.isFrozen(sealed), true);
});

test("validation never reuses a proof for mutable or only shallow-frozen inputs", () => {
  for (const shallow of [false, true]) {
    const input = source();
    if (shallow) Object.freeze(input);
    assert.equal(validateTransferEnvelope(input).ok, true);
    input.meta.attributes.nested[0].filePath = "/forbidden";
    const result = validateTransferEnvelope(input);
    assert.equal(result.ok, false);
    assert.match(
      result.errors[0],
      /forbidden_path_field:envelope.meta.attributes.nested\[0\].filePath/,
    );
    assert.throws(() => sealTransferEnvelopes(input), /forbidden_path_field/);
  }
});

test("sealed values retain conflict detection and invalid immutable graphs are rejected", () => {
  const [sealed] = sealTransferEnvelopes(source());
  const conflicting = source();
  conflicting.payload.content = "conflict";
  assert.throws(() => mergeTransferEnvelopes(sealed, conflicting), /transfer_identity_conflict/);
  const invalid = source();
  invalid.payload.mode = "unknown";
  deepFreeze(invalid);
  for (let i = 0; i < 2; i++) {
    assert.equal(validateTransferEnvelope(invalid).ok, false);
    assert.throws(() => sealTransferEnvelopes(invalid), /invalid_payload_mode/);
  }
});
