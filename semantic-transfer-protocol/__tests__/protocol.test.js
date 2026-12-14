/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  attachmentTransfer,
  selectUntransferredAttachments,
  getTransferSourceReferences,
  sourceReferenceTransfer,
  directTransfer,
  validateTransferEnvelope,
  createTransferIdentity,
  createTransferPartIdentity,
  assertSemanticTransferRegistration,
  getToolInputPolicy,
  getToolOutputPolicy,
  hasToolInputPolicy,
  assertTransferEnvelope,
  getTransferAttachmentReferences,
  mergeTransferEnvelopes,
  transferIdentityKey,
  TRANSFER_REASON,
  TransferEnvelopeInputError,
  TRANSFER_ERROR_CODE,
  isTransferIdentityConflict,
} from "../src/index.js";
import { decideTransfer } from "../src/policy.js";

test("transfer validation propagates unexpected exceptions in both modes", () => {
  const failure = new TypeError("unexpected transfer failure");
  const value = {
    get payload() {
      throw failure;
    },
  };
  for (const strict of [false, true])
    assert.throws(
      () => validateTransferEnvelope(value, { strict }),
      (error) => error === failure,
    );
});

const identity = createTransferIdentity({
  sessionId: "s1",
  turnScopeId: "t1",
  runId: "r1",
  producer: { type: "tool", id: "call1" },
});

test("independent transfer parts preserve ownership and have stable distinct identities", () => {
  const base = { ...identity, transferId: "transfer:root", presentationMessageId: "pm:root" };
  const files = createTransferPartIdentity(base, "output/files");
  assert.deepEqual(files, {
    ...base,
    transferId: "transfer:root:part:output%2Ffiles",
  });
  assert.deepEqual(createTransferPartIdentity(base, "output/files"), files);
  assert.notEqual(createTransferPartIdentity(base, "output%2Ffiles").transferId, files.transferId);
  assert.notEqual(createTransferPartIdentity(base, "stdout").transferId, files.transferId);
  assert.equal(base.transferId, "transfer:root");
  assert.ok(Object.isFrozen(files));
  for (const key of [undefined, null, "", " "]) {
    assert.throws(() => createTransferPartIdentity(base, key), /invalid_transfer_part_key/);
  }
  assert.throws(
    () => createTransferPartIdentity({ ...base, transferId: "" }, "files"),
    /invalid_transfer_id/,
  );
  assert.throws(
    () => createTransferPartIdentity({ ...base, presentationMessageId: "" }, "files"),
    /invalid_presentation_message_id/,
  );
  assert.throws(
    () => createTransferPartIdentity({ ...base, producer: undefined }, "files"),
    /invalid_transfer_producer/,
  );
});

test("attachment carriers remove only transferred identities and preserve source-reference inputs", () => {
  const a = { attachmentId: "a", sessionId: "s1", attachmentSource: "user", name: "a.txt" };
  const b = { attachmentId: "b", sessionId: "s1", attachmentSource: "user", name: "b.txt" };
  const options = {
    transferId: "tr-carriers",
    presentationMessageId: "m-carriers",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
  };
  const transfer = attachmentTransfer({
    ...options,
    attachments: [
      { identity: { attachmentId: "b", sessionId: "s1", attachmentSource: "user" }, name: "b.txt" },
    ],
  });
  assert.deepEqual(selectUntransferredAttachments([a, b], [transfer]), [a]);
  const reference = sourceReferenceTransfer({
    ...options,
    intent: { ...options.intent, reason: TRANSFER_REASON.READ_FILE_SOURCE_REFERENCE },
    reference: { address: "/tmp/source.txt", name: "source.txt" },
  });
  assert.deepEqual(selectUntransferredAttachments([a, b], [reference]), [a, b]);
  assert.throws(() => selectUntransferredAttachments(null, []));
  assert.throws(() => selectUntransferredAttachments([{}], []));
});

test("creates strict direct V3 envelope", () => {
  const envelope = directTransfer({
    transferId: "tr1",
    presentationMessageId: "m1",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    content: "ok",
  });
  assert.equal(envelope.version, 3);
  assert.equal(validateTransferEnvelope(envelope).ok, true);
});

test("malformed envelope values retain typed protocol errors", () => {
  const envelope = directTransfer({
    transferId: "tr-input",
    presentationMessageId: "m-input",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    content: "ok",
  });
  const cases = [
    [{ identity: {} }, "invalid_transfer_producer"],
    [{ payload: { mode: "attachment", attachments: [null] } }, "invalid_transfer_attachment"],
    [{ payload: { mode: "attachment", attachments: new Array(1) } }, "invalid_transfer_attachment"],
    [
      { intent: { ...envelope.intent, strategy: "unregistered" } },
      "semantic_transfer_strategy_not_registered:tool:unregistered",
    ],
    [{ intent: { ...envelope.intent, source: "unknown" } }, "unknown_transfer_source:unknown"],
  ];
  for (const [change, message] of cases) {
    const value = { ...envelope, ...change };
    assert.deepEqual(validateTransferEnvelope(value), { ok: false, errors: [message] });
    assert.throws(() => assertTransferEnvelope(value), {
      constructor: TransferEnvelopeInputError,
      message: `invalid_transfer_envelope:${message}`,
    });
  }
});

