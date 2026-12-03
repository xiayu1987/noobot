/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject } from "../utils.js";
import {
  CONFIG_STRUCTURE,
  CONFIG_STRUCTURE_KIND,
  isConfigNodeEditable,
  toPersistedConfigDocument,
  resolveConfigSelectionOptions,
  resolveConfigReferenceDocument,
} from "./config-structure.js";
import { CONFIG_DOCUMENT_SCOPE } from "./repair.js";
import { AgentConfigProtocolError, CONFIG_ERROR_CODE } from "./errors.js";
import { resolveToolBindingSettings } from "./tool-binding-settings.js";
import { collectConfigTemplateKeys } from "../normalization/template.js";

function validatesType(value, type) {
  if (type === "array") return Array.isArray(value);
  if (type === "object") return isPlainObject(value);
  if (type === "number") return typeof value === "number" && Number.isFinite(value);
  if (type === "integer") return Number.isInteger(value);
  return typeof value === type;
}

export function validatesScalar(value, contract = {}, enforceValueConstraints = true) {
  const type = contract.type;
  if (!validatesType(value, type)) return false;
  if (!enforceValueConstraints) return true;
  if (type === "string" && contract.nonEmpty && !value.trim()) return false;
  if (Array.isArray(contract.values) && !contract.values.includes(value)) return false;
  if (typeof value === "number" && contract.minimum !== undefined && value < contract.minimum)
    return false;
  if (typeof value === "number" && contract.maximum !== undefined && value > contract.maximum)
    return false;
  return true;
}

export function validatesContract(value, contract = {}, enforceValueConstraints = true) {
  if (Array.isArray(contract.oneOf)) {
    return contract.oneOf.some((variant) =>
      validatesContract(value, variant, enforceValueConstraints),
    );
  }
  if (!validatesScalar(value, contract, enforceValueConstraints)) return false;
  if (contract.type === "array" && contract.items) {
    return value.every((item) => validatesContract(item, contract.items, enforceValueConstraints));
  }
  if (contract.type !== "object") return true;
  const properties = isPlainObject(contract.properties) ? contract.properties : {};
  for (const key of contract.required || []) {
    if (!Object.hasOwn(value, key)) return false;
    if (!validatesContract(value[key], properties[key], enforceValueConstraints)) return false;
  }
  const context = { properties, contract, enforceValueConstraints };
  return Object.entries(value).every(([key, child]) =>
    validatesObjectProperty(value, key, child, context),
  );
}

function validatesObjectProperty(
  value,
  key,
  child,
  { properties, contract, enforceValueConstraints },
) {
  const childContract = Object.hasOwn(properties, key) ? properties[key] : undefined;
  if (!childContract) {
    if (contract.additionalProperties === true) return true;
    return (
      isPlainObject(contract.additionalProperties) &&
      validatesContract(child, contract.additionalProperties, enforceValueConstraints)
    );
  }
  if (!validatesContract(child, childContract, enforceValueConstraints)) return false;
  if (!enforceValueConstraints || !childContract.optionsField) return true;
  const options = value[childContract.optionsField];
  return !Array.isArray(options) || !options.length || options.includes(child);
}

export function validatesStructureLeafType(value, node) {
  const { kind } = node;
  if (kind === CONFIG_STRUCTURE_KIND.ARRAY) {
    if (!Array.isArray(value)) return false;
    return node.item ? value.every((item) => validatesStructureLeaf(item, node.item)) : true;
  }
  if (kind === CONFIG_STRUCTURE_KIND.OBJECT) {
    if (!isPlainObject(value)) return false;
    if (node.open || node.delegatedContract) return true;
    return Object.entries(node.fields).every(
      ([key, child]) => value[key] === undefined || validatesStructureLeaf(value[key], child),
    );
  }
  return validatesScalar(value, { type: kind }, false);
}

export function validatesStructureLeaf(value, node) {
  return (
    validatesStructureLeafType(value, node) && validatesScalar(value, { ...node, type: node.kind })
  );
}

export function requireConfigEditDocument(document, { scope = CONFIG_DOCUMENT_SCOPE.USER } = {}) {
  return requireConfigStructureValues(document, { scope, allowTemplates: true });
}

export function requireConfigSaveDocument(
  document,
  { scope, toolBindings, declarations = {} } = {},
) {
  requireConfigEditDocument(document, { scope });
  resolveToolBindingSettings(toolBindings, document.tools?.bindings);
  const referenceDocument = resolveConfigReferenceDocument(document, declarations);
  const referenceContext = {
    document: referenceDocument,
    declarations: { ...declarations, toolBindings },
  };
  const selectionOptions = new Map();
  function requireSelection(node, value, path) {
    if (!selectionOptions.has(node)) {
      selectionOptions.set(node, new Set(resolveConfigSelectionOptions(node, referenceContext)));
    }
    const options = selectionOptions.get(node);
    for (const selected of Array.isArray(value) ? value : [value]) {
      if (typeof selected === "string" && collectConfigTemplateKeys(selected).length) continue;
      if (!options.has(selected))
        throw new AgentConfigProtocolError(
          `Invalid configuration selection at ${path}: ${selected}`,
          {
            code: CONFIG_ERROR_CODE.VALIDATION_FAILED,
            details: { path },
          },
        );
    }
  }
  function visit(node, value, path) {
    if (value === undefined) return;
    if (node.documentReference || node.declarationReference) {
      requireSelection(node, value, path);
    }
    if (node.kind === CONFIG_STRUCTURE_KIND.OBJECT && node.fields) {
      for (const [key, child] of Object.entries(node.fields))
        visit(child, value[key], `${path}.${key}`);
    }
    if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) {
      for (const [key, child] of Object.entries(value)) visit(node.entry, child, `${path}.${key}`);
    }
  }
  visit(CONFIG_STRUCTURE, toPersistedConfigDocument(document), "$");
  return document;
}

