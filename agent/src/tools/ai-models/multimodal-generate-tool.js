/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { tToolDescription, tToolParamDescription } from "../core/tool-schema-i18n.js";
import { structuredTool } from "../core/structured-tool.js";
import { z } from "zod";
import {
  GENERATION_IMAGE_COUNT,
  GENERATION_COMPLEXITIES,
  GENERATION_MIN_DURATION,
  isGenerationImageUrl,
  isVideoAspectRatio,
  MODEL_CONTEXT_SEQUENCE_POLICY,
  MODEL_GENERATION_OPTION_FIELDS,
} from "@noobot/model-protocol";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { diagnoseModelReference } from "@noobot/agent-config-protocol";
import {
  MULTIMODAL_CONFIG_OPERATION,
  resolveMultimodalDefaultModelSelection,
} from "../../config/index.js";
import { resolveModelSpecOrConfiguredDefault } from "../../models/index.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { tTool } from "../core/tool-i18n.js";
import { resolveLocaleFromRuntime } from "noobot-i18n/shared";
import { requireRuntimeModelHost } from "../../runtime/model-port-host.js";
import { NoobotError, recoverableToolError } from "../../shared/errors/index.js";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import { buildGenerationOperation } from "./generation-operation.js";
import { materializeGenerationAttachments } from "./generation-artifacts.js";
import { TOOL_CALL_MODE, TOOL_NAME } from "../constants/index.js";
import { text } from "@noobot/shared/value";

const GENERATION_TOOLS = Object.freeze({
  image: TOOL_NAME.MULTIMODAL_GEN_IMG,
  video: TOOL_NAME.MULTIMODAL_GEN_VID,
});
const MULTIMODAL_DOMAIN_NAME = "tool";
function tMultimodal(runtime = {}, key = "", params = {}) {
  return tTool(runtime, `tools.multimodal.${text(key)}`, params);
}

function resolveModelBaseUrl(modelSpec = {}) {
  return text(modelSpec.base_url);
}

function trimDiagnosticUrlSuffix(value) {
  let end = value.length;
  while (end > 0 && value[end - 1] === "/") end -= 1;
  return value.slice(0, end);
}

