/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  requireSessionDisplayResourceRequest,
  requireSessionDisplayResourceResponse,
  sessionDisplayResourceCursorScope,
} from "../src/session-display-resources.js";

const request = (resource = { kind: "turn", cursor: null }) => ({
  sessionId: "s",
  snapshotCursor: { token: "snapshot", scope: "display-snapshot" },
  message: { role: "assistant", id: "presentation", turnScopeId: "turn" },
  resource,
  limit: 8,
  maxBytes: 4096,
});

test("resource budgets do not require an unrelated message-page cursor", () => {
  for (const resource of [
    { kind: "turn", cursor: null },
    {
      kind: "turn",
      cursor: {
        scope: sessionDisplayResourceCursorScope(request()),
        orderOffset: 0,
        sourceAfter: 4,
      },
    },
    { kind: "key", key: "locator:workspace:a" },
  ])
    assert.equal(requireSessionDisplayResourceRequest(request(resource)).resource, resource);
});

test("resource selection rejects invalid budgets, cursors and snapshot scopes", () => {
  for (const change of [
    { after: 0 },
    { limit: 0 },
    { maxBytes: 0 },
    { snapshotCursor: { token: "snapshot", scope: "artifacts" } },
    { resource: { kind: "turn", cursor: { orderOffset: -1, sourceAfter: 0 } } },
    { resource: { kind: "key", key: "k", latest: false } },
    { resource: { kind: "key", key: "k" }, limit: 1 },
  ])
    assert.throws(() => requireSessionDisplayResourceRequest({ ...request(), ...change }));
});

test("explicit resource absence differs from invalid or oversized responses", () => {
  const selection = request({ kind: "key", key: "absent" });
  const page = {
    generation: 1,
    position: "position",
    records: [],
    nextCursor: null,
    boundMessageUid: null,
  };
  assert.equal(requireSessionDisplayResourceResponse(page, selection), page);
  assert.throws(() =>
    requireSessionDisplayResourceResponse({ ...page, boundMessageUid: "missing" }, selection),
  );
  assert.throws(() => requireSessionDisplayResourceResponse(page, { ...selection, maxBytes: 1 }));
  assert.throws(() =>
    requireSessionDisplayResourceResponse({ ...page, nextCursor: {} }, selection),
  );
  assert.throws(() =>
    requireSessionDisplayResourceResponse(
      { ...page, records: [{ messageUid: "m", content: "body" }] },
      selection,
    ),
  );
});

test("resource continuations are isolated by session, snapshot, message and selection", () => {
  const selection = request();
  const cursor = {
    scope: sessionDisplayResourceCursorScope(selection),
    orderOffset: 0,
    sourceAfter: 4,
  };
  const continued = { ...selection, resource: { kind: "turn", cursor } };
  assert.equal(requireSessionDisplayResourceRequest(continued), continued);
  for (const change of [
    { sessionId: "other" },
    { snapshotCursor: { token: "other", scope: "display-snapshot" } },
    { message: { ...selection.message, id: "other" } },
    { message: { ...selection.message, turnScopeId: "other" } },
    { resource: { kind: "sources", key: "other", cursor } },
  ])
    assert.throws(() => requireSessionDisplayResourceRequest({ ...continued, ...change }));
});
