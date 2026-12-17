import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { inspectTermuxExecution, listRecoverableTermuxExecutions } from "../../src/tools/execution/runtime/termux-bridge.mjs";

test("persisted Termux executions can be inspected without replay", async (context) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "noobot-termux-bridge-"));
  context.after(() => rm(directory, { recursive: true, force: true }));
  const previous = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = directory;
  context.after(() => {
    if (previous === undefined) delete process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
    else process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = previous;
  });
  const runningId = "55a1a143-f0ef-46c6-b896-f6bc5de23f8a";
  const completedId = "7b5682b0-f1c0-4a92-95ef-3e64ea083ae7";
  await writeFile(path.join(directory, `${runningId}.state.json`), JSON.stringify({ id: runningId, state: "unknown" }));
  await writeFile(path.join(directory, `${completedId}.state.json`), JSON.stringify({ id: completedId, state: "completed" }));
  await writeFile(path.join(directory, `${completedId}.result.json`), JSON.stringify({ exitCode: 0 }));

  assert.deepEqual(await inspectTermuxExecution(completedId), {
    state: { id: completedId, state: "completed" }, result: { exitCode: 0 },
  });
  assert.deepEqual(await listRecoverableTermuxExecutions(), [
    { id: runningId, state: { id: runningId, state: "unknown" }, result: null },
  ]);
  await assert.rejects(inspectTermuxExecution("../../not-an-id"), /execution_id_invalid/);
});
