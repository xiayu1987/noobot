/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveDefaultModelSpec, resolveModelSpecByName } from "../models/index.js";
import { createAgentAuxiliaryModelPort } from "../runtime/model-port-host.js";
import { initializeRuntimeEnvironment } from "../runtime/capabilities/runtime-capability-initializer.js";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import { createConfigSnapshot, mergeConfig } from "@noobot/agent-config-protocol";
import { normalizeLocale } from "noobot-i18n/shared";
import { SYSTEM_PROMPT_FORMATTER_I18N as zhSystemPromptI18n } from "noobot-i18n/agent/locales/zh-CN/system-prompt";
import { SYSTEM_PROMPT_FORMATTER_I18N as enSystemPromptI18n } from "noobot-i18n/agent/locales/en-US/system-prompt";
import { StorageManager } from "./storage/index.js";
import { ShortMemoryManager } from "./short-memory/index.js";
import { LongMemoryManager } from "./long-memory/index.js";
import {
  LONG_MEMORY_ERROR_CODE,
  LONG_MEMORY_PATCH_GRAMMAR,
  renderLongMemoryBody,
  renderLongMemoryFieldsForPrompt,
} from "@noobot/memory-protocol/long-memory";
import { ExperienceManager } from "./experience/index.js";
import { selectShortMemoryBatch } from "@noobot/memory-protocol/short-memory";
import { assertNotAborted } from "../shared/utils/error-utils.js";
import { MEMORY_SUMMARY_STAGE, runMemorySummaryStage } from "./stage-runner.js";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { MODEL_CONTEXT_SEQUENCE_POLICY } from "@noobot/model-protocol";
import { isFunction, text } from "@noobot/shared/value";

const MEMORY_PROMPT_I18N = Object.freeze({
  "zh-CN": Object.freeze(zhSystemPromptI18n?.memoryPrompt || {}),
  "en-US": Object.freeze(enSystemPromptI18n?.memoryPrompt || {}),
});

function resolveMemoryModelSpec({ globalConfig, userConfig, runConfig }) {
  const selectedMemoryModel = text(runConfig?.memoryModel);
  if (selectedMemoryModel) {
    const selectedModelSpec = resolveModelSpecByName({
      modelName: selectedMemoryModel,
      globalConfig,
      userConfig,
    });
    if (!selectedModelSpec) {
      throw new Error(`configured memory model not found: ${selectedMemoryModel}`);
    }
    return selectedModelSpec;
  }
  const defaultModelSpec = resolveDefaultModelSpec({
    globalConfig,
    userConfig,
  });
  if (!defaultModelSpec) {
    throw new Error("memory model is not configured");
  }
  return defaultModelSpec;
}

function resolveMemoryPromptI18n(locale = "zh-CN") {
  const normalizedLocale = normalizeLocale(locale, "zh-CN");
  return normalizedLocale === "en-US" ? MEMORY_PROMPT_I18N["en-US"] : MEMORY_PROMPT_I18N["zh-CN"];
}

export class MemoryManager {
  constructor(
    globalConfig,
    { createModelPort = createAgentAuxiliaryModelPort, configService } = {},
  ) {
    this.configService = configService;
    this.globalConfig = globalConfig;
    this.createModelPort = createModelPort;
    this.storage = new StorageManager(globalConfig);
    this.shortMemory = new ShortMemoryManager(this.storage);
    this.longMemory = new LongMemoryManager(this.storage);
    this.experience = new ExperienceManager(this.storage);
  }

  async readLongMemory({ userId }) {
    const basePath = this.storage.resolveBasePath(userId);
    return this.longMemory.read(basePath);
  }

  async captureDialogToShortMemory({
    userId,
    sessionId,
    parentSessionId,
    dialogProcessId,
    messageRecords,
  }) {
    return this.shortMemory.captureDialogToShortMemory({
      basePath: this.storage.resolveBasePath(userId),
      userId,
      sessionId,
      parentSessionId,
      dialogProcessId,
      messageRecords,
    });
  }

  async deleteSessionMemoryBySessionIds({ userId, sessionIds = [] } = {}) {
    const basePath = this.storage.resolveBasePath(userId);
    return this.shortMemory.removeBySessionIds(basePath, sessionIds);
  }

  async consolidateLongMemory({ basePath, promptI18n, promptPayload, invokeModel, abortSignal }) {
    const state = await this.longMemory.readState(basePath);
    if (state.modelError) {
      await this.experience.appendParseErrorLog({
        basePath,
        stage: "long_memory_model",
        rawContent: await this.storage.readText(this.storage.longMemoryModelPath(basePath), ""),
        error: state.modelError.message,
      });
    }
    assertNotAborted(abortSignal);
    const prompt = text(
      promptI18n?.prompt?.({
        fieldModel: renderLongMemoryFieldsForPrompt(state.model, state.values),
        existingLongMemory: renderLongMemoryBody(state.model, state.values),
        patchGrammar: LONG_MEMORY_PATCH_GRAMMAR,
        promptPayload,
      }),
    );
    if (!prompt) throw new Error("long memory prompt is not configured");
    const request = { flow: "memory.summary", purpose: "memory_consolidation" };
    const output = await invokeModel({ ...request, prompt });
    assertNotAborted(abortSignal);
    try {
      return (await this.longMemory.update(basePath, state, output.text)).changed;
    } catch (error) {
      if (error?.code !== LONG_MEMORY_ERROR_CODE.PATCH_INVALID) throw error;
      const correctionPrompt = String(
        promptI18n.patchCorrectionPrompt({
          prompt,
          previousOutput: output.text,
          error: error.message,
        }),
      ).trim();
      const retried = await invokeModel({ ...request, prompt: correctionPrompt });
      assertNotAborted(abortSignal);
      return (await this.longMemory.update(basePath, state, retried.text)).changed;
    }
  }

