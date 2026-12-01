/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { storageTextByteLength as nodeBytes } from "../src/storage-text.node.js";
import { storageTextByteLength as browserBytes } from "../src/storage-text.js";

test("storage text byte counts agree across runtimes for every UTF-16 code unit", () => {
  const values = ["", "ascii\n", "汉字😀", "\ud800x\udfff", "\ud800\udc00"];
  for (let start = 0; start < 65536; start += 256)
    values.push(String.fromCharCode(...Array.from({ length: 256 }, (_, i) => start + i)));
  for (const value of values) assert.equal(nodeBytes(value), browserBytes(value));
});
