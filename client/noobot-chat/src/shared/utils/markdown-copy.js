/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isFunction, text } from "@noobot/shared/value";
import BASE_TOKENS from "@noobot/client-shared/styles/tokens/base.css?raw";
import TYPOGRAPHY_TOKENS from "@noobot/client-shared/styles/tokens/typography.css?raw";
import LAYOUT_TOKENS from "@noobot/client-shared/styles/tokens/core/layout.css?raw";

export const MARKDOWN_COPY_ERROR_CODES = Object.freeze({
  noCopyableContent: "noCopyableContent",
  noCopyableText: "noCopyableText",
  clipboardUnavailable: "clipboardUnavailable",
});

function markdownCopyError(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

const MARKDOWN_EXPORT_TOKENS = [BASE_TOKENS, TYPOGRAPHY_TOKENS, LAYOUT_TOKENS].join("\n");

function applyInlineStylesForCopy(htmlContent) {
  const wrapper = document.createElement("div");
  wrapper.className = "markdown-export-container";
  wrapper.innerHTML = htmlContent;
  for (const node of wrapper.querySelectorAll("[style]")) {
    node.style.removeProperty("background");
    node.style.removeProperty("background-color");
    if (!node.style.length) node.removeAttribute("style");
  }
  const setStyle = (elementNode, styleMap) => {
    for (const [property, value] of Object.entries(styleMap)) {
      elementNode.style.setProperty(property, value);
    }
  };

  wrapper.querySelectorAll("p").forEach((elementNode) => {
    setStyle(elementNode, { margin: "0 0 var(--noobot-space-lg)" });
  });
  wrapper.querySelectorAll("a").forEach((elementNode) => {
    setStyle(elementNode, { color: "var(--noobot-base-blue-600)", "text-decoration": "none" });
  });
  wrapper.querySelectorAll("pre").forEach((elementNode) => {
    setStyle(elementNode, {
      background: "var(--noobot-base-slate-800)",
      color: "var(--noobot-base-slate-200)",
      border: "1px solid var(--noobot-base-slate-200)",
      "border-radius": "var(--noobot-radius-xs)",
      padding: "var(--noobot-space-lg)",
      "overflow-x": "auto",
      margin: "var(--noobot-space-lg) 0",
    });
  });
  wrapper.querySelectorAll("code").forEach((elementNode) => {
    const block = elementNode.closest("pre");
    setStyle(elementNode, {
      background: block ? "transparent" : "var(--noobot-base-slate-100)",
      color: block ? "inherit" : "var(--noobot-base-slate-900)",
      padding: block ? "0" : "var(--noobot-space-3xs) var(--noobot-space-xs)",
      "font-size": "var(--noobot-font-size-sm)",
      "border-radius": "var(--noobot-radius-xs)",
      "font-family": "var(--noobot-font-mono)",
    });
  });
  wrapper.querySelectorAll("table").forEach((elementNode) => {
    setStyle(elementNode, {
      width: "100%",
      "border-collapse": "collapse",
      margin: "var(--noobot-space-lg) 0",
      "font-size": "var(--noobot-font-size-md)",
      border: "1px solid var(--noobot-base-slate-200)",
    });
  });
  wrapper.querySelectorAll("th, td").forEach((elementNode) => {
    setStyle(elementNode, {
      border: "1px solid var(--noobot-base-slate-200)",
      padding: "var(--noobot-space-sm) var(--noobot-space-md)",
      "text-align": "left",
      "vertical-align": "top",
    });
  });
  wrapper.querySelectorAll("th").forEach((elementNode) => {
    setStyle(elementNode, {
      background: "var(--noobot-base-indigo-50)",
      "font-weight": "var(--noobot-font-weight-semibold)",
    });
  });
  wrapper.querySelectorAll("ul, ol").forEach((elementNode) => {
    setStyle(elementNode, {
      margin: "var(--noobot-space-sm) 0 var(--noobot-space-lg) var(--noobot-export-inset)",
      "padding-left": "var(--noobot-space-xl)",
    });
  });
  wrapper.querySelectorAll("li").forEach((elementNode) => {
    setStyle(elementNode, {
      margin: "var(--noobot-space-2xs) 0",
      "line-height": "var(--noobot-line-height-loose)",
    });
  });
  wrapper.querySelectorAll(".mermaid").forEach((elementNode) => {
    setStyle(elementNode, {
      margin: "var(--noobot-space-lg) 0",
      padding: "var(--noobot-space-md)",
      "text-align": "center",
      border: "1px solid var(--noobot-base-slate-200)",
      "border-radius": "var(--noobot-radius-xs)",
      background: "var(--noobot-base-white)",
      "overflow-x": "auto",
      "max-width": "760px",
    });
  });
  wrapper.querySelectorAll("svg").forEach((elementNode) => {
    setStyle(elementNode, {
      "max-width": "100%",
      margin: "0 auto",
      height: "auto",
      display: "block",
    });
    if (elementNode.closest(".mermaid")) elementNode.style.width = "100%";
  });
  return wrapper.outerHTML;
}

function buildHtmlDocumentForCopy(htmlBodyContent = "") {
  const normalizedHtmlBodyContent = text(htmlBodyContent);
  return `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Noobot Markdown Preview</title>
  <style>
${MARKDOWN_EXPORT_TOKENS}
    body { margin: 0; padding: var(--noobot-space-xl); background: var(--noobot-base-white); }
    .markdown-export-container {
      --noobot-export-inset: calc(var(--noobot-space-md) * 2);
      color: var(--noobot-base-slate-800); font-size: var(--noobot-font-size-lg);
      line-height: var(--noobot-line-height-loose); overflow-wrap: break-word;
      font-family: var(--noobot-font-sans);
      padding: var(--noobot-export-inset); max-width: 900px; margin: 0 auto;
    }
    hr { height: 1px; margin: var(--noobot-space-2xl) 0; background-color: var(--noobot-base-slate-200); border: 0; }
    h1, h2, h3, h4 { margin-top: var(--noobot-space-2xl); margin-bottom: var(--noobot-space-xl); font-weight: var(--noobot-font-weight-semibold); color: var(--noobot-base-slate-900); }
    h1, h2 { font-size: var(--noobot-font-size-lg); border-bottom: 1px solid var(--noobot-base-slate-200); padding-bottom: 0.3em; }
    blockquote { margin: var(--noobot-space-xl) 0; padding: var(--noobot-space-lg) var(--noobot-space-xl); color: var(--noobot-base-slate-500); background-color: var(--noobot-base-slate-50); border-left: 4px solid var(--noobot-base-slate-200); font-style: italic; }
    tr:nth-child(even) td { background: var(--noobot-base-slate-50); }
    ul li::marker { color: var(--noobot-base-blue-400); }
    ol li::marker { color: var(--noobot-base-blue-400); font-weight: var(--noobot-font-weight-semibold); }
    .mermaid-render-error { color: var(--noobot-base-red-500); background: var(--noobot-base-red-100); border: 1px solid var(--noobot-base-red-200); border-radius: var(--noobot-radius-xs); padding: var(--noobot-space-md); white-space: pre-wrap; }
  </style>
</head>
<body>
${normalizedHtmlBodyContent}
</body>
</html>`;
}

function writeClipboardData(clipboardEntries) {
  if (!isFunction(document.execCommand))
    throw markdownCopyError(MARKDOWN_COPY_ERROR_CODES.clipboardUnavailable);
  const selectionHost = document.createElement("textarea");
  selectionHost.value = clipboardEntries["text/plain"];
  selectionHost.setAttribute("readonly", "");
  selectionHost.setAttribute("aria-hidden", "true");
  selectionHost.style.position = "fixed";
  selectionHost.style.top = "0";
  selectionHost.style.left = "0";
  selectionHost.style.opacity = "0";
  selectionHost.style.pointerEvents = "none";
  const previousFocus = document.activeElement;
  let copyEventResult;
  const writeEntries = (copyEvent) => {
    copyEvent.preventDefault();
    if (!copyEvent.clipboardData || !copyEvent.defaultPrevented) return;
    try {
      for (const [mimeType, value] of Object.entries(clipboardEntries)) {
        copyEvent.clipboardData.setData(mimeType, value);
      }
      copyEventResult = { ok: true };
    } catch (error) {
      copyEventResult = { ok: false, error };
    }
  };
  document.body.appendChild(selectionHost);
  try {
    selectionHost.select();
    document.addEventListener("copy", writeEntries, { capture: true, once: true });
    const accepted = document.execCommand("copy");
    if (copyEventResult && !copyEventResult.ok) throw copyEventResult.error;
    if (!accepted || !copyEventResult)
      throw markdownCopyError(MARKDOWN_COPY_ERROR_CODES.clipboardUnavailable);
  } finally {
    document.removeEventListener("copy", writeEntries, { capture: true });
    selectionHost.remove();
    if (previousFocus instanceof HTMLElement) previousFocus.focus();
  }
}

export function copyMarkdownRichAsHtmlPage({ html, markdownText }) {
  const rawHtml = text(html);
  if (!rawHtml) throw markdownCopyError(MARKDOWN_COPY_ERROR_CODES.noCopyableContent);
  const htmlPageContent = buildHtmlDocumentForCopy(applyInlineStylesForCopy(rawHtml));

  writeClipboardData({ "text/plain": String(markdownText), "text/html": htmlPageContent });
}

export function copyMarkdownText(markdownText) {
  const normalizedText = String(markdownText);
  if (!normalizedText.trim()) throw markdownCopyError(MARKDOWN_COPY_ERROR_CODES.noCopyableText);
  writeClipboardData({ "text/plain": normalizedText });
}
