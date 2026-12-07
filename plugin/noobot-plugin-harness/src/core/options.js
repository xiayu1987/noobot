/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveCapabilityProfile } from "../capabilities/profile.js";
import { HARNESS_PLANNING_GUIDANCE_MODE } from "./constants.js";
import { WORKFLOW_PARAMS } from "./workflow-params.js";
import { z } from "zod";
import { isFunction, isPlainObject, text } from "@noobot/shared/value";

export function resolveHarnessDenyToolNames(input = null) {
  if (!Array.isArray(input)) return [];
  return Array.from(new Set(input.map((item) => text(item)).filter(Boolean)));
}

function createDefaultOptions() {
  return {
    enabled: true,
    trace: true,
    promptPolicy: true,
    finalResponseGuard: true,
    writeContextSnapshot: true,
    writePrompts: true,
    policyMode: "warn",
    promptPriority: 80,
    tracePriority: 20,
    planningGuidanceMode: HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL,
    summaryOnToolBurstThreshold: false,
    summaryDetailSaveToAttachment: false,
    capabilityModelInvoker: null,
    capabilityModelByPurpose: Object.freeze({}),
    stepModels: Object.freeze({}),
    capabilityToolAllowlist: [],
    capabilityToolAllowlistByPurpose: Object.freeze({}),
    miniRunnerToolAllowlist: [],
    acceptance: {
      semanticValidation: WORKFLOW_PARAMS.acceptance.semanticValidation.enabled,
    },
    review: {
      attachToFinalOutput: false,
    },
    flushHookPriority: 5,
    fsmEnabled: true,
    denyToolNames: [],
    promptText: "",
    finalResponseText: "",
  };
}

export function createJsonlFlushStrategy(runtimeParams, triggers) {
  const {
    jsonlFlushMaxSize: maxSize,
    jsonlFlushMaxTimeMs: maxTime,
    jsonlFlushMaxRetry: maxRetry,
    jsonlRetryBaseDelayMs: retryBaseDelayMs,
    jsonlRetryMaxDelayMs: retryMaxDelayMs,
    jsonlMaxBufferEntries: maxBufferEntries,
    jsonlMaxBufferBytes: maxBufferBytes,
    jsonlFileBytes: maxFileBytes,
    jsonlMaxFiles: maxFiles,
  } = runtimeParams;
  return Object.freeze({
    maxSize,
    maxTime,
    maxRetry,
    retryBaseDelayMs,
    retryMaxDelayMs,
    maxBufferEntries,
    maxBufferBytes,
    maxFileBytes,
    maxFiles,
    ...triggers,
  });
}

export const HarnessPendingTtlHookTurnsSchema = z.number().int().nonnegative();

function createHarnessOptionsSchema(defaults) {
  return z
    .object({
      planningGuidanceMode: z
        .enum(Object.values(HARNESS_PLANNING_GUIDANCE_MODE))
        .default(defaults.planningGuidanceMode),
      planRefinementEnabled: z.boolean().optional(),
      summaryOnToolBurstThreshold: z.boolean().default(defaults.summaryOnToolBurstThreshold),
      summaryDetailSaveToAttachment: z.boolean().default(defaults.summaryDetailSaveToAttachment),
      capabilityModelInvoker: z.custom(isFunction).nullable().default(null),
      capabilityModelByPurpose: z.record(z.any()).default({}),
      stepModels: z.record(z.any()).default({}),
      capabilityToolAllowlist: z.array(z.any()).default([]),
      capabilityToolAllowlistByPurpose: z.record(z.any()).default({}),
      miniRunnerToolAllowlist: z.array(z.any()).default([]),
      acceptance: z.record(z.any()).default({}),
      review: z.record(z.any()).default({}),
      flushHookPriority: z.coerce.number().default(defaults.flushHookPriority),
      fsmEnabled: z.boolean().default(defaults.fsmEnabled),
      capabilityProfile: z.any().optional(),
      capabilityHandlers: z.any().optional(),
    })
    .loose();
}

function normalizeModelByPurpose(...items) {
  const out = {};
  for (const item of items) {
    if (!isPlainObject(item)) continue;
    for (const [key, value] of Object.entries(item)) {
      const normalizedKey = text(key);
      if (!normalizedKey) continue;
      const rawValue = isPlainObject(value) ? value.model : value;
      const normalizedValue = text(rawValue);
      if (normalizedValue) out[normalizedKey] = normalizedValue;
    }
  }
  return out;
}

export function assertHarnessAgentHostCapabilities(options) {
  if (
    options.planningGuidanceMode === HARNESS_PLANNING_GUIDANCE_MODE.SEPARATE_MODEL &&
    !options.capabilityModelInvoker
  ) {
    throw new TypeError("harness separate_model mode requires capabilityModelInvoker");
  }
}

export function normalizeOptions(userOptions = {}) {
  const defaults = createDefaultOptions();
  const merged = { ...defaults, ...(userOptions || {}) };
  const safe = createHarnessOptionsSchema(defaults).parse(merged);
  const capabilityToolAllowlistByPurpose = Object.fromEntries(
    Object.entries(safe.capabilityToolAllowlistByPurpose).map(([purpose, value]) => [
      text(purpose),
      Array.isArray(value) ? value.map((item) => text(item)).filter(Boolean) : [],
    ]),
  );
  const capabilityModelByPurpose = normalizeModelByPurpose(
    safe.capabilityModelByPurpose,
    safe.stepModels,
  );
  const normalizedOptions = {
    ...merged,
    ...safe,
    capabilityModelByPurpose,
    stepModels: capabilityModelByPurpose,
    capabilityToolAllowlist: safe.capabilityToolAllowlist.map((item) => text(item)).filter(Boolean),
    capabilityToolAllowlistByPurpose,
    miniRunnerToolAllowlist: safe.miniRunnerToolAllowlist.map((item) => text(item)).filter(Boolean),
    acceptance: { ...defaults.acceptance, ...safe.acceptance },
    review: { ...defaults.review, ...safe.review },
    capabilityProfile: resolveCapabilityProfile(safe.capabilityProfile),
    capabilityHandlers:
      safe.capabilityHandlers && typeof safe.capabilityHandlers === "object"
        ? safe.capabilityHandlers
        : {},
    denyToolNames: resolveHarnessDenyToolNames(safe?.denyToolNames),
  };
  for (const key of Object.keys(normalizedOptions)) {
    const normalizedKey = String(key || "").toLowerCase();
    if (
      normalizedKey.includes("workflow") ||
      normalizedKey.includes("promptstrategy") ||
      normalizedKey.includes("executionfirst") ||
      normalizedKey.includes("actionfirst")
    ) {
      delete normalizedOptions[key];
    }
  }
  return normalizedOptions;
}