test("rejects payload modes outside the protocol, including Object.prototype names", () => {
  const envelope = directTransfer({
    transferId: "tr-mode",
    presentationMessageId: "m-mode",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    content: "ok",
  });
  for (const mode of ["constructor", "toString", "__proto__", "unknown"]) {
    const result = validateTransferEnvelope({
      ...envelope,
      payload: { ...envelope.payload, mode },
    });
    assert.equal(result.ok, false, mode);
    assert.ok(result.errors.includes("invalid_payload_mode"), mode);
  }
});

test("creates attachment envelope from canonical identity and rejects paths", () => {
  const envelope = attachmentTransfer({
    transferId: "tr2",
    presentationMessageId: "m2",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    attachments: [
      {
        identity: {
          attachmentId: "a1",
          sessionId: "s1",
          attachmentSource: "model",
        },
        name: "result.txt",
      },
    ],
  });
  assert.equal(envelope.payload.mode, "attachment");
  assert.throws(() =>
    attachmentTransfer({
      transferId: "tr3",
      presentationMessageId: "m3",
      identity,
      direction: "output",
      intent: {},
      attachments: [
        {
          identity: {
            attachmentId: "a1",
            sessionId: "s1",
            attachmentSource: "model",
          },
          name: "result.txt",
          path: "/tmp/x",
        },
      ],
    }),
  );
});

test("creates a source reference envelope without persisting an attachment", () => {
  const envelope = sourceReferenceTransfer({
    transferId: "tr-source",
    presentationMessageId: "m-source",
    identity,
    direction: "output",
    reference: {
      address: "/workspace/u/runtime/ops_workdir/a.txt",
      name: "a.txt",
      startLine: 1,
      endLine: 10,
    },
    intent: {
      source: "tool",
      reason: "read_file_source_reference",
      scenario: "tool",
      strategy: "tool_output",
    },
  });
  assert.equal(envelope.payload.mode, "source_reference");
  assert.equal(envelope.payload.reference.address, "/workspace/u/runtime/ops_workdir/a.txt");
  assert.equal(validateTransferEnvelope(envelope).ok, true);
});

test("getTransferSourceReferences returns only source reference payloads with totalLines", () => {
  const intent = {
    source: "tool",
    reason: "read_file_source_reference",
    scenario: "tool",
    strategy: "tool_output",
  };
  const source = sourceReferenceTransfer({
    transferId: "tr-source-lines",
    presentationMessageId: "m-source-lines",
    identity,
    direction: "output",
    reference: { address: "/ws/a.txt", name: "a.txt", startLine: 1, endLine: 5, totalLines: 9 },
    intent,
  });
  const attachment = attachmentTransfer({
    transferId: "tr-attachment-lines",
    presentationMessageId: "m-source-lines",
    identity,
    direction: "output",
    attachments: [
      {
        identity: { attachmentId: "att-lines", sessionId: "s-lines", attachmentSource: "model" },
        name: "x.txt",
      },
    ],
    intent,
  });
  assert.deepEqual(getTransferSourceReferences([source, attachment]), [
    { address: "/ws/a.txt", name: "a.txt", startLine: 1, endLine: 5, totalLines: 9 },
  ]);
  assert.throws(
    () => attachmentTransfer({ transferId: "tr-x", identity, direction: "output", intent }),
    /invalid_attachment_transfer_attachments/,
  );
});

test("creates a source reference envelope for a canonical attachment identity", () => {
  const address = {
    attachmentId: "attachment-source-1",
    sessionId: "session-source-1",
    attachmentSource: "model",
  };
  const envelope = sourceReferenceTransfer({
    transferId: "tr-attachment-source",
    presentationMessageId: "m-attachment-source",
    identity,
    direction: "output",
    reference: { address, name: "result.txt", startLine: 1, endLine: 400 },
    intent: {
      source: "tool",
      reason: "read_file_source_reference",
      scenario: "tool",
      strategy: "tool_output",
    },
  });
  assert.deepEqual(envelope.payload.reference.address, address);
  assert.equal(validateTransferEnvelope(envelope).ok, true);
});

test("rejects inferred or incomplete attachment source addresses", () => {
  assert.throws(() =>
    sourceReferenceTransfer({
      transferId: "tr-invalid-source",
      presentationMessageId: "m-invalid-source",
      identity,
      direction: "output",
      reference: { address: { attachmentId: "attachment-source-1" }, name: "result.txt" },
      intent: {
        source: "tool",
        reason: "read_file_source_reference",
        scenario: "tool",
        strategy: "tool_output",
      },
    }),
  );
});

test("decides attachment without fallback when content exceeds limit", () => {
  assert.equal(
    decideTransfer({
      content: "12345",
      policy: { maxDirectChars: 4 },
      capabilities: { attachmentPersistence: true },
    }).mode,
    "attachment",
  );
  assert.throws(() =>
    decideTransfer({
      content: "12345",
      policy: { maxDirectChars: 4 },
      capabilities: { attachmentPersistence: false },
    }),
  );
});

