/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createHookManager, hookPointDomain, HOOK_POINT_DOMAIN } from "@noobot/hook-protocol";
import { deriveAgentExecutionId, EXECUTION_KIND } from "@noobot/session-protocol";
import {
  contributionsForSurface,
  PLUGIN_HOST_PORT,
  PLUGIN_LIFECYCLE_EVENT,
  PLUGIN_SURFACE,
  requireDeclaredPluginHook,
  requireDeclaredPluginHookEmission,
  requireDeclaredPluginTool,
  resolvePluginQuickSettings,
  serializePluginContributionIdentity,
} from "@noobot/plugin-protocol";
import {
  createContributionTransaction,
  createPluginActivationScopeSync,
  createPluginHostFacade,
  listLoadedNoobotPluginEntries,
  readPluginRuntimeParamReceipt,
  resolvePluginExecutionIntent,
} from "@noobot/plugin-runtime";
import {
  mergeConfig,
  createPluginPolicyApi,
  hasToolPolicyPatchContent,
  mergeToolPolicyPatch,
  createPluginConfigPlan,
  createConfigSnapshot,
} from "@noobot/agent-config-protocol";
import { createAgentCapabilityModelInvoker } from "../../runtime/capability-runner/index.js";
import { TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";
import { selectHookManager } from "./session-execution-engine-utils.js";
import { commitPluginArtifact, getPluginArtifact } from "./plugin-artifact-committer.js";
import { isPlainObject, text, isFunction } from "@noobot/shared/value";

function plainObject(value) {
  return isPlainObject(value) ? value : {};
}

function requireTurnScopeId(turnScopeId = "") {
  const scopeId = text(turnScopeId);
  if (!scopeId) throw new TypeError("execution intent requires turnScopeId");
  return scopeId;
}

function requireUserId(userId = "") {
  const normalized = text(userId);
  if (!normalized) throw new TypeError("plugin basePath resolution requires userId");
  return normalized;
}

function assertPreparerInput({
  globalConfig,
  workspaceService,
  loadedDynamicPlugins,
  createPluginResolveModelMessages,
  createDetachedSubSessionRunner,
}) {
  if (!isPlainObject(globalConfig)) {
    throw new TypeError("RunConfigPluginPreparer requires globalConfig object");
  }
  if (!isFunction(workspaceService?.getWorkspacePath)) {
    throw new TypeError("RunConfigPluginPreparer requires workspaceService.getWorkspacePath");
  }
  if (!(loadedDynamicPlugins?.registry instanceof Map)) {
    throw new TypeError("RunConfigPluginPreparer requires loadedDynamicPlugins.registry Map");
  }
  if (!isFunction(createPluginResolveModelMessages)) {
    throw new TypeError("RunConfigPluginPreparer requires createPluginResolveModelMessages");
  }
  if (!isFunction(createDetachedSubSessionRunner)) {
    throw new TypeError("RunConfigPluginPreparer requires createDetachedSubSessionRunner");
  }
}

function createRootExecutionIntent({ executionId, executionKind, origin, stage }) {
  return Object.freeze({
    executionId,
    executionKind,
    parentExecutionId: "",
    rootExecutionId: executionId,
    origin: Object.freeze(origin),
    stage,
  });
}

function managerForPoint(point = "", agentHooks, orchestrationHooks) {
  const domain = hookPointDomain(point);
  return domain === HOOK_POINT_DOMAIN.BOT || domain === HOOK_POINT_DOMAIN.WORKFLOW
    ? orchestrationHooks
    : agentHooks;
}

function createAgentContributionTransaction() {
  return createContributionTransaction({
    commit: () => undefined,
    rollback: (staged) => {
      for (const item of [...staged].reverse()) item.unregister?.();
    },
  });
}

export class RunConfigPluginPreparer {
  #activeScopes = new Set();

  constructor(input) {
    assertPreparerInput(input);
    const {
      globalConfig,
      workspaceService,
      loadedDynamicPlugins,
      createPluginResolveModelMessages,
      createDetachedSubSessionRunner,
    } = input;
    this.globalConfig = globalConfig;
    this.configService = input.configService;
    this.workspaceService = workspaceService;
    this.loadedDynamicPlugins = loadedDynamicPlugins;
    this.createPluginResolveModelMessages = createPluginResolveModelMessages;
    this.createDetachedSubSessionRunner = createDetachedSubSessionRunner;
  }

  readRuntimeParamReceipt(pluginId, paramId) {
    const isActive = this.#activeScopes.values().some((scope) => scope.getActivation(pluginId));
    return readPluginRuntimeParamReceipt(this.loadedDynamicPlugins, pluginId, paramId, isActive);
  }

  selectedEntries({ runConfig = {}, userConfig = {} } = {}) {
    const { entries, plan } = this.createConfigPlan({ runConfig, userConfig });
    const selected = new Set(plan.plugins.map((plugin) => plugin.pluginId));
    return entries.filter((entry) => selected.has(entry.pluginId));
  }

  createConfigPlan({ runConfig = {}, userConfig = {} } = {}) {
    const effectiveConfig = mergeConfig(
      this.configService?.globalConfigFor?.(userConfig) ?? this.globalConfig,
      plainObject(userConfig),
    );
    const entries = listLoadedNoobotPluginEntries(this.loadedDynamicPlugins);
    const plan = createPluginConfigPlan({
      runConfig,
      effectiveConfig,
      manifests: entries.map((entry) => ({
        pluginId: entry.pluginId,
        defaults: entry.manifest.configuration?.defaults,
      })),
    });
    return { entries, plan, effectiveConfig };
  }

  resolveExecutionIntent({ runConfig = {}, userConfig = {}, turnScopeId = "" } = {}) {
    const selected = this.selectedEntries({ runConfig, userConfig });
    resolvePluginQuickSettings(selected, runConfig.scenario, runConfig.pluginQuickSettings);
    const declarations = selected
      .map((entry) => resolvePluginExecutionIntent(this.loadedDynamicPlugins, entry.pluginId))
      .filter(Boolean);
    if (declarations.length > 1) {
      throw new Error(
        `multiple selected plugins declare execution intent: ${declarations.map((item) => item.pluginId).join(", ")}`,
      );
    }
    const scopeId = requireTurnScopeId(turnScopeId);
    const declaration = declarations[0];
    if (!declaration) {
      return createRootExecutionIntent({
        executionId: deriveAgentExecutionId({ turnScopeId: scopeId }),
        executionKind: EXECUTION_KIND.AGENT,
        origin: {},
        stage: "",
      });
    }
    const executionId = `${declaration.idPrefix}:${scopeId}`;
    return createRootExecutionIntent({
      executionId,
      executionKind: declaration.kind,
      origin: { type: declaration.originType, [declaration.originIdKey]: executionId },
      stage: text(declaration.stage),
    });
  }

  #resolveOptions({ entry, options, userId, configSnapshot }) {
    const basePath =
      text(options.basePath) || this.workspaceService.getWorkspacePath(requireUserId(userId));
    const next = { ...options, enabled: true, mode: "on", basePath };
    const agentContributions = contributionsForSurface(entry.manifest, PLUGIN_SURFACE.AGENT);
    const hasExecutionIntent = Boolean(agentContributions?.executionIntent);
    if (agentContributions?.capabilityModel) {
      next.resolveModelMessages = this.createPluginResolveModelMessages();
      next.capabilityModelInvoker = createAgentCapabilityModelInvoker({
        maxTurns: TURN_THRESHOLDS.capability.miniRunnerMaxToolTurns,
        enableToolBinding: false,
        pluginId: entry.pluginId,
        configSnapshot,
      });
    }
    if (hasExecutionIntent) next.subSessionRunner = this.createDetachedSubSessionRunner();
    return next;
  }

  #registerHook(
    { entry, transaction, agentHooks, orchestrationHooks },
    point,
    handler,
    registrationOptions = {},
  ) {
    const declaration = requireDeclaredPluginHook(
      entry.manifest,
      PLUGIN_SURFACE.AGENT,
      point,
      registrationOptions?.id,
    );
    const manager = managerForPoint(point, agentHooks, orchestrationHooks);
    const unregister = manager.on(point, handler, {
      ...registrationOptions,
      id: serializePluginContributionIdentity({
        pluginId: entry.pluginId,
        surface: entry.surface,
        localId: registrationOptions?.id,
      }),
    });
    transaction.stage({
      type: "hook",
      point: declaration.point,
      registrationId: declaration.id,
      unregister,
    });
    return unregister;
  }

  #collectActivationOptions({ entries, plan, userId, effectiveConfig, runConfig }) {
    const optionsByPluginId = new Map(
      plan.plugins.map(({ pluginId, options }) => [pluginId, options]),
    );
    const configSnapshot = createConfigSnapshot({
      config: effectiveConfig,
      scope: { kind: "agent_turn", userId: text(userId) },
    });
    const configuredPlugins = { ...plainObject(runConfig.plugins) };
    for (const entry of entries) {
      configuredPlugins[entry.pluginId] = this.#resolveOptions({
        entry,
        options: optionsByPluginId.get(entry.pluginId),
        userId,
        configSnapshot,
      });
    }
    return configuredPlugins;
  }

  prepareRunConfig({ userId = "", runConfig = {}, userConfig = {} } = {}) {
    if (Object.hasOwn(runConfig, "pluginActivationScope")) {
      throw new TypeError("prepareRunConfig requires an unprepared run config");
    }
    const {
      entries: loadedEntries,
      plan,
      effectiveConfig,
    } = this.createConfigPlan({
      runConfig,
      userConfig,
    });
    const selectedIds = new Set(plan.plugins.map(({ pluginId }) => pluginId));
    const entries = loadedEntries.filter(({ pluginId }) => selectedIds.has(pluginId));
    const quickSettings = resolvePluginQuickSettings(
      entries,
      runConfig.scenario,
      runConfig.pluginQuickSettings,
    );
    if (plan.pluginsDisabled) {
      return {
        ...runConfig,
        selectedPlugins: plan.selectedPlugins,
        disabledPlugins: plan.disabledPlugins,
        plugins: {},
        hookManager: null,
        botHookManager: null,
        pluginActivationScope: null,
      };
    }
    const agentHooks = selectHookManager({
      runConfig,
      managerKey: "hookManager",
      createManager: createHookManager,
    });
    const orchestrationHooks = selectHookManager({
      runConfig,
      managerKey: "botHookManager",
      createManager: createHookManager,
    });
    const policy = createPluginPolicyApi({ baseToolPolicy: runConfig?.toolPolicy });
    const pluginTools = new Map();
    const configuredPlugins = this.#collectActivationOptions({
      entries,
      plan,
      userId,
      effectiveConfig,
      runConfig,
    });
    const pluginLifecycleEvents = [];
    const { runtimeParamsRevision } = this.loadedDynamicPlugins;
    const pluginActivationScope = createPluginActivationScopeSync({
      entries,
      lifecycleSink: (record) => {
        if (record.event === PLUGIN_LIFECYCLE_EVENT.DEACTIVATING) {
          this.#activeScopes.delete(pluginActivationScope);
          return;
        }
        pluginLifecycleEvents.push({ ...record, runtimeParamsRevision });
      },
      configFactory: (entry) => configuredPlugins[entry.pluginId],
      transactionFactory: createAgentContributionTransaction,
      hostFactory: (entry, transaction) =>
        createPluginHostFacade({
          entry,
          quickSettings: quickSettings.get(entry.pluginId),
          capabilityAdapters: {
            [PLUGIN_HOST_PORT.HOOKS_REGISTER]: {
              path: ["hooks", "register"],
              value: (point, handler, registrationOptions) =>
                this.#registerHook(
                  { entry, transaction, agentHooks, orchestrationHooks },
                  point,
                  handler,
                  registrationOptions,
                ),
            },
            [PLUGIN_HOST_PORT.HOOKS_EMIT]: {
              path: ["hooks", "emit"],
              value(point, payload, emitOptions) {
                requireDeclaredPluginHookEmission(entry.manifest, PLUGIN_SURFACE.AGENT, point);
                return managerForPoint(point, agentHooks, orchestrationHooks).emit(
                  point,
                  payload,
                  emitOptions,
                );
              },
            },
            [PLUGIN_HOST_PORT.POLICY_PATCH]: {
              path: ["policy", "patch"],
              value: (patch) => policy.patch(patch),
            },
            [PLUGIN_HOST_PORT.ARTIFACTS_COMMIT]: {
              path: ["artifacts", "commit"],
              value: (artifact, toolContext) =>
                commitPluginArtifact({ pluginId: entry.pluginId, artifact, toolContext }),
            },
            [PLUGIN_HOST_PORT.ARTIFACTS_GET]: {
              path: ["artifacts", "get"],
              value: (artifact, toolContext) =>
                getPluginArtifact({ pluginId: entry.pluginId, artifact, toolContext }),
            },
            [PLUGIN_HOST_PORT.TOOLS_REGISTER]: {
              path: ["tools", "register"],
              value: (toolId, factory) => {
                const declaration = requireDeclaredPluginTool(entry.manifest, toolId);
                if (!isFunction(factory))
                  throw new TypeError(`plugin tool factory is required: ${toolId}`);
                if (pluginTools.has(declaration.id)) {
                  throw new Error(`duplicate plugin tool: ${declaration.id}`);
                }
                const contribution = {
                  id: declaration.id,
                  name: declaration.name,
                  factory,
                  pluginId: entry.pluginId,
                };
                pluginTools.set(declaration.id, contribution);
                transaction.stage({ type: "tool", toolId: declaration.id });
                return contribution;
              },
            },
          },
        }),
    });
    if (entries.length) this.#activeScopes.add(pluginActivationScope);

    const toolPolicyPatch = policy.snapshot();
    const shouldAttachPolicy =
      Object.keys(plainObject(runConfig?.toolPolicy)).length > 0 ||
      hasToolPolicyPatchContent({
        toolPolicyPatch,
      });
    return {
      ...runConfig,
      hookManager: agentHooks,
      botHookManager: orchestrationHooks,
      pluginLifecycleEvents,
      pluginActivationScope,
      ...(shouldAttachPolicy
        ? {
            toolPolicy: mergeToolPolicyPatch({
              baseToolPolicy: runConfig?.toolPolicy,
              toolPolicyPatch,
            }),
          }
        : {}),
      plugins: configuredPlugins,
      pluginTools: [...pluginTools.values()],
    };
  }
}
