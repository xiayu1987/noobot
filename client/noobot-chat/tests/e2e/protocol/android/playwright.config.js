/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import "@noobot/shared/testing/runtime-params";
import { defineConfig } from "@playwright/test";
import { PROTOCOL_TIMEOUTS } from "../helpers/protocol-timeouts.js";
import { randomUUID } from "node:crypto";

process.env.NOOBOT_E2E_RUN_ID ??= randomUUID();
const root = `../../../../../../test-results/native-android-${process.env.NOOBOT_E2E_RUN_ID}`;
export default defineConfig({
  testDir: ".",
  testMatch: "*.spec.js",
  forbidOnly: true,
  workers: 1,
  retries: 0,
  timeout: PROTOCOL_TIMEOUTS.model,
  expect: { timeout: 15000 },
  outputDir: `${root}/raw`,
  reporter: [["line"], ["json", { outputFile: `${root}/status.json` }]],
});
