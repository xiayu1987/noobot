/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  updateManifestCached,
  appendJsonlBuffered,
  initializeRun,
  writeJson,
} from "../store/store.js";
import { isHarnessPromptAlreadyInjected, injectSystemMessages } from "../prompt/prompt-injector.js";
import { nowIso, safeError } from "../data/record-builders.js";
import {
  HARNESS_ENGINEERING_CAPABILITIES,
  resolveCapabilityProfile,
} from "../capabilities/profile.js";
import { HARNESS_FLUSH_REASONS, HARNESS_RUN_STATUS } from "../core/constants.js";
import { HOOK_POINT } from "@noobot/hook-protocol";
import { createRunPaths } from "../core/context.js";
import { planRunFsmTransition } from "../fsm/state-machine.js";
import { resolveRunCompletion } from "../fsm/transitions.js";
import { appendFsmTransitionAudit } from "../fsm/audit.js";
import {
  buildTraceContextSnapshot,
  buildTraceEvent,
  buildTracePromptRecord,
} from "./event-builder.js";
import { readHarnessBucket } from "../capabilities/handlers/shared/bucket-utils.js";
import {
  HARNESS_I18N_KEYSET,
  resolveLocale as resolveHarnessLocale,
  translateI18nText,
} from "../capabilities/handlers/shared/i18n.js";
import { buildDefaultPolicyPrompt } from "./policy-prompt-matrix.js";
import {
  buildDynamicPolicyPromptSignature,
  resolveActiveDynamicPolicyPromptFromContext,
} from "../capabilities/handlers/shared/workflow/dynamic-policy-prompt.js";
import { text } from "@noobot/shared/value";

export { resolvePolicyPromptSelection } from "./policy-prompt-matrix.js";

function resolvePolicyPromptState(ctx) {
  const bucket = readHarnessBucket(ctx);
  if (!bucket) return null;
  const scopeId = ctx.turnScopeId;
  const current =
    bucket.policyPromptState && typeof bucket.policyPromptState === "object"
      ? bucket.policyPromptState
      : null;
  if (!current || current.scopeId !== scopeId) {
    bucket.policyPromptState = {
      scopeId,
      phase: "open",
      injectedDynamicSignature: "",
      lockedAt: "",
    };
  }
  return bucket.policyPromptState;
}

export function lockPolicyPromptForMainFlow(ctx) {
  const state = resolvePolicyPromptState(ctx);
  if (!state || state.phase === "locked") return false;
  state.phase = "locked";
  state.lockedAt = nowIso();
  return true;
}

function isStoppedSnapshotResumeTurn(ctx = {}) {
  return ctx.resumeFromStoppedSnapshot === true;
}

export function resolveFlushReasonByPoint(point) {
  if (
    point === HOOK_POINT.AGENT.CONTEXT_BUILD_ERROR ||
    point === HOOK_POINT.AGENT.ON_ERROR ||
    point === HOOK_POINT.AGENT.LLM_CALL_ERROR ||
    point === HOOK_POINT.AGENT.TOOL_CALL_ERROR
  ) {
    return HARNESS_FLUSH_REASONS.ERROR;
  }
  return resolveRunCompletion(point) ? HARNESS_FLUSH_REASONS.TERMINAL : HARNESS_FLUSH_REASONS.NONE;
}

function mergeManifest(current, ctx, patch, options, paths, plugin) {
  return {
    plugin: plugin.name,
    version: plugin.version,
    userId: ctx.userId,
    dialogProcessId: ctx.dialogProcessId,
    caller: text(ctx.caller),
    status: HARNESS_RUN_STATUS.RUNNING,
    startedAt: patch.updatedAt,
    capabilities: {
      domains: HARNESS_ENGINEERING_CAPABILITIES,
      profile: resolveCapabilityProfile(options.capabilityProfile),
      hookMap: options.capabilityRuntime?.hookMap || {},
    },
    paths: {
      runDir: paths.runDir,
      contextSnapshot: paths.contextSnapshot,
      events: paths.events,
      prompts: paths.prompts,
      policyChecks: paths.policyChecks,
      capabilityTraces: paths.capabilityTraces,
    },
    ...current,
    ...patch,
  };
}

function resolvePromptContent(point, ctx, options) {
  const finalOutput = point === HOOK_POINT.AGENT.BEFORE_FINAL_OUTPUT;
  const id = finalOutput ? "noobot-harness-final-response" : "noobot-harness-policy";
  const configured = String(finalOutput ? options.finalResponseText : options.promptText).trim();
  if (configured) return { id, content: configured, dynamicPrompt: null };
  const locale = resolveHarnessLocale(ctx);
  if (finalOutput) {
    return {
      id,
      content: translateI18nText(locale, HARNESS_I18N_KEYSET.SYSTEM_PROMPT.FINAL_RESPONSE),
      dynamicPrompt: null,
    };
  }
  const dynamicPrompt =
    point === HOOK_POINT.AGENT.BEFORE_LLM_CALL
      ? resolveActiveDynamicPolicyPromptFromContext(ctx, options.runtimeParams)
      : null;
  return {
    id,
    content: buildDefaultPolicyPrompt(locale, ctx, options, dynamicPrompt),
    dynamicPrompt,
  };
}

