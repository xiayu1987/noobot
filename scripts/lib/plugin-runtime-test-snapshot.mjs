/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { initializePluginRuntimeParams } from "@noobot/plugin-runtime";
import { WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import { createTestRuntimeParamsDocument } from "../../shared/testing/runtime-params-document.js";

const root = await mkdtemp(path.join(os.tmpdir(), "noobot-test-runtime-params-"));
try {
  const filePath = path.join(root, WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE);
  await writeFile(filePath, JSON.stringify(createTestRuntimeParamsDocument()));
  await initializePluginRuntimeParams({ filePath });
} finally {
  await rm(root, { recursive: true, force: true });
}
