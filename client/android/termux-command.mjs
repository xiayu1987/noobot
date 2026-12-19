/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

import { bashRequest, checkAvailable, readRecord, stage } from "./device-bridge.mjs";
const command = process.argv[2];
const [timeout = timing.resultMs] = process.argv.slice(3);
if (!command || !Number.isSafeInteger(Number(timeout)) || Number(timeout) <= 0)
  throw new Error("Expected a command and a positive timeout in milliseconds");
if (!checkAvailable()) throw new Error("execution_termux_unavailable");
const directory = new URL("./build/", import.meta.url);
await mkdir(directory, { recursive: true });
const request = bashRequest(["--login", "-c", command]);
const { id } = request;
stage(request);
const deadline = Date.now() + Number(timeout);
let result;
while (!(result = readRecord(id, "result"))) {
  if (Date.now() >= deadline)
    throw new Error(`Termux callback deadline exceeded for ${id}. The command was not restarted.`);
  await delay(timing.callbackMs);
}
const output = JSON.stringify(result, null, 2);
await writeFile(new URL(`${id}.result.json`, directory), output);
console.log(output);
process.exitCode = result.exitCode === 0 && !result.error ? 0 : 1;
