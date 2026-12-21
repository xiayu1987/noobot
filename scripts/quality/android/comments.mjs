/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import vueParser from "vue-eslint-parser";
import { offsetLine } from "../repository-files.mjs";

export function isExcludedAndroidPath(file) {
  return (
    file.startsWith("client/android/") &&
    /\/(?:build|runtime-assets|generated|vendor|node_modules|gradle\/wrapper)\//u.test(file)
  );
}

export function isAndroidSource(file) {
  if (/^scripts\/quality\/android\/.*\.py$/u.test(file)) return true;
  return (
    file.startsWith("client/android/") &&
    !isExcludedAndroidPath(file) &&
    /(?:\.(?:[cm]?js|ts|kt|kts|java|[ch]|cpp|hpp|py|sh|gradle|xml|html|properties)|\/CMakeLists\.txt)$/u.test(
      file,
    )
  );
}

const quoted =
  /"""[\s\S]*?"""|'''[\s\S]*?'''|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/u;
const native = new RegExp(`${quoted.source}|(//[^\\r\\n]*|/\\*[\\s\\S]*?\\*/)`, "gu");
const hash = new RegExp(`${quoted.source}|(#[^\\r\\n]*)`, "gu");
const shell = new RegExp(`${quoted.source}|((?<![^\\s;|&()])#[^\\r\\n]*)`, "gu");
const markup = /<!\[CDATA\[[\s\S]*?\]\]>|(<!--[\s\S]*?-->)/gu;
const properties = /^[\t ]*([#!][^\r\n]*)/gmu;

function tokens(file) {
  if (file.endsWith(".properties")) return properties;
  if (file.endsWith(".sh")) return shell;
  if (/\.(?:py|txt)$/u.test(file)) return hash;
  if (/\.(?:xml|html)$/u.test(file)) return markup;
  return native;
}

function collect(source, text, pattern, base) {
  const comments = [];
  for (const match of text.matchAll(pattern)) {
    const value = match[1];
    if (!value) continue;
    const start = base + match.index + match[0].length - value.length;
    if (start === 0 && value.startsWith("#!") && pattern !== properties) continue;
    comments.push({
      type: /^(?:\/\*|<!--)/u.test(value) ? "Block" : "Line",
      value,
      range: [start, start + value.length],
      loc: { start: { line: offsetLine(source, start) } },
    });
  }
  return comments;
}

export function androidComments(source, file) {
  const comments = collect(source, source, tokens(file), 0);
  if (!file.endsWith(".html")) return comments;
  for (const match of source.matchAll(/<(script|style)\b[^>]*>([\s\S]*?)<\/\1>/dgiu)) {
    const body = match[2];
    const base = match.indices[2][0];
    if (match[1].toLowerCase() === "style") {
      comments.push(...collect(source, body, /(\/\*[\s\S]*?\*\/)/gu, base));
    } else {
      comments.push(...scriptComments(source, body, base));
    }
  }
  return comments;
}

function scriptComments(source, body, base) {
  const { ast } = vueParser.parseForESLint(body, {
    comment: true,
    range: true,
    loc: true,
    ecmaVersion: "latest",
    sourceType: "module",
  });
  return ast.comments.map(({ type, value, range }) => ({
    type,
    value,
    range: range.map((index) => index + base),
    loc: { start: { line: offsetLine(source, base + range[0]) } },
  }));
}
