/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  addHit,
  defineCheck,
  emptyRuleMeasurements,
  runCheckWhenMain,
} from "./quality/check-protocol.mjs";
import { parseSource, snippet, walk } from "./quality/source-ast.mjs";
import { getFirstPartyCodeFiles, isTestFilePath } from "./quality/source-inventory.mjs";

const root = path.resolve(import.meta.dirname, "..");
const CLIENT_SOURCE_PREFIX = "client/noobot-chat/src/";
const FUNCTION_TYPES = new Set([
  "FunctionDeclaration",
  "FunctionExpression",
  "ArrowFunctionExpression",
]);
const FETCHER_NAME = /fetch(er)?$/i;

function isEmptyObject(node) {
  return node?.type === "ObjectExpression" && node.properties.length === 0;
}

function isEmptyDependencyBag(param) {
  return (
    param.type === "AssignmentPattern" &&
    param.left.type === "ObjectPattern" &&
    isEmptyObject(param.right)
  );
}

export function measureSource(source, filename, measurements = emptyRuleMeasurements(CHECK)) {
  function record(rule, node) {
    const { line, code } = snippet(source, node);
    addHit(measurements[rule], { file: filename, line, message: code });
  }
  function inspectParameters(params) {
    for (const param of params) {
      if (isEmptyDependencyBag(param)) record("emptyDependencyBag", param);
    }
  }
  walk(parseSource(source, filename), null, (node) => {
    if (FUNCTION_TYPES.has(node.type)) return inspectParameters(node.params);
    if (node.type === "CallExpression" && node.optional && node.callee.type === "Identifier") {
      record("optionalDependencyCall", node);
      return;
    }
    const isFallback = node.type === "LogicalExpression" && ["||", "??"].includes(node.operator);
    if (isFallback && node.left.type === "Identifier" && FETCHER_NAME.test(node.left.name)) {
      record("fetcherFallback", node);
    }
  });
  return measurements;
}

export function includesFile(file) {
  return file.startsWith(CLIENT_SOURCE_PREFIX) && !isTestFilePath(file);
}

async function measure() {
  const files = await getFirstPartyCodeFiles({
    repositoryRoot: root,
    extensions: [".js", ".mjs", ".vue"],
  });
  const measurements = emptyRuleMeasurements(CHECK);
  for (const file of files.filter(includesFile)) {
    const source = await readFile(path.join(root, file), "utf8");
    measureSource(source, file, measurements);
  }
  return measurements;
}

export const CHECK = defineCheck({
  id: "injected-dependency-defaults",
  description: "client parameters and calls that make dependencies or options silently optional",
  rules: {
    emptyDependencyBag: {
      description: "({ ... } = {}) parameters, for dependency bags and option bags alike",
      hint: "require the bag at every caller; assert dependencies with requireFunctionDependencies",
    },
    optionalDependencyCall: {
      description: "name?.() calls on a bare identifier, injected or local",
      hint: "assert the callee where it is bound and call it directly",
    },
    fetcherFallback: {
      description: "fetcher || fallback expressions that silently swap the request channel",
      hint: "require the authenticated fetcher from the connection layer",
    },
  },
  exemptions: [],
  baseline: {
    emptyDependencyBag: 41,
    optionalDependencyCall: 0,
    fetcherFallback: 0,
    exemptions: 0,
  },
  measure,
});

await runCheckWhenMain(CHECK, import.meta.url);
