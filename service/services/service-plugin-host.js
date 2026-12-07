/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import express from "express";
import {
  createHookManager,
  HOOK_POINT,
  requireSessionDeletionHookContext,
  requireSessionDeletionHookCompletion,
} from "@noobot/hook-protocol";
import {
  PLUGIN_HOST_PORT,
  PLUGIN_LIFECYCLE_EVENT,
  PLUGIN_SURFACE,
  requireDeclaredPluginHook,
  requireDeclaredPluginHookEmission,
  requireDeclaredPluginRoute,
  serializePluginContributionIdentity,
} from "@noobot/plugin-protocol";
import { createJsonRouteWrapper } from "../routes/route-wrapper.js";
import {
  buildNoobotPluginDiagnostics,
  createContributionTransaction,
  createPluginActivationScope,
  createPluginHostFacade,
  getNoobotPluginRuntime,
  listLoadedNoobotPluginEntries,
  loadNoobotPluginRuntimeCandidate,
  readPluginRuntimeParamReceipt,
} from "@noobot/plugin-runtime";
import {
  RUNTIME_EVENT_CATEGORIES,
  RUNTIME_EVENT_CHANNELS,
  writeRuntimeEvent,
} from "@noobot/runtime-events";
import { text, isFunction } from "@noobot/shared/value";
import { HTTP_STATUS } from "#agent/constants";

function reportPluginEvent(record = {}) {
  void writeRuntimeEvent({
    scope: "startup",
    source: "service",
    channel: RUNTIME_EVENT_CHANNELS.DIRECT,
    category: RUNTIME_EVENT_CATEGORIES.STATE,
    level: record.event === PLUGIN_LIFECYCLE_EVENT.FAILED ? "error" : "info",
    event: record.event,
    data: record,
  });
}

function createGenerationOperations() {
  let running = 0;
  let drained;
  return {
    async run(operation) {
      if (drained) {
        throw Object.assign(new Error("Service plugin generation is retiring"), {
          code: "RUNTIME_CLOSED",
          statusCode: HTTP_STATUS.SERVICE_UNAVAILABLE,
        });
      }
      running += 1;
      try {
        return await operation();
      } finally {
        running -= 1;
        if (running === 0) drained?.resolve();
      }
    },
    drain() {
      drained ??= Promise.withResolvers();
      if (running === 0) drained.resolve();
      return drained.promise;
    },
  };
}

function createRouteGeneration(context, operations) {
  if (!isFunction(context?.enforceUserScopeParam))
    throw new TypeError("service plugin routes require an enforceUserScopeParam guard");
  if (!isFunction(context.runBotOperation))
    throw new TypeError("service plugin routes require runBotOperation");
  const router = express.Router();
  router.param("userId", context.enforceUserScopeParam);
  const jsonRoute = createJsonRouteWrapper({ translateText: context?.translateText });
  const endpointKeys = new Set();
  const routes = [];
  return Object.freeze({
    routes,
    stage(entry, routeId, handler) {
      if (!isFunction(handler)) throw new TypeError(`plugin route handler is required: ${routeId}`);
      const route = requireDeclaredPluginRoute(entry.manifest, routeId);
      for (const routePath of route.paths) {
        const endpoint = `${route.method} ${routePath}`;
        if (endpointKeys.has(endpoint))
          throw new Error(`duplicate plugin route endpoint: ${endpoint}`);
        endpointKeys.add(endpoint);
      }
      routes.push(Object.freeze({ entry, route, handler }));
      return Object.freeze({ id: route.id, method: route.method, paths: [...route.paths] });
    },
    commit() {
      for (const { route, handler } of routes) {
        const register = router[String(route.method || "").toLowerCase()];
        if (!isFunction(register))
          throw new Error(`service does not support route method ${route.method}`);
        for (const routePath of route.paths)
          register.call(
            router,
            routePath,
            jsonRoute((req, res) =>
              operations.run(() => context.runBotOperation(() => handler(req, res))),
            ),
          );
      }
      return router;
    },
  });
}

