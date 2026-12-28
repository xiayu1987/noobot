/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { createServiceBotAccess } from "../services/service-bot-access.js";

test("superseding activation at last lease release keeps the current runtime available", async (t) => {
  const bot = { session: {} };
  const access = createServiceBotAccess({ getBot: () => bot });
  const release = access.retainBackgroundTask();
  const controller = new AbortController();
  const retire = t.mock.fn();
  const pending = access.withRetirement(retire, { idleSignal: controller.signal });
  release();
  controller.abort();
  await assert.rejects(pending, (error) => error === controller.signal.reason);
  assert.equal(retire.mock.callCount(), 0);
  assert.equal(await access.runOperation(() => access.session), bot.session);
  await access.withRetirement(retire, { idleSignal: new AbortController().signal });
  assert.equal(retire.mock.callCount(), 1);
});
