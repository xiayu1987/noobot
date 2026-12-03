/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mayReplayModelRequest } from "../src/index.js";

test("discardable output does not bypass cancellation or the shared attempt budget", () => {
  const base = { outputObserved: true, attempts: 1, maxAttempts: 3 };
  assert.equal(mayReplayModelRequest(base), false);
  assert.equal(mayReplayModelRequest({ ...base, outputResettable: true }), true);
  assert.equal(mayReplayModelRequest({ ...base, outputResettable: true, attempts: 3 }), false);
  assert.equal(
    mayReplayModelRequest({ ...base, outputResettable: true, signal: AbortSignal.abort() }),
    false,
  );
  assert.equal(mayReplayModelRequest({ ...base, outputObserved: false }), true);
});