export function createServicePluginHost({
  loadPluginRuntime = getNoobotPluginRuntime,
  refreshPluginRuntime = loadNoobotPluginRuntimeCandidate,
  pluginRootDir = "",
} = {}) {
  const runtimeOptions = {
    surface: PLUGIN_SURFACE.SERVICE,
    ...(text(pluginRootDir) ? { pluginRootDir: String(pluginRootDir).trim() } : {}),
  };
  let runtimePromise = null;
  let activationPromise = null;
  let activeGeneration = null;
  let retirementFailure = null;
  let mountedApp = null;
  let activationContext = null;
  let lifecycleGeneration = 0;
  let lifecycleState = "active";
  let disposalPromise = null;

  function assertLifecycleOwnership(generation) {
    if (lifecycleState !== "active" || generation !== lifecycleGeneration) {
      throw new Error("service plugin activation lost lifecycle ownership");
    }
  }

  function load({ refresh = false } = {}) {
    if (refresh) return refreshPluginRuntime(runtimeOptions);
    if (activeGeneration) return activeGeneration.runtime;
    if (!runtimePromise) runtimePromise = loadPluginRuntime(runtimeOptions);
    return runtimePromise;
  }

  function mountDispatcher(app) {
    if (!app || !isFunction(app.use))
      throw new TypeError("service plugin host requires an Express application");
    if (mountedApp && mountedApp !== app)
      throw new Error("service plugin host cannot mount on multiple applications");
    if (!mountedApp) {
      app.use((req, res, next) => {
        if (!activeGeneration) return next();
        return activeGeneration.router(req, res, next);
      });
      mountedApp = app;
    }
  }

  async function activatePlugins({ app, context = {}, refresh = false } = {}) {
    if (lifecycleState !== "active") throw new Error("service plugin host is disposed");
    if (!refresh && (activationPromise || activeGeneration)) {
      throw new Error("service plugin routes are already being registered or active");
    }
    const operationGeneration = lifecycleGeneration;
    const previousOperation = activationPromise;
    const operation = (async () => {
      if (previousOperation) {
        try {
          await previousOperation;
        } catch {
          void 0;
        }
      }
      assertLifecycleOwnership(operationGeneration);
      if (retirementFailure) {
        throw new Error("Service plugin retirement failed; restart before refreshing again", {
          cause: retirementFailure.error,
        });
      }
      mountDispatcher(app);
      const runtime = await load({ refresh });
      assertLifecycleOwnership(operationGeneration);
      for (const record of runtime.lifecycleEvents || []) reportPluginEvent(record);
      if (runtime.errors?.length) {
        throw new Error(
          `service plugin runtime failed: ${runtime.errors.map((item) => `${item.pluginId}: ${item.message}`).join("; ")}`,
        );
      }
      const candidateHooks = createHookManager();
      const operations = createGenerationOperations();
      const generation = createRouteGeneration(context, operations);
      const scope = await createPluginActivationScope({
        entries: listLoadedNoobotPluginEntries(runtime),
        lifecycleSink: reportPluginEvent,
        configFactory: (entry) => entry.manifest.configuration?.defaults || {},
        transactionFactory: () => {
          const routeStart = generation.routes.length;
          return createContributionTransaction({
            commit: () => undefined,
            rollback: (staged) => {
              for (const item of [...staged].reverse()) item.unregister?.();
              generation.routes.splice(routeStart);
            },
          });
        },
        hostFactory: (entry, transaction) =>
          createPluginHostFacade({
            entry,
            capabilityAdapters: {
              [PLUGIN_HOST_PORT.HOOKS_REGISTER]: {
                path: ["hooks", "register"],
                value(point, handler, options = {}) {
                  const declaration = requireDeclaredPluginHook(
                    entry.manifest,
                    PLUGIN_SURFACE.SERVICE,
                    point,
                    options?.id,
                  );
                  const unregister = candidateHooks.on(point, handler, {
                    ...options,
                    id: serializePluginContributionIdentity({
                      pluginId: entry.pluginId,
                      surface: entry.surface,
                      localId: declaration.id,
                    }),
                  });
                  transaction.stage({
                    type: "hook",
                    point: declaration.point,
                    registrationId: declaration.id,
                    unregister,
                  });
                  return unregister;
                },
              },
              [PLUGIN_HOST_PORT.HOOKS_EMIT]: {
                path: ["hooks", "emit"],
                value(point, payload, options) {
                  requireDeclaredPluginHookEmission(entry.manifest, PLUGIN_SURFACE.SERVICE, point);
                  return candidateHooks.emit(point, payload, options);
                },
              },
              [PLUGIN_HOST_PORT.ROUTES_BIND]: {
                path: ["routes", "bind"],
                value: (routeId, handler) => {
                  const result = generation.stage(entry, routeId, handler);
                  transaction.stage({ type: "route", routeId });
                  return result;
                },
              },
              [PLUGIN_HOST_PORT.SERVICE_SESSIONS_READ]: {
                path: ["ports", "sessions"],
                value: context?.ports?.sessions?.forPlugin?.(entry.manifest),
              },
              [PLUGIN_HOST_PORT.SERVICE_WORKSPACE_ASSETS]: {
                path: ["ports", "workspaceAssets"],
                value: context?.ports?.workspaceAssets?.forPlugin?.(entry.pluginId),
              },
              [PLUGIN_HOST_PORT.SERVICE_HTTP_STATUS]: {
                path: ["ports", "http"],
                value: context?.ports?.http,
              },
            },
          }),
      });
      let candidateRouter;
      try {
        candidateRouter = generation.commit();
        assertLifecycleOwnership(operationGeneration);
      } catch (error) {
        await scope.dispose({ cause: error });
      }
      const previous = activeGeneration;
      activeGeneration = {
        scope,
        runtime,
        hooks: candidateHooks,
        router: candidateRouter,
        operations,
      };
      activationContext = { app, context };
      if (!previous) return { runtime, scope };
      await previous.operations.drain();
      try {
        await previous.scope.dispose();
      } catch (error) {
        retirementFailure = Object.freeze({ status: "failed", error });
        return Object.freeze({ runtime, retirement: retirementFailure });
      }
      return Object.freeze({ runtime, retirement: Object.freeze({ status: "completed" }) });
    })();
    activationPromise = operation;
    try {
      return await operation;
    } finally {
      if (activationPromise === operation) activationPromise = null;
    }
  }

  return Object.freeze({
    readRuntimeParamReceipt(pluginId, paramId) {
      return readPluginRuntimeParamReceipt(
        activeGeneration?.runtime ?? null,
        pluginId,
        paramId,
        Boolean(activeGeneration?.scope.getActivation(pluginId)),
      );
    },

    async registerServiceRoutes(app, context = {}) {
      const { runtime, scope } = await activatePlugins({ app, context });
      return listLoadedNoobotPluginEntries(runtime).map((entry) => ({
        pluginId: entry.pluginId,
        activation: scope.getActivation(entry.pluginId),
      }));
    },

    async refresh() {
      if (!activationContext) throw new Error("service plugins must be activated before refresh");
      return activatePlugins({ ...activationContext, refresh: true });
    },

    async getPluginDiagnostics({ refresh = false } = {}) {
      const runtime = await load({ refresh });
      return buildNoobotPluginDiagnostics(runtime);
    },

    listSessionDeletionHandlers() {
      if (!activeGeneration)
        throw new Error("service plugins must be activated during HTTP startup");
      return activeGeneration.hooks
        .list(HOOK_POINT.SERVICE.AFTER_SESSION_DELETE)
        .map(({ id }) => id);
    },

    async emitAfterSessionDelete({
      bot,
      userId,
      deletionKey,
      deletedSessionIds,
      pluginHandlerIds,
    }) {
      const generation = activeGeneration;
      if (!generation) throw new Error("service plugins must be activated during HTTP startup");
      const basePath = text(bot.getWorkspacePath(userId));
      const result = await generation.operations.run(() =>
        generation.hooks.emit(
          HOOK_POINT.SERVICE.AFTER_SESSION_DELETE,
          requireSessionDeletionHookContext({
            userId,
            deletionKey,
            deletedSessionIds,
            basePath,
            executionScope: "primary",
          }),
          { handlerIds: pluginHandlerIds },
        ),
      );
      requireSessionDeletionHookCompletion(result);
    },

    async dispose() {
      if (disposalPromise) return disposalPromise;
      if (lifecycleState === "disposed") return;
      lifecycleState = "disposing";
      lifecycleGeneration += 1;
      const pendingOperation = activationPromise;
      const generation = activeGeneration;
      activeGeneration = null;
      const drained = generation?.operations.drain();
      disposalPromise = (async () => {
        if (pendingOperation) {
          try {
            await pendingOperation;
          } catch {
            void 0;
          }
        }
        try {
          if (generation) {
            await drained;
            await generation.scope.dispose();
          }
        } finally {
          lifecycleState = "disposed";
        }
      })();
      return disposalPromise;
    },
  });
}
