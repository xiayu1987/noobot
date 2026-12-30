/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { classifyAccessibilityRisk } from "../src/index.js";

test("accessibility risk uses bound node evidence and prioritizes restrictions", () => {
  for (const [operation, node, expected] of [
    ["snapshot", undefined, "low"],
    ["scroll", { restricted: true }, "critical"],
    ["selectText", { redacted: true }, "critical"],
    ["setText", { editable: true, labelTruncated: true }, "critical"],
    ["setText", { editable: true, viewId: "password" }, "critical"],
    ["click", { label: "发送", viewId: "payment" }, "critical"],
    ["click", { label: "发送" }, "high"],
    ["setText", { editable: true, label: "确认支付" }, "critical"],
    ["click", { label: "Share" }, "high"],
    ["click", { label: "Search field" }, "medium"],
    ["click", { label: "Search results" }, "critical"],
    ["click", { label: "搜索" }, "medium"],
    ["click", undefined, "critical"],
    ["setText", { editable: true }, "medium"],
    ["screenshot", undefined, "high"],
  ])
    assert.equal(classifyAccessibilityRisk({ operation, node }), expected, operation);
});
