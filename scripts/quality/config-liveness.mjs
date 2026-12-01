/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isObjectLike } from "@noobot/shared/value";
import { walk } from "./source-ast.mjs";

export function flattenMessages(value, prefix = "", result = new Map()) {
  for (const [name, child] of Object.entries(value)) {
    const key = prefix ? `${prefix}.${name}` : name;
    if (isObjectLike(child)) flattenMessages(child, key, result);
    else result.set(key, child);
  }
  return result;
}

function propertyName(node, computed) {
  if (!computed && node.type === "Identifier") return node.name;
  return node.type === "Literal" ? String(node.value) : "*";
}

function memberPath(node, bindings) {
  if (node.type === "Identifier") return bindings.get(node.name) ?? null;
  if (node.type !== "MemberExpression") return null;
  const parent = memberPath(node.object, bindings);
  return parent ? [...parent, propertyName(node.property, node.computed)] : null;
}

function patternPaths(pattern, path) {
  if (pattern.type !== "ObjectPattern") return [path];
  return pattern.properties.flatMap((property) =>
    property.type === "RestElement"
      ? [path]
      : patternPaths(property.value, [...path, propertyName(property.key, property.computed)]),
  );
}

export function thresholdReferences(tree, includeDefaults = false) {
  const bindings = new Map();
  walk(tree, null, (node) => {
    if (node.type !== "ImportDeclaration") return;
    const category = String(node.source.value).match(
      /(?:^|\/)(time|turn|quantity|length)-thresholds(?:\.js)?$/,
    )?.[1];
    if (!category) return;
    for (const specifier of node.specifiers) {
      const name = specifier.imported?.name;
      if (
        name === `${category.toUpperCase()}_THRESHOLDS` ||
        (includeDefaults && name === `DEFAULT_${category.toUpperCase()}_THRESHOLDS`)
      )
        bindings.set(specifier.local.name, [category]);
    }
  });
  const references = [];
  walk(tree, null, (node, parent) => {
    if (node.type !== "MemberExpression") return;
    if (parent?.type === "MemberExpression" && parent.object === node) return;
    const path = memberPath(node, bindings);
    if (!path) return;
    const paths =
      parent?.type === "VariableDeclarator" && parent.init === node
        ? patternPaths(parent.id, path)
        : [path];
    references.push(...paths);
  });
  return references;
}

export function matchesThresholdReference(key, reference) {
  const parts = key.split(".");
  return (
    reference.length <= parts.length &&
    reference.every((part, index) => part === "*" || part === parts[index])
  );
}

function stringPattern(node, constants) {
  if (node.type === "Identifier" && constants.has(node.name)) return [constants.get(node.name)];
  if (node.type === "Literal" && typeof node.value === "string") return [node.value];
  if (node.type === "TemplateLiteral") {
    return node.quasis.flatMap((quasi, index) =>
      index
        ? [...stringPattern(node.expressions[index - 1], constants), quasi.value.cooked]
        : [quasi.value.cooked],
    );
  }
  if (node.type === "BinaryExpression" && node.operator === "+")
    return [...stringPattern(node.left, constants), ...stringPattern(node.right, constants)];
  return [null];
}

export function messageReferences(tree) {
  const references = [];
  const constants = new Map();
  walk(tree, null, (node, parent) => {
    if (
      node.type === "VariableDeclarator" &&
      parent.kind === "const" &&
      node.id.type === "Identifier" &&
      node.init?.type === "Literal" &&
      typeof node.init.value === "string"
    )
      constants.set(node.id.name, node.init.value);
  });
  const visit = (node) => {
    if (
      node.type === "MemberExpression" &&
      node.computed &&
      node.object.type === "MemberExpression" &&
      !node.object.computed
    ) {
      references.push([`${node.object.property.name}.`, null]);
    }
    if (
      node.type !== "Literal" &&
      node.type !== "TemplateLiteral" &&
      node.type !== "BinaryExpression"
    )
      return;
    const pattern = stringPattern(node, constants).reduce((parts, part) => {
      if (typeof part === "string" && typeof parts.at(-1) === "string")
        parts[parts.length - 1] += part;
      else parts.push(part);
      return parts;
    }, []);
    if (typeof pattern[0] === "string" && /^[A-Za-z][\w-]*\./u.test(pattern[0]))
      references.push(pattern);
  };
  walk(tree, null, visit);
  if (tree.templateBody) walk(tree.templateBody, null, visit);
  return references;
}

export function matchesMessageReference(key, parts) {
  if (!parts.includes(null)) {
    const literal = parts.join("");
    return key === literal || key.startsWith(`${literal}.`);
  }
  const escaped = parts.map((part) =>
    part === null ? ".*" : part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
  );
  return new RegExp(`^${escaped.join("")}$`, "u").test(key);
}
