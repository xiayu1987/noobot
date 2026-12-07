/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  createPluginActivationScopeSync,
  initializePluginRuntimeParams,
  loadNoobotPluginRuntimeCandidate,
} from "@noobot/plugin-runtime";
import { replaceJsonVersion } from "../bump-version.mjs";

async function assertHarnessHookVersion(entry, basePath) {
  let handler;
  const scope = createPluginActivationScopeSync({
    entries: [entry],
    hostFactory: ({ runtimeParams }, transaction) => ({
      hooks: {
        register(point, run, { id }) {
          transaction.stage({ type: "hook", point, registrationId: id });
          handler = run;
          return () => {};
        },
      },
      runtimeParams,
    }),
  });
  try {
    const events = [];
    await handler({
      basePath,
      userId: "u1",
      deletionKey: '["s1"]',
      sessionId: "s1",
      deletedSessionIds: ["s1"],
      emitHookClientEvent: (event, data) => events.push([event, data.plugin, data.version]),
    });
    assert.deepEqual(events, [
      ["harness.session_cleanup_done", entry.manifest.name, entry.manifest.version],
    ]);
  } finally {
    scope.dispose();
  }
}

const [pluginRootDir, root] = process.argv.slice(2);
await initializePluginRuntimeParams({ pluginRootDir, filePath: path.join(root, "params.json") });
const options = { pluginRootDir, surface: "service", pluginIds: ["harness"] };
const first = await loadNoobotPluginRuntimeCandidate(options);
assert.deepEqual(first.errors, []);
const previous = first.registry.get("harness");
const index = previous.manifestPath;
await writeFile(index, replaceJsonVersion(await readFile(index, "utf8"), "99.1.3-audit"));
const second = await loadNoobotPluginRuntimeCandidate(options);
assert.deepEqual(second.errors, []);
const next = second.registry.get("harness");
assert.notEqual(previous.manifest.version, next.manifest.version);
assert.equal(previous.activate, next.activate);
await assertHarnessHookVersion(previous, root);
await assertHarnessHookVersion(next, root);