export function requireConfigStructureValues(
  document,
  { scope = CONFIG_DOCUMENT_SCOPE.GLOBAL, allowTemplates = false } = {},
) {
  if (!Object.values(CONFIG_DOCUMENT_SCOPE).includes(scope)) {
    throw new TypeError(`Unsupported config document scope: ${scope}`);
  }
  function invalid(path, code = CONFIG_ERROR_CODE.VALIDATION_FAILED) {
    throw new AgentConfigProtocolError(`Invalid configuration value at ${path}`, {
      code,
      details: { path },
    });
  }
  function visit(node, value, path, required = false) {
    if (path !== "$" && !isConfigNodeEditable(node, scope)) return;
    if (value === undefined) {
      if (required) invalid(path, CONFIG_ERROR_CODE.MISSING_FIELD);
      return;
    }
    if (node.delegatedContract) return visitContract(node.delegatedContract, value, path);
    if (node.kind === CONFIG_STRUCTURE_KIND.COLLECTION) {
      if (!isPlainObject(value)) invalid(path);
      visitCollection(node.entry, value, path);
      return;
    }
    requireScalar(value, { ...node, type: node.kind }, path);
    if (node.kind === CONFIG_STRUCTURE_KIND.OBJECT && !node.open) visitObject(node, value, path);
    if (node.kind === CONFIG_STRUCTURE_KIND.ARRAY && node.item) {
      value.forEach((child, index) => visit(node.item, child, `${path}.${index}`));
    }
  }
  function visitCollection(entry, value, path) {
    for (const [key, child] of Object.entries(value)) {
      const childPath = `${path}.${key}`;
      if (!/^[A-Za-z0-9][A-Za-z0-9_.-]*$/.test(key))
        invalid(childPath, CONFIG_ERROR_CODE.INVALID_ENTRY_KEY);
      visit(entry, child, childPath);
    }
  }
  function requireScalar(value, contract, path) {
    if (
      allowTemplates &&
      contract.type === "string" &&
      typeof value === "string" &&
      collectConfigTemplateKeys(value).length
    ) {
      return;
    }
    if (contract.nonEmpty && typeof value === "string" && !value.trim()) {
      invalid(path, CONFIG_ERROR_CODE.EMPTY_FIELD);
    }
    if (!validatesScalar(value, contract)) invalid(path);
  }
  function requireContractOption(value, options, path) {
    if (!Array.isArray(options) || !options.length || options.includes(value)) return;
    if (allowTemplates && typeof value === "string" && collectConfigTemplateKeys(value).length)
      return;
    invalid(path);
  }
  function visitContractProperty(contract, value, key, path) {
    const properties = contract.properties || {};
    const spec = Object.hasOwn(properties, key) ? properties[key] : contract.additionalProperties;
    if (spec === true) return;
    if (!isPlainObject(spec)) invalid(path);
    if (spec.access && !isConfigNodeEditable(spec, scope)) return;
    visitContract(spec, value[key], path);
    requireContractOption(value[key], value[spec.optionsField], path);
  }
  function visitContract(contract, value, path) {
    if (Array.isArray(contract.oneOf)) {
      if (!contract.oneOf.some((variant) => validatesContract(value, variant))) invalid(path);
      return;
    }
    requireScalar(value, contract, path);
    if (contract.type === "array" && contract.items) {
      value.forEach((child, index) => visitContract(contract.items, child, `${path}.${index}`));
    }
    if (contract.type !== "object") return;
    for (const key of contract.required || []) {
      if (!Object.hasOwn(value, key)) invalid(`${path}.${key}`, CONFIG_ERROR_CODE.MISSING_FIELD);
    }
    for (const key of Object.keys(value)) {
      visitContractProperty(contract, value, key, `${path}.${key}`);
    }
  }
  function visitObject(node, value, path) {
    if (node.additionalProperties === false) {
      const unknownKey = Object.keys(value).find((key) => !Object.hasOwn(node.fields, key));
      if (unknownKey !== undefined) invalid(path === "$" ? unknownKey : `${path}.${unknownKey}`);
    }
    for (const [key, child] of Object.entries(node.fields)) {
      visit(
        child,
        value[key],
        path === "$" ? key : `${path}.${key}`,
        (node.requiredFields || []).includes(key),
      );
    }
  }
  visit(CONFIG_STRUCTURE, toPersistedConfigDocument(document), "$");
  return document;
}