function hasCurrentPrompt({ modelContext }, id) {
  return (
    modelContext?.protocolVersion === 3 &&
    Array.isArray(modelContext.messages) &&
    isHarnessPromptAlreadyInjected(modelContext.messages, id)
  );
}

export async function injectPrompt(point, ctx, options) {
  if (!options.enabled || !options.promptPolicy) return;
  if (point === HOOK_POINT.AGENT.BEFORE_LLM_CALL && isStoppedSnapshotResumeTurn(ctx)) {
    return;
  }
  const isPolicyPrompt = point === HOOK_POINT.AGENT.BEFORE_LLM_CALL;
  const { id, content, dynamicPrompt } = resolvePromptContent(point, ctx, options);
  if (!content) return;
  const state = dynamicPrompt ? resolvePolicyPromptState(ctx) : null;
  const signature = state && buildDynamicPolicyPromptSignature(dynamicPrompt);
  const refreshPolicyPrompt =
    state?.phase === "open" && state.injectedDynamicSignature !== signature;

  if (!isPolicyPrompt && hasCurrentPrompt(ctx, id)) return;

  const injected = injectSystemMessages(ctx, {
    skipIds: new Set(),
    prompts: [
      {
        id,
        content,
        priority: options.promptPriority,
        mode: refreshPolicyPrompt ? "replace" : "after_system",
      },
    ],
    systemBlockIds: isPolicyPrompt ? new Set([id]) : new Set(),
    syncMessageBlocksSystem: isPolicyPrompt,
    persistToCurrentTurn: !isPolicyPrompt,
  });

  if (injected && state) {
    state.injectedDynamicSignature = signature;
  }

  if (!injected || !options.writePrompts) return;
  const paths = createRunPaths(ctx, options);
  if (!paths) return;
  await appendJsonlBuffered(
    paths,
    paths.prompts,
    buildTracePromptRecord({
      promptId: id,
      point,
      content,
      maxPreviewChars: options.runtimeParams.maxPreviewChars,
    }),
    options.jsonlFlushStrategy,
  );
}

export async function traceHook(point, ctx, options, plugin = {}) {
  if (!options.enabled || (!options.trace && (!options.promptPolicy || !options.writePrompts)))
    return;
  const startsRun =
    point === HOOK_POINT.AGENT.BEFORE_CONTEXT_BUILD ||
    (point === HOOK_POINT.AGENT.BEFORE_TURN && isStoppedSnapshotResumeTurn(ctx));
  if (!options.trace && !startsRun) return;
  const paths = createRunPaths(ctx, options);
  if (startsRun) await initializeRun(paths);
  if (!options.trace) return;
  const event = buildTraceEvent({ point, ctx, options });
  const flushReason = resolveFlushReasonByPoint(point);

  await appendJsonlBuffered(paths, paths.events, event, options.jsonlFlushStrategy, {
    reason: flushReason,
  });
  const capabilityTraceLogs = (
    Array.isArray(event.capabilityLogs) ? event.capabilityLogs : []
  ).filter((log) => log?.event === "capability_model_trace");
  for (const log of capabilityTraceLogs) {
    await appendJsonlBuffered(
      paths,
      paths.capabilityTraces,
      {
        eventId: event.eventId,
        point,
        timestamp: event.timestamp,
        userId: ctx.userId,
        sessionId: ctx.sessionId,
        dialogProcessId: ctx.dialogProcessId,
        ...log,
      },
      options.jsonlFlushStrategy,
      { reason: flushReason },
    );
  }

  if (point === HOOK_POINT.AGENT.AFTER_CONTEXT_BUILD && options.writeContextSnapshot) {
    await writeJson(
      paths,
      paths.contextSnapshot,
      buildTraceContextSnapshot({
        ctx,
        pluginName: plugin.name,
        pluginVersion: plugin.version,
      }),
    );
  }

  let fsm;
  await updateManifestCached(paths, options.runtimeParams, (current) => {
    fsm = planRunFsmTransition(point, ctx, paths, options, current);
    const updatedAt = nowIso();
    const patch = {
      updatedAt,
      lastEvent: { point, timestamp: event.timestamp, status: event.status },
      ...(fsm.completion && {
        status: fsm.completion,
        endedAt: updatedAt,
        error: safeError(ctx.error),
      }),
      fsmStatus: fsm.state,
      fsm: {
        state: fsm.state,
        updatedAt,
        lastPoint: point,
        rejectedTransition: fsm.rejected ? { attemptedState: fsm.attempted, at: updatedAt } : null,
        resumedFromCheckpoint: fsm.resumed,
      },
    };
    return mergeManifest(current, ctx, patch, options, paths, plugin);
  });
  await appendFsmTransitionAudit(paths, options, fsm.actions);

  return {
    fsmState: fsm.state,
    fsmRejected: fsm.rejected === true,
    fsmAttemptedState: fsm.attempted || null,
  };
}
