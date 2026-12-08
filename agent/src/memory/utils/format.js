/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { dedupeTextList } from "@noobot/memory-protocol/text";

export function renderSectionLines(
  item = {},
  { sections = [], emptyValueText } = {},
  { blankLineAfterSection = false } = {},
) {
  const lines = [];
  for (const { heading, field } of sections) {
    const values = dedupeTextList(item?.[field]);
    lines.push(heading);
    for (const value of values) lines.push(`- ${value}`);
    if (!values.length) lines.push(`- ${emptyValueText}`);
    if (blankLineAfterSection) lines.push("");
  }
  return lines;
}

export function formatDomainBlock({ createdAt = "", item = {}, schema } = {}) {
  return [
    `[${createdAt || new Date().toISOString()}]`,
    ...renderSectionLines(item, schema),
    "",
  ].join("\n");
}
