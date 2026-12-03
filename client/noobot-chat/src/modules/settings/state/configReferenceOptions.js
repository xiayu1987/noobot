/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { isPlainObject } from "./configStructureContract.js";
import {
  createClientModelOptions,
  resolveConfigSelectionOptions,
} from "@noobot/agent-config-protocol";
import {
  MODEL_PROMPT_CACHE_TTL_KEY,
  resolveModelFamilyPromptCacheFields,
  resolveModelPromptCacheTtlOptions,
} from "@noobot/model-protocol";

export function resolveConfigReferenceOptions(node, document, declarations) {
  if (!isPlainObject(node)) return [];
  if (node.modelReference) {
    return createClientModelOptions(document?.providers, node.modelReference).map(
      ({ alias }) => alias,
    );
  }
  if (node.documentReference || node.declarationReference) {
    return resolveConfigSelectionOptions(node, { document, declarations });
  }
  return [];
}

function readDeclaredOptions(node, declarationContainer) {
  if (!node?.optionsField || !Array.isArray(declarationContainer?.[node.optionsField])) return [];
  return declarationContainer[node.optionsField].map(String).filter(Boolean);
}

export function resolveConfigFieldOptions(
  node,
  container,
  document,
  { declarationContainer, declarations },
) {
  if (node?.key === "prompt_cache_fields") {
    return resolveModelFamilyPromptCacheFields({ model: container?.model });
  }
  if (node?.key === MODEL_PROMPT_CACHE_TTL_KEY) {
    return [
      ...resolveModelPromptCacheTtlOptions({
        model: container?.model,
        prompt_cache_fields: container?.prompt_cache_fields,
      }),
    ];
  }
  if (hasConfigReferenceSource(node))
    return resolveConfigReferenceOptions(node, document, declarations);
  if (node?.optionsField) return readDeclaredOptions(node, declarationContainer);
  return Array.isArray(node?.options) ? node.options.map(String).filter(Boolean) : [];
}

export function hasConfigReferenceSource(node) {
  if (!isPlainObject(node)) return false;
  return Boolean(node.modelReference || node.documentReference || node.declarationReference);
}
