/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { initializeServiceRuntimeParams } from "./bootstrap/initialize-runtime-params.js";

try {
  await initializeServiceRuntimeParams({
    argv: process.argv,
    cwd: process.cwd(),
    env: process.env,
  });
} catch (error) {
  console.error(error);
  process.exit(1);
}
await import("./app-runtime.js");
