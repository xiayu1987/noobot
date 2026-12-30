/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { AgentContextFactory, AgentRuntimeFacade } from "../../runtime/index.js";
import { SessionExecutionInitializer } from "../execution/initializer.js";
import { SessionExecutionFinalizer } from "../execution/finalizer.js";
import { SessionTurnPersister } from "../execution/turn-persister.js";
import { SessionExecutionRunner } from "../execution/runner.js";
import { BotManageValidator } from "../config/validator.js";
import { mergeRunConfigPluginPolicy, RunConfigResolver } from "@noobot/agent-config-protocol";
import { MemoryPostProcessService } from "../execution/memory-postprocess.js";
import { createDetachedSubSessionRunner } from "./detached-subsession-runner.js";
import { ModelMessageRuntimeHelpers } from "./model-message-runtime-helpers.js";
import { createRunConfigPluginPreparer } from "./session-plugin-runtime-adapter.js";
import { prepareTurnInput, prepareAgentTurnExecution } from "./turn-execution-preparer.js";
import { isFunction } from "@noobot/shared/value";
import { commitSummaryCheckpoint } from "./summary-checkpoint-committer.js";
import { PendingOperations } from "../../shared/pending-operations.js";

const ENGINE_DEPENDENCY_FIELDS = Object.freeze([
  "globalConfig",
  "session",
  "memory",
  "attach",
  "skill",
  "configService",
  "workspaceService",
  "workspaceAdmission",
  "errorLogger",
  "botManager",
  "agentRunner",
  "pluginRuntimeBundle",
]);

function assertEngineDependencies(dependencies) {
  const missing = ENGINE_DEPENDENCY_FIELDS.filter(
    (field) => dependencies?.[field] === undefined || dependencies[field] === null,
  );
  if (missing.length) {
    throw new TypeError(`SessionExecutionEngine requires: ${missing.join(",")}`);
  }
  if (!isFunction(dependencies.now)) {
    throw new TypeError("SessionExecutionEngine requires now");
  }
  if (!isFunction(dependencies.agentRunner)) {
    throw new TypeError("SessionExecutionEngine agentRunner must be a function");
  }
  const { loadedPlugins, pluginRuntime } = dependencies.pluginRuntimeBundle;
  if (!loadedPlugins || !pluginRuntime) {
    throw new TypeError(
      "SessionExecutionEngine pluginRuntimeBundle requires loadedPlugins,pluginRuntime",
    );
  }
}

export class SessionExecutionEngine {
  constructor(dependencies) {
    assertEngineDependencies(dependencies);
    this.operations = new PendingOperations();
    this._assignCoreDependencies(dependencies);
    this._initializeCoreServices();
    this._initializeRuntimeServices();
    this._initializeExecutionServices();
    this.runner = this._createRunner();
  }

  _assignCoreDependencies({
    globalConfig,
    session,
    memory,
    attach,
    skill,
    configService,
    workspaceService,
    workspaceAdmission,
    errorLogger,
    botManager,
    agentRunner,
    pluginRuntimeBundle,
    now,
  }) {
    this.globalConfig = globalConfig;
    this.session = session;
    this.memory = memory;
    this.attach = attach;
    this.skill = skill;
    this.configService = configService;
    this.workspaceService = workspaceService;
    this.workspaceAdmission = workspaceAdmission;
    this.errorLogger = errorLogger;
    this.botManager = botManager;
    this.agentRunner = agentRunner;
    this.pluginRuntimeBundle = pluginRuntimeBundle;
    this.now = now;
  }

  _initializeCoreServices() {
    this.validator = new BotManageValidator();
    this.runConfigResolver = new RunConfigResolver({
      globalConfig: this.globalConfig,
    });
    this.memoryPostProcessService = new MemoryPostProcessService({
      workspaceAdmission: this.workspaceAdmission,
      globalConfig: this.globalConfig,
      session: this.session,
      memory: this.memory,
      errorLogger: this.errorLogger,
      now: this.now,
    });
  }

  _initializeRuntimeServices() {
    this.agentContextFactory = this._createAgentContextFactory();
    this.agentRuntimeFacade = new AgentRuntimeFacade({
      contextFactory: this.agentContextFactory,
      turnRunner: this.agentRunner,
    });
    this.modelMessageRuntimeHelpers = new ModelMessageRuntimeHelpers({
      session: this.session,
    });
    this.runConfigPluginPreparer = this._createRunConfigPluginPreparer();
  }

  _initializeExecutionServices() {
    this.turnPersister = new SessionTurnPersister({
      session: this.session,
      now: this.now,
    });
    this.initializer = new SessionExecutionInitializer({
      session: this.session,
      configService: this.configService,
      workspaceService: this.workspaceService,
      now: this.now,
    });
    this.finalizer = new SessionExecutionFinalizer({
      session: this.session,
      memoryPostProcessService: this.memoryPostProcessService,
      now: this.now,
    });
  }

  _createAgentContextFactory() {
    return new AgentContextFactory({
      now: this.now,
      globalConfig: this.globalConfig,
      session: this.session,
      memory: this.memory,
      attach: this.attach,
      skill: this.skill,
      botManager: this.botManager,
      errorLogger: this.errorLogger,
    });
  }

  _createRunConfigPluginPreparer() {
    return createRunConfigPluginPreparer({
      loadedPlugins: this.pluginRuntimeBundle.loadedPlugins,
      configService: this.configService,
      globalConfig: this.globalConfig,
      workspaceService: this.workspaceService,
      createPluginResolveModelMessages: () =>
        this.modelMessageRuntimeHelpers.createResolveModelMessages(),
      createDetachedSubSessionRunner: () => this._createDetachedSubSessionRunner(),
    });
  }

