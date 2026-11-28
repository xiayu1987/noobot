/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import {
  CONFIG_FORM_NODE_KIND,
  getConfigSections,
  isPlainObject,
} from "./configStructureContract.js";
import {
  CONFIG_DOCUMENT_SCOPE,
  projectConfigDocumentForScope,
  resolveToolBindingSettings,
  requireConfigEditDocument,
} from "@noobot/agent-config-protocol";

export const CONFIG_DOCUMENT_PATH = "config.json";

export function parseConfigDocument(text = "") {
  let parsed;
  try {
    parsed = JSON.parse(String(text || "{}"));
  } catch (error) {
    const parseError = new Error(`JSON parse error: ${error?.message || String(error)}`);
    parseError.code = "INVALID_CONFIG_JSON";
    throw parseError;
  }
  if (!isPlainObject(parsed)) {
    const shapeError = new Error("config.json root must be an object");
    shapeError.code = "INVALID_CONFIG_JSON";
    throw shapeError;
  }
  return parsed;
}

export function serializeConfigDocument(document = {}) {
  return `${JSON.stringify(document, null, 2)}\n`;
}

export function cloneConfigDocument(document = {}) {
  return isPlainObject(document) ? JSON.parse(JSON.stringify(document)) : {};
}

function isEmptyNodeValue(node, value) {
  if (value === undefined || value === null) return true;
  if (
    node.kind === CONFIG_FORM_NODE_KIND.STRING_LIST ||
    node.kind === CONFIG_FORM_NODE_KIND.ENUM_LIST
  ) {
    return !(Array.isArray(value) && value.length);
  }
  if (typeof value === "string") return !value.trim();
  return false;
}

export function assertConfigDocument(document = {}, scope) {
  requireConfigEditDocument(document, { scope });
  return true;
}

function hasBaselineKey(baselineContainer, key) {
  if (!isPlainObject(baselineContainer)) return false;
  return Object.prototype.hasOwnProperty.call(baselineContainer, key);
}

function readBaselineValue(baselineContainer, key) {
  return isPlainObject(baselineContainer) ? baselineContainer[key] : undefined;
}

function pruneNode(node, container, baselineContainer) {
  if (!isPlainObject(container)) return;
  const value = container[node.key];
  if (value === undefined) return;
  const baselineKept = hasBaselineKey(baselineContainer, node.key);
  const baselineValue = readBaselineValue(baselineContainer, node.key);

  if (node.kind === CONFIG_FORM_NODE_KIND.OBJECT) {
    for (const child of node.children) pruneNode(child, value, baselineValue);
    if (!baselineKept && isPlainObject(value) && !Object.keys(value).length) {
      delete container[node.key];
    }
    return;
  }
  if (node.kind === CONFIG_FORM_NODE_KIND.COLLECTION) {
    if (!isPlainObject(value)) return;
    for (const entryKey of Object.keys(value)) {
      pruneNode({ ...node.entry, key: entryKey }, value, baselineValue);
    }
    if (!baselineKept && !Object.keys(value).length) delete container[node.key];
    return;
  }
  if (node.kind === CONFIG_FORM_NODE_KIND.RAW) return;
  if (!baselineKept && isEmptyNodeValue(node, value)) delete container[node.key];
}

export function pruneConfigDocument(document = {}, baseline = {}, scope) {
  const pruned = cloneConfigDocument(document);
  for (const section of getConfigSections(scope)) pruneNode(section, pruned, baseline);
  return pruned;
}

export function buildConfigDocumentForSave(
  document = {},
  baseline = {},
  declarations = {},
  scope = CONFIG_DOCUMENT_SCOPE.USER,
) {
  const pruned = pruneConfigDocument(document, baseline, scope);
  const scopedDocument =
    scope === CONFIG_DOCUMENT_SCOPE.GLOBAL
      ? pruned
      : projectConfigDocumentForScope(pruned, { scope });
  assertConfigDocument(scopedDocument, scope);
  resolveToolBindingSettings(declarations.toolBindings, scopedDocument.tools?.bindings);
  return scopedDocument;
}