function describeBaseUrlForDiagnostics(baseUrl = "") {
  const value = text(baseUrl);
  if (!value) return "";
  try {
    const url = new URL(value);
    url.username = "";
    url.password = "";
    url.search = "";
    url.hash = "";
    return trimDiagnosticUrlSuffix(url.toString());
  } catch {
    return trimDiagnosticUrlSuffix(value.split(/[?#]/u, 1)[0]);
  }
}

function resolveGenerateErrorCode(error = {}) {
  const errorCode = text(error?.code);
  if (errorCode && errorCode !== "undefined") return errorCode;
  return ERROR_CODE.RECOVERABLE_MULTIMODAL_GENERATE_FAILED;
}

function maskDiagnosticUrl(value = "") {
  const normalized = text(value);
  if (!normalized) return "";
  try {
    const url = new URL(normalized);
    if (url.username) url.username = "***";
    if (url.password) url.password = "***";
    url.search = "";
    url.hash = "";
    return url.toString();
  } catch {
    return normalized.split(/[?#]/u, 1)[0].replace(/:\/\/([^:@/]+):([^@/]+)@/, "://***:***@");
  }
}

function collectProxyEnvDiagnostics(env = process.env) {
  const keys = [
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
  ];
  return Object.fromEntries(
    keys.map((key) => [key, maskDiagnosticUrl(env?.[key])]).filter(([, value]) => Boolean(value)),
  );
}

function buildFailureDetails({
  message = "",
  modelAlias = "",
  model = "",
  requestedModel = "",
  effectiveSize = "",
  modelSpec = {},
  requestUrl = "",
  requestMethod = "",
  taskId = "",
  outputType = "",
} = {}) {
  return {
    ...(message ? { message } : {}),
    modelAlias,
    model,
    ...(text(requestedModel) ? { requestedModel: String(requestedModel).trim() } : {}),
    callMode: TOOL_CALL_MODE.MULTIMODAL_GENERATION,
    baseUrl: describeBaseUrlForDiagnostics(resolveModelBaseUrl(modelSpec || {})),
    requestUrl: describeBaseUrlForDiagnostics(requestUrl),
    requestMethod: text(requestMethod).toUpperCase(),
    taskId: text(taskId),
    outputType,
    size: text(effectiveSize),
    platform: process.platform,
    proxyEnv: collectProxyEnvDiagnostics(),
  };
}

function appendCapabilityHint(message = "", runtime = {}) {
  const baseMessage = text(message) || tMultimodal(runtime, "generateFailed");
  const hint = tMultimodal(runtime, "capabilityUnavailable");
  return hint ? `${baseMessage}\n${hint}` : baseMessage;
}

function resolveGenerationModelSpec({
  modelName = "",
  modality,
  effectiveConfig = {},
  globalConfig = {},
  userConfig = {},
}) {
  const preferredModelName = text(modelName);
  const configuredDefault = preferredModelName
    ? ""
    : resolveMultimodalDefaultModelSelection(effectiveConfig, {
        operation: MULTIMODAL_CONFIG_OPERATION.GENERATION,
        modalities: [modality],
      }).alias;
  const resolvedModelName = preferredModelName || configuredDefault;
  if (!resolvedModelName) return { resolvedModelName: "", resolvedModelSpec: null };
  const resolvedModelSpec = resolveModelSpecOrConfiguredDefault({
    modelName: resolvedModelName,
    globalConfig,
    userConfig,
  });
  return {
    resolvedModelName,
    resolvedModelSpec,
  };
}

function assertGenerationModelSupported(state, runtime) {
  const { resolvedModelSpec, resolvedModelName } = state;
  const issue = diagnoseModelReference({
    provider: resolvedModelSpec,
    alias: resolvedModelName,
    requirement: `generate:${state.modality}`,
    path: state.modelReferencePath,
  });
  if (!resolvedModelSpec) {
    throw recoverableToolError(
      tMultimodal(runtime, resolvedModelName ? "modelNotFound" : "missingDefault", {
        model: resolvedModelName,
        modality: state.modality,
      }),
      {
        code: ERROR_CODE.RECOVERABLE_MODEL_NOT_FOUND,
        details: { requestedModel: text(resolvedModelName), configIssues: [issue] },
      },
    );
  }
  if (!issue) {
    return;
  }
  const currentModelAlias = text(resolvedModelSpec.alias || resolvedModelName);
  const currentModelName = text(resolvedModelSpec.model);
  throw recoverableToolError(
    tMultimodal(runtime, "multimodalUnsupportedError", {
      model: currentModelAlias,
      modality: state.modality,
    }),
    {
      code: ERROR_CODE.RECOVERABLE_MODEL_MULTIMODAL_GENERATION_UNSUPPORTED,
      details: {
        message: tMultimodal(runtime, "multimodalUnsupportedMessage"),
        modelAlias: currentModelAlias,
        model: currentModelName,
        configIssues: [issue],
      },
    },
  );
}

function buildMediaGenerationRequest({
  modelSpec,
  modality,
  generationContent,
  input,
  runtime,
  abortSignal,
}) {
  const operation = buildGenerationOperation({
    input,
    prompt: generationContent,
    outputType: modality,
  });
  return {
    model: modelSpec,
    messages: [],
    operation,
    options: {
      signal: abortSignal,
      locale: resolveLocaleFromRuntime(runtime),
    },
    invocation: {
      flow: `agent.${GENERATION_TOOLS[modality]}`,
      purpose: GENERATION_TOOLS[modality],
      domain: MULTIMODAL_DOMAIN_NAME,
      contextSequencePolicy: MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
    },
  };
}

function stateFailureDetails(state, error = {}, message = "") {
  return buildFailureDetails({
    message,
    modelAlias: text(state.resolvedModelSpec?.alias),
    model: text(state.resolvedModelSpec?.model),
    requestedModel: state.resolvedModelName,
    effectiveSize: state.effectiveSize,
    modelSpec: state.resolvedModelSpec || {},
    requestUrl: error?.requestUrl,
    requestMethod: error?.requestMethod,
    taskId: error?.taskId,
    outputType: state.modality,
  });
}

function toGenerationFailure(error, state, runtime) {
  const errorStatusCode = Number(error?.status || error?.statusCode || 0);
  const errorMessage = text(error?.message) || String(error || "");
  if (
    state.modality === "image" &&
    errorStatusCode === 403 &&
    errorMessage.toLowerCase().includes("images api is not enabled")
  ) {
    const hintMessage = appendCapabilityHint(
      tMultimodal(runtime, "imagesApiNotEnabledError"),
      runtime,
    );
    return recoverableToolError(hintMessage, {
      code: ERROR_CODE.RECOVERABLE_IMAGES_API_NOT_ENABLED,
      details: stateFailureDetails(state, error, hintMessage),
    });
  }
  const baseMessage = errorMessage || tMultimodal(runtime, "generateFailed");
  return recoverableToolError(baseMessage, {
    code: resolveGenerateErrorCode(error),
    details: stateFailureDetails(state, error),
  });
}

async function generateMedia(input, deps, state) {
  const { runtime } = deps;
  const timeout = AbortSignal.timeout(TIME_THRESHOLDS.model.generationTimeoutMs);
  const abortSignal = deps.abortSignal ? AbortSignal.any([deps.abortSignal, timeout]) : timeout;
  const selection = resolveGenerationModelSpec({
    modelName: input.model_name,
    modality: state.modality,
    effectiveConfig: deps.effectiveConfig,
    globalConfig: deps.globalConfig,
    userConfig: deps.userConfig,
  });
  state.resolvedModelName = selection.resolvedModelName;
  state.resolvedModelSpec = selection.resolvedModelSpec;
  state.modelReferencePath = text(input.model_name)
    ? ["model_name"]
    : ["multimodal", "generation", "default_models", state.modality];
  assertGenerationModelSupported(state, runtime);
  state.effectiveSize = text(input.size);
  const { modelPort } = requireRuntimeModelHost(runtime);
  const response = await modelPort.invoke(
    buildMediaGenerationRequest({
      modelSpec: state.resolvedModelSpec,
      modality: state.modality,
      generationContent: state.generationContent,
      input,
      runtime,
      abortSignal,
    }),
  );
  const generationResult = response.result;
  const mediaArtifacts = generationResult.artifacts;
  if (!Array.isArray(mediaArtifacts) || !mediaArtifacts.length) {
    throw recoverableToolError(tMultimodal(runtime, "generateFailed"), {
      code: ERROR_CODE.RECOVERABLE_MULTIMODAL_GENERATE_FAILED,
      details: stateFailureDetails(
        state,
        {},
        `Native ${state.modality} generation returned no media`,
      ),
    });
  }
  const outputArtifacts = await materializeGenerationAttachments(mediaArtifacts, {
    modality: state.modality,
    fetchImpl: deps.sharedFetch,
    abortSignal,
  });
  return toToolJsonResult(
    GENERATION_TOOLS[state.modality],
    {
      ok: true,
      callMode: TOOL_CALL_MODE.MULTIMODAL_GENERATION,
      modelAlias: text(state.resolvedModelSpec.alias),
      model: text(state.resolvedModelSpec.model),
      text: text(generationResult.rawText),
      generationContentSource: "tool_input_generation_content",
      outputArtifacts,
      summary: {
        task_id: text(generationResult.taskId),
        [`generated_${state.modality}_count`]: mediaArtifacts.length,
        saved_attachment_count: outputArtifacts.length,
      },
    },
    true,
  );
}

async function runMultimodalGeneration(input, deps) {
  const state = {
    generationContent: input.generation_content,
    modality: deps.modality,
    resolvedModelSpec: null,
    resolvedModelName: "",
    effectiveSize: "",
  };
  try {
    return await generateMedia(input, deps, state);
  } catch (error) {
    if (error instanceof NoobotError) throw error;
    throw toGenerationFailure(error, state, deps.runtime);
  }
}

function generationFields(runtime) {
  return {
    generation_content: z.string().trim().min(1, tMultimodal(runtime, "generationContentRequired")),
    model_name: z.string().optional(),
    duration: (description) =>
      z.number().int().min(GENERATION_MIN_DURATION, description).optional(),
    aspect_ratio: z
      .string()
      .refine(isVideoAspectRatio, tMultimodal(runtime, "invalidRatio"))
      .optional(),
    complexity: z.enum(GENERATION_COMPLEXITIES).optional(),
    size: z.string().optional(),
    resolution: z.string().optional(),
    n: (description) =>
      z
        .number()
        .int()
        .min(GENERATION_IMAGE_COUNT.min, description)
        .max(GENERATION_IMAGE_COUNT.max, description)
        .optional(),
    quality: z.string().optional(),
    image_urls: z
      .array(z.string().refine(isGenerationImageUrl, tMultimodal(runtime, "invalidReference")))
      .optional(),
  };
}

function generationSchema(runtime, modality, fields) {
  const options = MODEL_GENERATION_OPTION_FIELDS[modality];
  const shape = {};
  for (const key of ["generation_content", "model_name", ...Object.keys(options)]) {
    const description = tToolParamDescription(runtime, GENERATION_TOOLS[modality], key);
    const field = fields[key];
    shape[key] = (typeof field === "function" ? field(description) : field).describe(description);
  }
  return z.strictObject(shape);
}

export function createMultimodalGenerationTools({ agentContext }, modalities) {
  if (!modalities.length) return [];
  const runtime = agentContext.bindings.runtime;
  const fields = generationFields(runtime);
  const effectiveConfig = runtime.configSnapshot.config;
  return modalities.map((modality) => {
    const name = GENERATION_TOOLS[modality];
    return structuredTool(
      runtime,
      (input, toolConfig) =>
        runMultimodalGeneration(input, {
          modality,
          runtime,
          effectiveConfig,
          globalConfig: runtime.globalConfig,
          userConfig: runtime.userConfig,
          sharedFetch: runtime.sharedTools.fetch,
          abortSignal: toolConfig.signal,
        }),
      {
        name,
        description: tToolDescription(runtime, name),
        schema: generationSchema(runtime, modality, fields),
      },
      agentContext,
    );
  });
}
