/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { findSharedControlOverrides } from "./shared-control-selectors.js";

test("rejects Element Plus roots, internals, compound selectors and Vue style escapes", () => {
  const css = `/* .el-input__wrapper */
.layout > :is(.field, .el-input__wrapper) { display: flex; }
@media (--noobot-mobile) {
  .layout { & > .el-form-item__label { display: block; } }
}
.layout :deep(.el-input) { width: 100%; }
:global(.el-button.primary) { display: block; }
.pill.el-button--primary:hover { color: red; }
.row > .el-button + .el-button { margin-left: 0; }
.status > :is(.status-icon, .el-icon) { flex-shrink: 0; }
.layout, .noobot-action-btn:not(:disabled):hover { height: 100%; }`;
  const selectors = [
    ".layout > :is",
    "& > .el-form-item__label",
    ".layout :deep",
    ":global(.el-button",
    ".pill.el-button--primary",
    ".row > .el-button",
    ".status > :is",
    ".layout, .noobot-action-btn",
  ];
  assert.deepEqual(
    findSharedControlOverrides(css),
    selectors.map((selector) => css.indexOf(selector)),
  );
});

test("checks Vue global and double-colon selectors as well as escaped class names", () => {
  const selectors = [
    ":global(.noobot-icon-button:hover)",
    "::v-global(.noobot-action-btn)",
    ".layout ::v-deep(.el-button)",
    ".layout :slotted(.el-input)",
    ".\\65 l-button",
  ];
  const css = selectors.map((selector) => `${selector} { display: block; }`).join("\r\n");
  assert.deepEqual(
    findSharedControlOverrides(css),
    selectors.map((selector) => css.indexOf(selector)),
  );
});

test("rejects style rules targeting shared icon button variants even in local selectors", () => {
  const selectors = [
    ".toolbar .noobot-tail-btn",
    ".local.noobot-flat-icon-btn:hover",
    ":is(.local, .noobot-flat-inline-icon-btn)",
    ":deep(.noobot-copy-button)",
    ".local.noobot-icon-button--large",
  ];
  const css = selectors.map((selector) => `${selector} { width: 100%; }`).join("\n");
  assert.deepEqual(
    findSharedControlOverrides(css),
    selectors.map((selector) => css.indexOf(selector)),
  );
});

test("allows business layout, shared classes as modifiers and literal selector text", () => {
  const css = `.connector-field { min-width: 0; }
.workspace-btn:not(.noobot-icon-button) { flex: none; }
.field[data-note=".el-input__wrapper"] { display: flex; }
.layout :deep(.owned-content) { width: 100%; }
.layout ::v-deep(.noobot-icon-button) { width: 100%; }
:global(.layout .noobot-action-btn) { width: 100%; }`;
  assert.deepEqual(findSharedControlOverrides(css), []);
});
