/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { cleanTextUniversal } from "../../../src/shared/utils/text-cleaner.js";

test("cleanTextUniversal plain text", () => {
  const result = cleanTextUniversal("  hello   world  \n\n\n  foo  bar  ", { format: "text" });
  assert.ok(result.includes("hello"));
  assert.ok(result.includes("world"));
  assert.ok(result.includes("foo"));
  assert.ok(result.includes("bar"));
});

test("cleanTextUniversal strips markdown headers and links", () => {
  const externalLink = new URL("/", `http:${"//"}example.com`).href;
  const result = cleanTextUniversal(`# Title\n\n[link](${externalLink})\n\n- item1\n- item2`, {
    format: "markdown",
  });
  assert.ok(!result.includes("#"));
  assert.ok(!result.includes(externalLink));
  assert.ok(!result.includes("- "));
});

test("cleanTextUniversal strips code blocks and inline code", () => {
  const result = cleanTextUniversal("Before ```code block``` after `inline` end", {
    format: "markdown",
  });
  assert.ok(!result.includes("```"));
  assert.ok(!result.includes("`"));
});

test("cleanTextUniversal auto-detects markdown", () => {
  const result = cleanTextUniversal("# Heading\n\nSome text", { format: "auto" });
  assert.ok(!result.includes("#"));
});

test("cleanTextUniversal honors explicit format and prefers HTML during auto detection", () => {
  const input = "<p>Visible text</p>";
  assert.equal(cleanTextUniversal(input, { format: "text", contentType: "text/html" }), input);
  assert.equal(cleanTextUniversal(input, { contentType: "text/markdown" }), "Visible text");
  assert.equal(cleanTextUniversal("- item", { contentType: "text/markdown" }), "item");
});

test("cleanTextUniversal auto-detects plain text", () => {
  const result = cleanTextUniversal("Just plain text", { format: "auto" });
  assert.equal(result, "Just plain text");
});

test("cleanTextUniversal respects maxChars", () => {
  const longText = "A".repeat(200);
  const result = cleanTextUniversal(longText, { format: "text", maxChars: 50 });
  assert.ok(result.length <= 50);
});

test("cleanTextUniversal clips before removing duplicate lines", () => {
  const input = "alpha\nalpha\nbeta\nnext";
  assert.equal(cleanTextUniversal(input, { maxChars: 14 }), "alpha\nbe");
  assert.equal(cleanTextUniversal(input, { maxChars: 0 }), "");
});

test("cleanTextUniversal filters noise lines", () => {
  const result = cleanTextUniversal("Real content\n广告\nCopyright 2026\nMore content", {
    format: "text",
  });
  assert.ok(result.includes("Real content"));
  assert.ok(!result.includes("广告"));
  assert.ok(!result.toLowerCase().includes("copyright"));
});
