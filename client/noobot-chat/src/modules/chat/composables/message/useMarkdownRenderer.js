/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  createMarkdownRenderer,
  normalizeMermaidMarkdown,
  looksLikeMermaidLine,
} from "../../../../shared/utils/markdown-renderer.js";
import { provideExtensionValues } from "../../../../extensions/extension-registry.js";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";
import { attachmentInlineRefPlugin } from "./attachmentInlineRefPlugin.js";
import { isFunction, text } from "@noobot/shared/value";

function collapseMarkerNames() {
  return ["NOOBOT_COLLAPSE", ...provideExtensionValues(EXTENSION_POINTS.MARKDOWN_COLLAPSE_MARKERS)]
    .map((value) => text(value))
    .filter(Boolean);
}

const md = createMarkdownRenderer();
attachmentInlineRefPlugin(md);

function escapeHtmlAttribute(value = "") {
  return String(value || "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function normalizeCssModifier(value = "") {
  return (
    text(value)
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "unknown"
  );
}

function parseMarkerAttributes(input = "") {
  const attrs = {};
  const inputText = String(input || "");
  const attrRe = /([A-Za-z0-9_-]+)="([^"]*)"/g;
  let match = attrRe.exec(inputText);
  while (match) {
    attrs[match[1]] = match[2]
      .replace(/&quot;/g, '"')
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
    match = attrRe.exec(inputText);
  }
  return attrs;
}

export function outOfSessionRenderContext(translate) {
  return {
    attachmentRefIndex: null,
    linkSnapshots: [],
    messageIndex: 0,
    workspaceRootDirectory: null,
    translate,
  };
}

function assertRenderContext(renderContext) {
  const { attachmentRefIndex, linkSnapshots, messageIndex, workspaceRootDirectory, translate } =
    renderContext ?? {};
  if (attachmentRefIndex !== null && !(attachmentRefIndex instanceof Map)) {
    throw new TypeError("renderMarkdown requires attachmentRefIndex: Map | null");
  }
  if (!Array.isArray(linkSnapshots)) {
    throw new TypeError("renderMarkdown requires linkSnapshots: array");
  }
  if (!Number.isInteger(messageIndex) || messageIndex < 0) {
    throw new TypeError("renderMarkdown requires messageIndex: non-negative integer");
  }
  if (workspaceRootDirectory !== null && typeof workspaceRootDirectory !== "string") {
    throw new TypeError("renderMarkdown requires workspaceRootDirectory: string | null");
  }
  if (!isFunction(translate)) {
    throw new TypeError("renderMarkdown requires translate: function");
  }
  return { attachmentRefIndex, linkSnapshots, messageIndex, workspaceRootDirectory, translate };
}

function renderMarkdownSegment(inputText = "", renderEnv = {}) {
  const content = String(inputText || "");
  if (!content.trim()) return "";
  if (renderEnv.resourceSelections instanceof Set) {
    md.parse(normalizeMermaidMarkdown(content), renderEnv);
    return "";
  }
  return md.render(normalizeMermaidMarkdown(content), renderEnv);
}

function buildCollapseHtml({ attrs = {}, innerMarkdown = "", renderEnv = {} } = {}) {
  const kind = text(attrs.kind) || "unknown";
  const kindClass = normalizeCssModifier(kind);
  const title = String(attrs.title || kind).trim() || kind;
  const defaultState = (text(attrs.default) || "closed").toLowerCase();
  const openAttr = defaultState === "open" ? " open" : "";
  const renderedInner = renderMarkdownSegment(innerMarkdown, renderEnv);
  return [
    `<details class="noobot-collapse noobot-collapse--${escapeHtmlAttribute(kindClass)}" data-noobot-collapse="${escapeHtmlAttribute(kind)}"${openAttr}>`,
    `<summary>${escapeHtmlAttribute(title)}</summary>`,
    `<div class="noobot-collapse__body">${renderedInner}</div>`,
    "</details>",
  ].join("\n");
}

function shouldHideCollapse({ attrs = {} } = {}) {
  const kind = text(attrs.kind);
  return kind === "latest_complete_summary" || kind === "acceptance";
}

function indexCollapseBlocks(lines, startRe, endRe) {
  const blocks = new Map();
  const endsByKind = new Map();
  let nextEnd = Infinity;
  let nextUntypedEnd = Infinity;
  for (let index = lines.length - 1; index >= 0; index -= 1) {
    const endMatch = lines[index].match(endRe);
    if (endMatch) {
      const kind = text(parseMarkerAttributes(endMatch[1] || "").kind);
      endsByKind.set(kind, index);
      nextEnd = index;
      if (!kind) nextUntypedEnd = index;
      continue;
    }
    const startMatch = lines[index].match(startRe);
    if (!startMatch) continue;
    const attrs = parseMarkerAttributes(startMatch[1] || "");
    const kind = text(attrs.kind);
    const endIndex = kind ? Math.min(endsByKind.get(kind) ?? Infinity, nextUntypedEnd) : nextEnd;
    if (Number.isFinite(endIndex)) blocks.set(index, { attrs, endIndex });
  }
  return blocks;
}

function renderCollapsibleMarkdown(rawText = "", renderEnv = {}) {
  const source = String(rawText || "");
  const markerNames = collapseMarkerNames();
  if (!markerNames.some((markerName) => source.includes(`<<<${markerName}:start`))) {
    return renderMarkdownSegment(source, renderEnv);
  }
  const markerPattern = markerNames.join("|");
  const collapseStartRe = new RegExp(`^\\s*<<<(?:${markerPattern}):start\\s+([\\s\\S]*?)>>>\\s*$`);
  const collapseEndRe = new RegExp(`^\\s*<<<(?:${markerPattern}):end(?:\\s+([\\s\\S]*?))?>>>\\s*$`);
  const lines = source.split(/\r?\n/);
  const blocks = indexCollapseBlocks(lines, collapseStartRe, collapseEndRe);
  const renderedParts = [];
  let plainBuffer = [];

  const flushPlain = () => {
    if (!plainBuffer.length) return;
    renderedParts.push(renderMarkdownSegment(plainBuffer.join("\n"), renderEnv));
    plainBuffer = [];
  };

  for (let index = 0; index < lines.length; index += 1) {
    const currentLine = lines[index] || "";
    const block = blocks.get(index);
    if (!block) {
      plainBuffer.push(currentLine);
      continue;
    }

    const { attrs, endIndex } = block;

    flushPlain();
    if (!shouldHideCollapse({ attrs })) {
      renderedParts.push(
        buildCollapseHtml({
          attrs,
          innerMarkdown: lines.slice(index + 1, endIndex).join("\n"),
          renderEnv,
        }),
      );
    }
    index = endIndex;
  }

  flushPlain();
  return renderedParts.join("\n");
}

export function messageResourceSelections(content, workspaceRootDirectory) {
  const resourceSelections = new Set();
  renderCollapsibleMarkdown(content, { resourceSelections, workspaceRootDirectory });
  return resourceSelections;
}

export function useMarkdownRenderer() {
  function renderMarkdown(inputText, renderContext) {
    if (typeof inputText !== "string") {
      throw new TypeError("renderMarkdown requires markdown text: string");
    }
    return renderCollapsibleMarkdown(inputText, assertRenderContext(renderContext));
  }

  return {
    renderMarkdown,
    normalizeMermaidMarkdown,
    looksLikeMermaidLine,
    renderCollapsibleMarkdown,
  };
}
