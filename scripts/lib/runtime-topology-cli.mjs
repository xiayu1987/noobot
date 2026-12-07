#!/usr/bin/env node
/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import path from "node:path";
import { parseArgs } from "node:util";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  listeningPorts,
  resolveLauncherEnvironment,
  resolveRuntimeTopology,
} from "@noobot/runtime-topology-protocol/ports";

import { readServiceStartupEnv } from "../../service/bootstrap/startup-environment.js";

const [mode = "--json", ...args] = process.argv.slice(2);
const { values } = parseArgs({ args, options: { "service-dir": { type: "string" } } });
const serviceDir = values["service-dir"];
const env =
  serviceDir === undefined
    ? process.env
    : readServiceStartupEnv({ cwd: path.resolve(serviceDir), env: process.env });

if (mode === "--environment") {
  const idleSeconds = Math.ceil(TIME_THRESHOLDS.service.startupUnresponsiveTimeoutMs / 1000);
  const entries = Object.entries({
    ...resolveLauncherEnvironment(env),
    NOOBOT_STARTUP_IDLE_SECONDS: String(idleSeconds),
  });
  for (const [key, value] of entries) {
    if (/[\r\n\0]/.test(value)) throw new TypeError(`${key} must be a single-line value`);
  }
  process.stdout.write(entries.map(([key, value]) => `${key}=${value}\n`).join(""));
} else if (mode === "--ports") {
  process.stdout.write(`${listeningPorts(env).join("\n")}\n`);
} else if (mode === "--json") {
  process.stdout.write(`${JSON.stringify(resolveRuntimeTopology(env), null, 2)}\n`);
} else {
  process.stderr.write(`Unknown mode: ${mode}\n`);
  process.exit(2);
}
