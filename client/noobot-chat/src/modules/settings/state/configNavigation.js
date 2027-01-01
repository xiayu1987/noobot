/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { MODEL_SAMPLING_FIELDS_KEY } from "@noobot/model-protocol";
import {
  CONFIG_FORM_NODE_KIND,
  getConfigSections,
  isPlainObject,
} from "./configStructureContract.js";

const CONFIG_NAV_SEPARATOR = "/";

const GROUP_KINDS = Object.freeze([
  CONFIG_FORM_NODE_KIND.OBJECT,
  CONFIG_FORM_NODE_KIND.COLLECTION,
  CONFIG_FORM_NODE_KIND.ARRAY,
]);

export function isConfigGroupNode(node) {
  return GROUP_KINDS.includes(node?.kind);
}

export function isConfigContainerNode(node) {
  return (
    node?.kind === CONFIG_FORM_NODE_KIND.COLLECTION || node?.kind === CONFIG_FORM_NODE_KIND.ARRAY
  );
}

export function defaultValueForConfigNode(node) {
  if (node?.initialValue !== undefined) return structuredClone(node.initialValue);
  switch (node?.kind) {
    case CONFIG_FORM_NODE_KIND.OBJECT:
    case CONFIG_FORM_NODE_KIND.COLLECTION:
    case CONFIG_FORM_NODE_KIND.RAW:
      return {};
    case CONFIG_FORM_NODE_KIND.STRING_LIST:
    case CONFIG_FORM_NODE_KIND.ENUM_LIST:
    case CONFIG_FORM_NODE_KIND.ARRAY:
      return [];
    case CONFIG_FORM_NODE_KIND.BOOLEAN:
      return false;
    default:
      return "";
  }
}

function readValue(container, key) {
  if (isPlainObject(container) || Array.isArray(container)) return container[key];
  return undefined;
}

export function configEntryNodes(node, value) {
  if (node?.kind === CONFIG_FORM_NODE_KIND.ARRAY) {
    if (!Array.isArray(value)) return [];
    return Array.from(value.keys(), (index) => ({
      node: { ...node.item, key: index },
      key: index,
    }));
  }
  if (node?.kind === CONFIG_FORM_NODE_KIND.COLLECTION) {
    if (!isPlainObject(value)) return [];
    return Object.keys(value).map((entryKey) => ({
      node: { ...node.entry, key: entryKey },
      key: entryKey,
    }));
  }
  return [];
}

export function configLeafFields(node) {
  if (node?.kind !== CONFIG_FORM_NODE_KIND.OBJECT) return [];
  return (node.children || []).filter(
    (child) => !isConfigGroupNode(child) && child.key !== MODEL_SAMPLING_FIELDS_KEY,
  );
}

function buildNavNode({ node, key, container, parentPath }) {
  const segment = String(key).replaceAll("~", "~0").replaceAll("/", "~1");
  const path = parentPath ? `${parentPath}${CONFIG_NAV_SEPARATOR}${segment}` : segment;
  const value = readValue(container, key);
  const children = [];
  const scalarKeys = new Set();
  const entries =
    node.kind === CONFIG_FORM_NODE_KIND.OBJECT
      ? node.children.map((child) => ({ node: child, key: child.key }))
      : configEntryNodes(node, value);
  for (const entry of entries) {
    if (isConfigGroupNode(entry.node)) {
      children.push(buildNavNode({ ...entry, container: value, parentPath: path }));
    } else if (isConfigContainerNode(node)) {
      scalarKeys.add(String(entry.key));
    }
  }
  return { path, key, node, exists: value !== undefined, children, scalarKeys };
}

export function buildConfigNavTree(document = {}, scope) {
  return getConfigSections(scope).map((section) =>
    buildNavNode({ node: section, key: section.key, container: document, parentPath: "" }),
  );
}

export function findConfigNavTrail(tree = [], path = "") {
  const target = String(path || "");
  if (!target) return [];
  for (const navNode of tree) {
    if (navNode.path === target) return [navNode];
    if (!target.startsWith(navNode.path + CONFIG_NAV_SEPARATOR)) continue;
    const childTrail = findConfigNavTrail(navNode.children, target);
    if (childTrail.length) return [navNode, ...childTrail];
  }
  return [];
}

export function firstConfigNavPath(tree = []) {
  return tree[0]?.path || "";
}

export function indexConfigIssues(tree, issues) {
  const counts = new Map();
  const children = new Map();
  const leafKeys = new Map();
  function hasLeaf(node, key) {
    if (node?.kind !== CONFIG_FORM_NODE_KIND.OBJECT) return false;
    if (!leafKeys.has(node)) leafKeys.set(node, new Set(configLeafFields(node).map((n) => n.key)));
    return leafKeys.get(node).has(key);
  }
  const entries = issues.map((issue) => {
    let nodes = tree;
    let target;
    let depth = 0;
    for (const segment of issue.segments) {
      if (!children.has(nodes)) children.set(nodes, new Map(nodes.map((n) => [String(n.key), n])));
      const match = children.get(nodes).get(String(segment));
      if (!match) break;
      target = match;
      counts.set(match.path, (counts.get(match.path) || 0) + 1);
      depth++;
      nodes = match.children;
    }
    const remaining = String(issue.segments[depth]);
    let field = null;
    if (target && !isConfigGroupNode(target.node)) field = target.key;
    else if (
      depth + 1 === issue.segments.length &&
      (target?.scalarKeys.has(remaining) || hasLeaf(target?.node, remaining))
    )
      field = remaining;
    return { ...issue, id: JSON.stringify(issue.segments), section: target?.path, field };
  });
  return { counts, entries };
}

export function resolveConfigNavContainer(document, trail = []) {
  let container = document;
  for (const [index, navNode] of trail.entries()) {
    if (index === trail.length - 1 && !isConfigGroupNode(navNode.node)) return container;
    container = readValue(container, navNode.key);
    if (container === undefined) return undefined;
  }
  return container;
}

function ensureNavNodeContainer(container, navNode) {
  if (container[navNode.key] === undefined) {
    container[navNode.key] = navNode.node.kind === CONFIG_FORM_NODE_KIND.ARRAY ? [] : {};
  }
  return container[navNode.key];
}

export function ensureConfigNavContainer(document, trail = []) {
  let container = document;
  for (const [index, navNode] of trail.entries()) {
    if (index === trail.length - 1 && !isConfigGroupNode(navNode.node)) return container;
    if (!isPlainObject(container) && !Array.isArray(container)) return undefined;
    container = ensureNavNodeContainer(container, navNode);
  }
  return container;
}
