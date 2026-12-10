/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath, normalizeSlashPath } from "./platform.js";
import { text } from "@noobot/shared/value";

export const TASK_PATH_KINDS = Object.freeze({
  INPUT: "input",
  OUTPUT: "output",
  TEMP: "temp",
});
const TASK_PATH_KIND_SET = new Set(Object.values(TASK_PATH_KINDS));

function normalizeTaskPathKind(kind = "") {
  const normalized = text(kind).toLowerCase();
  if (!TASK_PATH_KIND_SET.has(normalized))
    throw new TypeError("task path kind must be input, output, or temp");
  return normalized;
}

export function normalizeTaskPathRelative(
  relative = "",
  { allowRoot = false, label = "task path" } = {},
) {
  const source = normalizeSlashPath(relative);
  const segments = source.split("/");
  const isAbsolute = source.startsWith("/") || /^[a-z]:\//i.test(source);
  const hasParentTraversal = segments.includes("..");
  const normalized = segments.filter((segment) => segment && segment !== ".").join("/");
  if (isAbsolute || hasParentTraversal || (!normalized && !allowRoot)) {
    throw new Error(
      `${text(label) || "task path"} must be a safe relative path without parent traversal`,
    );
  }
  return normalized;
}

export function createTaskPath({ kind = "", relative = "", allowRoot = false } = {}) {
  const normalizedKind = normalizeTaskPathKind(kind);
  const normalizedRelative = normalizeTaskPathRelative(relative, { allowRoot });
  return `${normalizedKind}://${normalizedRelative}`;
}

export function parseTaskPath(value = "", { kind = "", allowRoot = false } = {}) {
  const normalizedText = text(value);
  const match = /^([a-z]+):\/\/(.*)$/.exec(normalizedText);
  if (!match) throw new Error("task path token is required");
  const normalizedKind = normalizeTaskPathKind(match[1]);
  if (kind && normalizedKind !== normalizeTaskPathKind(kind))
    throw new Error(`${kind} task path token is required`);
  const relative = normalizeTaskPathRelative(match[2], { allowRoot });
  return Object.freeze({
    token: `${normalizedKind}://${relative}`,
    kind: normalizedKind,
    relative,
  });
}

export function isTaskPath(value = "", { kind = "", allowRoot = true } = {}) {
  try {
    parseTaskPath(value, { kind, allowRoot });
    return true;
  } catch {
    return false;
  }
}

export function resolveTaskPath({ token = "", roots = {}, kind = "", allowRoot = false } = {}) {
  const parsed = parseTaskPath(token, { kind, allowRoot });
  const root = text(roots?.[parsed.kind]);
  if (!root) throw new Error(`${parsed.kind} task path root is required`);
  const resolvedRoot = filePath.resolve(root);
  const resolvedPath = parsed.relative
    ? filePath.resolve(resolvedRoot, parsed.relative)
    : resolvedRoot;
  const relative = filePath.relative(resolvedRoot, resolvedPath);
  if (
    relative === ".." ||
    relative.startsWith(`..${filePath.sep}`) ||
    filePath.isAbsolute(relative)
  ) {
    throw new Error("task path is outside its root");
  }
  return Object.freeze({ ...parsed, root: resolvedRoot, path: resolvedPath });
}

function replaceStandaloneRoot(inputText, hostRoot, taskRoot) {
  const segments = [];
  let tailStart = 0;
  let match;
  let cursor = 0;
  while ((match = inputText.indexOf(hostRoot, cursor)) >= 0) {
    cursor = match + hostRoot.length;
    const next = inputText[cursor];
    if (next !== undefined && !/[\s"'`\][),;]/.test(next)) continue;
    segments.push(inputText.slice(tailStart, match), taskRoot);
    tailStart = cursor;
  }
  if (!segments.length) return inputText;
  segments.push(inputText.slice(tailStart));
  return segments.join("");
}

export function projectTaskPathText(value = "", mappings = []) {
  let inputText = String(value ?? "");
  const normalizedMappings = (Array.isArray(mappings) ? mappings : [])
    .map((item = {}) => {
      const sourceRoot = String(item.hostRoot || "");
      let end = sourceRoot.length;
      while (end > 0 && (sourceRoot[end - 1] === "/" || sourceRoot[end - 1] === "\\")) {
        end -= 1;
      }
      const hostRoot = sourceRoot.slice(0, end);
      const parsedTaskRoot = parseTaskPath(item.taskRoot, { allowRoot: true });
      if (parsedTaskRoot.relative) throw new Error("task projection target must be a task root");
      return { hostRoot, taskRoot: parsedTaskRoot.token };
    })
    .filter((item) => item.hostRoot && item.taskRoot)
    .sort((a, b) => b.hostRoot.length - a.hostRoot.length);
  for (const { hostRoot, taskRoot } of normalizedMappings) {
    inputText = inputText
      .replaceAll(`${hostRoot}/`, taskRoot)
      .replaceAll(`${hostRoot}\\`, taskRoot);
    inputText = replaceStandaloneRoot(inputText, hostRoot, taskRoot);
  }
  return inputText;
}