  async maybeSummarize({
    userId,
    sessionId,
    parentSessionId,
    userConfig,
    runConfig,
    abortSignal,
    invocationIdentity,
    eventListener,
    onStageError,
  }) {
    assertNotAborted(abortSignal);
    if (!isFunction(eventListener?.onEvent)) {
      throw new TypeError("maybeSummarize requires a memory execution eventListener");
    }
    if (!isFunction(onStageError))
      throw new TypeError("memory summary stage requires onStageError");
    const basePath = this.storage.resolveBasePath(userId);
    const globalConfig = this.configService?.globalConfigFor(userConfig) ?? this.globalConfig;
    const configSnapshot = createConfigSnapshot({
      config: mergeConfig(globalConfig, userConfig),
    });
    const effectiveConfig = configSnapshot.config;
    const locale = normalizeLocale(effectiveConfig?.locale || globalConfig.locale);
    const promptI18n = resolveMemoryPromptI18n(locale);

    const unextracted = await this.shortMemory.readItems(basePath);
    assertNotAborted(abortSignal);
    const batch = selectShortMemoryBatch(unextracted, {
      maxItems: QUANTITY_THRESHOLDS.memory.maxItems,
      maxChars: LENGTH_THRESHOLDS.memory.longPromptPayloadChars,
    });
    const { promptPayload } = batch;
    const shouldUpdateLongMemory =
      unextracted.length >= QUANTITY_THRESHOLDS.memory.maxItems ||
      batch.entries.length < unextracted.length ||
      batch.entries.some(({ source, end }) => end.record < source.records.length);

    const modelSpec = resolveMemoryModelSpec({
      runConfig,
      globalConfig,
      userConfig,
    });
    const runtime = {
      globalConfig,
      configService: this.configService,
      userConfig,
      runConfig,
      configSnapshot,
      eventListener,
      systemRuntime: { userId, sessionId },
      sharedTools: {},
    };
    await initializeRuntimeEnvironment(runtime);
    const modelPort = this.createModelPort({
      modelSpec,
      modelState: {
        invocationIdentity: {
          sessionId,
          parentSessionId,
          dialogProcessId: invocationIdentity.dialogProcessId,
          turnScopeId: invocationIdentity.turnScopeId,
          runId: invocationIdentity.runId,
        },
        runtime,
      },
    });
    const memorySystemPrompt = text(promptI18n?.system);
    if (!memorySystemPrompt) {
      throw new Error("memory system prompt is not configured");
    }
    const invokeModel = async ({ prompt, flow, purpose }) => {
      const response = await modelPort.invoke({
        messages: [
          { role: "system", content: memorySystemPrompt },
          { role: "user", content: prompt },
        ],
        options: { signal: abortSignal },
        invocation: {
          flow,
          purpose,
          domain: "memory",
          contextSequencePolicy: MODEL_CONTEXT_SEQUENCE_POLICY.INDEPENDENT_REQUEST,
        },
      });
      return response.output;
    };

    const summaryCreatedAt = new Date().toISOString();
    let stageFailed = false;
    const stageOptions = {
      abortSignal,
      onStageError: async (entry) => {
        stageFailed = true;
        await onStageError(entry);
      },
    };
    if (shouldUpdateLongMemory) {
      await runMemorySummaryStage(
        MEMORY_SUMMARY_STAGE.LONG_MEMORY,
        () =>
          this.consolidateLongMemory({
            basePath,
            promptI18n,
            promptPayload,
            invokeModel,
            abortSignal,
          }),
        stageOptions,
      );
    }

    if (shouldUpdateLongMemory && promptPayload.length) {
      await runMemorySummaryStage(
        MEMORY_SUMMARY_STAGE.EXPERIENCE_DAILY,
        () =>
          this.experience.runDaily({
            locale,
            basePath,
            invokeModel,
            promptI18n,
            promptPayload,
            createdAt: summaryCreatedAt,
          }),
        stageOptions,
      );
    }

    const periodicOptions = { basePath, invokeModel, promptI18n, abortSignal, locale };
    await runMemorySummaryStage(
      MEMORY_SUMMARY_STAGE.EXPERIENCE_WEEKLY,
      () => this.experience.runWeeklySummaryIfNeeded(periodicOptions),
      stageOptions,
    );
    await runMemorySummaryStage(
      MEMORY_SUMMARY_STAGE.EXPERIENCE_MONTHLY,
      () => this.experience.runMonthlySummaryIfNeeded(periodicOptions),
      stageOptions,
    );
    await runMemorySummaryStage(
      MEMORY_SUMMARY_STAGE.EXPERIENCE_YEARLY,
      () => this.experience.runYearlySummaryIfNeeded(periodicOptions),
      stageOptions,
    );

    if (!shouldUpdateLongMemory || stageFailed) return;
    await this.shortMemory.acknowledgeBatch(basePath, batch.entries);
  }
}