  _createRunner() {
    const runnerValidationDeps = {
      normalizeRunMessage: (message) => this._normalizeRunMessage(message),
      validateRunInput: (payload) => this._validateRunInput(payload),
    };
    const runnerRuntimeDeps = {
      initializeRunSessionRuntime: (payload) => this._initializeRunSessionRuntime(payload),
      resolveScenarioRunConfig: (runConfig = {}, userConfig = {}) =>
        this._resolveScenarioRunConfig(runConfig, userConfig),
      prepareRunConfig: (payload = {}) => this._prepareRunConfig(payload),
      buildContextBuilder: (payload) => this._buildContextBuilder(payload),
      prepareTurnInput: ({ buildContextPayload }) =>
        prepareTurnInput({ attachmentService: this.attach, buildContextPayload }),
      prepareAgentTurnExecution: (payload = {}) => this._prepareAgentTurnExecution(payload),
      commitSummaryCheckpoint: (payload = {}) =>
        commitSummaryCheckpoint({
          session: this.session,
          turnPersister: this.turnPersister,
          ...payload,
        }),
    };
    const runnerPersistenceDeps = {
      appendAgentMessages: (payload = {}) => this.turnPersister.appendAgentMessages(payload),
      bindSessionTurnAttachments: (payload = {}) => this.session.bindTurnAttachments(payload),
      assertReusedUserTurnIdentity: (payload = {}) => this._assertReusedUserTurnIdentity(payload),
      finalizeRunSession: (payload) => this._finalizeRunSession(payload),
      saveExecutionReport: (payload = {}) => this.session.saveExecutionReport(payload),
      getExecutionTurnLogs: (payload = {}) => this.session.getExecutionTurnLogs(payload),
    };
    return new SessionExecutionRunner({
      agentRunner: (payload = {}) => this.agentRuntimeFacade.runTurn(payload),
      errorLogger: this.errorLogger,
      ...runnerValidationDeps,
      ...runnerRuntimeDeps,
      ...runnerPersistenceDeps,
      now: this.now,
    });
  }

  _normalizeRunMessage(message) {
    return this.validator.normalizeRunMessage(message);
  }

  _validateRunInput({ userId, sessionId, caller, parentSessionId }) {
    this.validator.validateRunInput({
      userId,
      sessionId,
      caller,
      parentSessionId,
    });
  }

  _resolveScenarioRunConfig(runConfig = {}, userConfig = {}) {
    const globalConfig = this.configService?.globalConfigFor?.(userConfig);
    const resolver =
      globalConfig && globalConfig !== this.globalConfig
        ? new RunConfigResolver({ globalConfig })
        : this.runConfigResolver;
    return resolver.resolveScenarioRunConfig(runConfig, userConfig);
  }

  _prepareRunConfig({ userId = "", runConfig = {}, userConfig = {} } = {}) {
    return this.runConfigPluginPreparer.prepareRunConfig({
      userId,
      runConfig,
      userConfig,
    });
  }

  async resolveExecutionIntent({ userId = "", runConfig = {}, turnScopeId = "" } = {}) {
    return this._runInWorkspace(userId, async () => {
      const basePath = await this.workspaceService.ensureUserWorkspace(userId);
      const userConfig = await this.configService.loadUserConfig(basePath);
      const scenarioResolvedRunConfig = this._resolveScenarioRunConfig(runConfig, userConfig);
      return this.runConfigPluginPreparer.resolveExecutionIntent({
        userId,
        runConfig: scenarioResolvedRunConfig,
        userConfig,
        turnScopeId,
      });
    });
  }

  _mergeRunConfigPluginPolicy({
    baseRunConfig = {},
    runConfigPatch = {},
    disabledPlugins = [],
  } = {}) {
    return mergeRunConfigPluginPolicy({
      baseRunConfig,
      runConfigPatch,
      disabledPlugins,
    });
  }

  _createDetachedSubSessionRunner() {
    return createDetachedSubSessionRunner({
      runInWorkspace: (userId, operation) => this._runInWorkspace(userId, operation),
      sessionRunner: this.runner,
      session: this.session,
      attachmentService: this.attach,
      mergeRunConfigPluginPolicy: (payload = {}) => this._mergeRunConfigPluginPolicy(payload),
      now: this.now,
    });
  }

  async runDetachedSubSession(payload = {}) {
    return this._createDetachedSubSessionRunner()(payload);
  }

  _buildContextBuilder({
    runtimeIdentity,
    userConfig,
    userMessageAttachments,
    systemMessages,
    eventListener,
    userInteractionBridge,
    runConfig,
    abortSignal,
    persistenceScope,
  }) {
    return this.agentContextFactory.buildContextBuilder({
      runtimeIdentity,
      userConfig,
      userMessageAttachments,
      systemMessages,
      eventListener,
      userInteractionBridge,
      runConfig,
      abortSignal,
      persistenceScope,
    });
  }

  async _prepareAgentTurnExecution({ buildContextPayload }) {
    return prepareAgentTurnExecution(this, { buildContextPayload });
  }

  async _assertReusedUserTurnIdentity(payload = {}) {
    return this.session.assertReusedUserTurnIdentity(payload);
  }

  async _initializeRunSessionRuntime(payload) {
    return this.initializer.initializeRunSessionRuntime(payload);
  }

  async _finalizeRunSession(payload) {
    return this.finalizer.finalizeRunSession(payload);
  }

  _runInWorkspace(userId, operation) {
    return this.operations.run(() => this.workspaceAdmission.run(userId, operation));
  }

  async runSession(payload) {
    return this._runInWorkspace(payload?.userId, () => this.runner.runSession(payload));
  }

  async close() {
    await this.operations.close();
    await this.memoryPostProcessService.drain();
  }
}
