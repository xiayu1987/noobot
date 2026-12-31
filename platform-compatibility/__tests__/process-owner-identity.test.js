/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import test from "node:test";
import { readProcessStartToken } from "../src/process.js";

test("Linux and Android owner identity excludes exited processes before they are reaped", (t) => {
  const read = fs.readFileSync;
  let state;
  t.mock.method(fs, "readFileSync", (file, ...args) => {
    if (file !== "/proc/52/stat") return read(file, ...args);
    return `52 (owner (worker)) ${[state, ...Array(18).fill("0"), "12345"].join(" ")}\n`;
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  for (const platform of ["linux", "android"]) {
    for (state of ["R", "S", "T"]) assert.equal(readProcessStartToken(52, platform), "12345");
    for (state of ["Z", "X", "x"]) assert.equal(readProcessStartToken(52, platform), "");
  }
});