test("rejects unregistered scenarios and strategies", () => {
  assert.throws(
    () => assertSemanticTransferRegistration({ scenario: "unknown", strategy: "tool_output" }),
    /semantic_transfer_scenario_not_registered/,
  );
  assert.throws(
    () => assertSemanticTransferRegistration({ scenario: "tool", strategy: "unknown" }),
    /semantic_transfer_strategy_not_registered/,
  );
  assert.throws(
    () =>
      directTransfer({
        transferId: "tr-unregistered",
        presentationMessageId: "m-unregistered",
        identity,
        direction: "output",
        intent: {
          source: "tool",
          reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
          scenario: "tool",
          strategy: "unknown",
        },
        content: "blocked",
      }),
    /semantic_transfer_strategy_not_registered/,
  );
});

test("enforces registered flow categories and business points", () => {
  assert.doesNotThrow(() =>
    assertSemanticTransferRegistration({
      scenario: "harness",
      strategy: "harness_acceptance",
      category: "acceptance",
      businessPoint: "acceptance_report",
    }),
  );
  assert.throws(
    () =>
      assertSemanticTransferRegistration({
        scenario: "harness",
        strategy: "harness_summary",
        category: "guidance",
        businessPoint: "ordinary_guidance",
      }),
    /semantic_transfer_business_point_not_registered/,
  );
});

test("tool input and output policies come from the protocol registry", () => {
  assert.equal(hasToolInputPolicy("write_file"), true);
  assert.equal(getToolInputPolicy("write_file").field, "content");
  assert.equal(getToolOutputPolicy("write_file").type, "text");
  assert.equal(getToolOutputPolicy("multimodal_gen_img").type, "attachment_bytes");
  assert.equal(getToolOutputPolicy("multimodal_gen_vid").type, "attachment_bytes");
  assert.throws(() => getToolInputPolicy("unknown"), /tool_input_policy_not_registered/);
  assert.throws(() => getToolOutputPolicy("unknown"), /tool_output_policy_not_registered/);
});

test("strict validation rejects unregistered incoming semantics", () => {
  const envelope = directTransfer({
    transferId: "strict-registration",
    presentationMessageId: "m-strict-registration",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    content: "ok",
  });
  const invalid = { ...envelope, intent: { ...envelope.intent, strategy: "unknown" } };
  assert.throws(() => assertTransferEnvelope(invalid), /semantic_transfer_strategy_not_registered/);
});

test("transfer identity key is unambiguous", () => {
  assert.notEqual(
    transferIdentityKey({ transferId: "a:b", presentationMessageId: "c" }),
    transferIdentityKey({ transferId: "a", presentationMessageId: "b:c" }),
  );
});

test("mergeTransferEnvelopes is ordered, idempotent, and rejects identity conflicts", () => {
  const envelope = directTransfer({
    transferId: "merge-1",
    presentationMessageId: "merge-message",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    content: "same",
  });
  assert.deepEqual(mergeTransferEnvelopes([envelope], envelope), [envelope]);
  const reordered = Object.fromEntries(Object.entries(structuredClone(envelope)).reverse());
  const second = { ...envelope, transferId: "merge-2" };
  const merged = mergeTransferEnvelopes([envelope, second], [reordered, envelope]);
  assert.deepEqual(merged, [envelope, second]);
  assert.equal(merged[0], envelope);
  assert.equal(Object.isFrozen(merged), true);
  assert.throws(
    () => mergeTransferEnvelopes(envelope, { ...envelope, version: -1 }),
    /invalid_transfer_envelope/,
  );
  const nestedConflict = structuredClone(envelope);
  nestedConflict.identity.producer.id = "different-producer";
  assert.throws(() => mergeTransferEnvelopes(envelope, nestedConflict), {
    code: TRANSFER_ERROR_CODE.IDENTITY_CONFLICT,
  });
  assert.throws(
    () =>
      mergeTransferEnvelopes(envelope, {
        ...envelope,
        payload: { ...envelope.payload, content: "different" },
      }),
    (error) =>
      error.code === TRANSFER_ERROR_CODE.IDENTITY_CONFLICT &&
      /^transfer_identity_conflict:/.test(error.message) &&
      isTransferIdentityConflict(error),
  );
  assert.equal(isTransferIdentityConflict(new Error("transfer_identity_conflict:x")), false);
});

test("attachment references have one canonical conflict-aware projection", () => {
  const envelope = attachmentTransfer({
    transferId: "refs-1",
    presentationMessageId: "refs-message",
    identity,
    direction: "output",
    intent: {
      source: "tool",
      reason: TRANSFER_REASON.SEMANTIC_TRANSFER_TOOL_RESULT,
      scenario: "tool",
      strategy: "tool_output",
    },
    attachments: [
      {
        identity: { attachmentId: "ref-1", sessionId: "s1", attachmentSource: "model" },
        name: "result.txt",
      },
    ],
  });
  assert.equal(getTransferAttachmentReferences([envelope, envelope]).length, 1);
});
