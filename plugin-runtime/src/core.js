/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  resolvePluginOptions,
  projectPluginIdentity,
  createPluginLifecycleRecord,
  PLUGIN_LIFECYCLE_EVENT,
  portsForPluginSurface,
  pluginRuntimeParamsOfKind,
  PLUGIN_RUNTIME_PARAM_KIND,
  validatePluginContributionReceipt,
  validatePluginActivationResult,
} from "@noobot/plugin-protocol";
import { text, isFunction, isObjectLike } from "@noobot/shared/value";

function normalizePath(path = []) {
  const normalized = Array.isArray(path) ? path.map((item) => text(item)).filter(Boolean) : [];
  if (!normalized.length) throw new TypeError("plugin capability facade path is required");
  return normalized;
}

function assignFacadePath(target, path, value, ownedContainers) {
  let cursor = target;
  for (const segment of path.slice(0, -1)) {
    const existing = Object.hasOwn(cursor, segment) ? cursor[segment] : undefined;
    if (!existing) {
      const container = Object.create(null);
      Object.defineProperty(cursor, segment, {
        configurable: false,
        enumerable: true,
        value: container,
        writable: false,
      });
      ownedContainers.add(container);
      cursor = container;
    } else if (!ownedContainers.has(existing)) {
      throw new Error(`plugin host facade path conflicts with public context: ${path.join(".")}`);
    } else {
      cursor = existing;
    }
  }
  const leaf = path[path.length - 1];
  if (Object.hasOwn(cursor, leaf))
    throw new Error(`duplicate plugin host facade path: ${path.join(".")}`);
  Object.defineProperty(cursor, leaf, {
    configurable: false,
    enumerable: true,
    value,
    writable: false,
  });
}

export function createPluginHostFacade({
  entry = null,
  capabilityAdapters = {},
  publicContext = {},
  quickSettings,
} = {}) {
  if (!entry?.manifest) throw new TypeError("loaded plugin entry is required");
  const facade = { ...(publicContext && typeof publicContext === "object" ? publicContext : {}) };
  const consumes = (kind) =>
    pluginRuntimeParamsOfKind(entry.manifest, kind).some(({ consumers }) =>
      consumers.includes(entry.surface),
    );
  const hasOperatorParams = consumes(PLUGIN_RUNTIME_PARAM_KIND.OPERATOR);
  const hasQuickSettings = consumes(PLUGIN_RUNTIME_PARAM_KIND.QUICK);
  if (hasOperatorParams && !entry.runtimeParams)
    throw new Error(`runtime parameters not initialized: ${entry.pluginId}/${entry.surface}`);
  if (hasQuickSettings && !quickSettings)
    throw new Error(`quick settings not resolved: ${entry.pluginId}/${entry.surface}`);
  if (hasOperatorParams || hasQuickSettings) {
    Object.defineProperty(facade, "runtimeParams", {
      value: hasQuickSettings
        ? Object.freeze({ ...entry.runtimeParams, ...quickSettings })
        : entry.runtimeParams,
      enumerable: true,
    });
  }
  const ownedContainers = new Set([facade]);
  for (const port of portsForPluginSurface(entry.manifest, entry.surface)) {
    const descriptor = capabilityAdapters?.[port];
    if (!isObjectLike(descriptor)) {
      throw new Error(`plugin ${entry.pluginId} requires unavailable host port ${port}`);
    }
    assignFacadePath(facade, normalizePath(descriptor.path), descriptor.value, ownedContainers);
  }
  for (const container of [...ownedContainers].reverse()) Object.freeze(container);
  return facade;
}

export function createContributionTransaction({ commit, rollback = null } = {}) {
  if (!isFunction(commit)) throw new TypeError("contribution transaction commit is required");
  const staged = [];
  let state = "staging";
  return Object.freeze({
    get state() {
      return state;
    },
    stage(contribution) {
      if (state !== "staging")
        throw new Error(`cannot stage contribution while transaction is ${state}`);
      staged.push(contribution);
      return contribution;
    },
    receipt() {
      return Object.freeze([...staged]);
    },
    commit() {
      if (state !== "staging")
        throw new Error(`cannot commit contribution transaction while ${state}`);
      const result = commit(Object.freeze([...staged]));
      state = "committed";
      return result;
    },
    rollback() {
      if (state === "rolled_back") return;
      if (state === "committed" && !isFunction(rollback)) {
        throw new Error("committed contribution transaction has no rollback operation");
      }
      const previousState = state;
      state = "rolled_back";
      if (typeof rollback === "function")
        return rollback(Object.freeze([...staged]), previousState);
    },
  });
}

function emitLifecycle(lifecycleSink, event, entry, options = {}) {
  const record = createPluginLifecycleRecord({ event, entry, ...options });
  if (typeof lifecycleSink === "function") lifecycleSink(record);
  return record;
}

function captureLifecycle({ lifecycleEvents, lifecycleSink, event, entry, options = {}, errors }) {
  try {
    const record = emitLifecycle(lifecycleSink, event, entry, options);
    lifecycleEvents.push(record);
    return record;
  } catch (error) {
    errors.push(error);
    return null;
  }
}

function ensureSync(value, operation) {
  if (value && isFunction(value.then)) throw new TypeError(`${operation} must be synchronous`);
  return value;
}

function cleanupError(primaryError, errors, message) {
  if (!errors.length) return primaryError || null;
  if (!primaryError && errors.length === 1) return errors[0];
  return new AggregateError(
    primaryError ? [primaryError, ...errors] : errors,
    primaryError?.message || message,
    primaryError ? { cause: primaryError } : undefined,
  );
}

function captureCleanupOutcome({
  lifecycleEvents,
  lifecycleSink,
  entry,
  successEvent,
  entryErrors,
  errors,
}) {
  errors.push(...entryErrors);
  captureLifecycle({
    lifecycleEvents,
    lifecycleSink,
    event: entryErrors.length ? PLUGIN_LIFECYCLE_EVENT.FAILED : successEvent,
    entry,
    options: entryErrors.length
      ? { error: cleanupError(null, entryErrors, "plugin cleanup failed") }
      : {},
    errors,
  });
}

function createScopeHandle({
  entries,
  activations,
  transactions,
  lifecycleEvents,
  lifecycleSink,
  synchronous,
}) {
  let disposed = false;
  let disposalRequested = false;
  let disposalOptions;
  let leaseCount = 0;
  let disposalPromise = null;
  const cleaned = new Set();
  function* pendingDisposals(errors) {
    for (const entry of [...entries].reverse()) {
      const activation = activations.get(entry.pluginId);
      if (!activation || cleaned.has(entry.pluginId)) continue;
      cleaned.add(entry.pluginId);
      captureLifecycle({
        lifecycleEvents,
        lifecycleSink,
        event: PLUGIN_LIFECYCLE_EVENT.DEACTIVATING,
        entry,
        errors,
      });
      yield { entry, activation, transaction: transactions.get(entry.pluginId) };
    }
  }

  const performDispose = synchronous
    ? ({ cause = null } = {}) => {
        if (disposed) {
          if (cause) throw cause;
          return;
        }
        disposed = true;
        const errors = [];
        for (const { entry, activation, transaction } of pendingDisposals(errors)) {
          const entryErrors = [];
          try {
            ensureSync(transaction?.rollback(), `plugin ${entry.pluginId} rollback`);
          } catch (error) {
            entryErrors.push(error);
          }
          try {
            ensureSync(activation.dispose(), `plugin ${entry.pluginId} dispose`);
          } catch (error) {
            entryErrors.push(error);
          }
          captureCleanupOutcome({
            lifecycleEvents,
            lifecycleSink,
            entry,
            successEvent: PLUGIN_LIFECYCLE_EVENT.DEACTIVATED,
            entryErrors,
            errors,
          });
        }
        activations.clear();
        const error = cleanupError(cause, errors, "plugin scope disposal failed");
        if (error) throw error;
      }
    : ({ cause = null } = {}) => {
        if (disposalPromise) return disposalPromise;
        disposed = true;
        disposalPromise = (async () => {
          const errors = [];
          for (const { entry, activation, transaction } of pendingDisposals(errors)) {
            const entryErrors = [];
            try {
              await transaction?.rollback();
            } catch (error) {
              entryErrors.push(error);
            }
            try {
              await activation.dispose();
            } catch (error) {
              entryErrors.push(error);
            }
            captureCleanupOutcome({
              lifecycleEvents,
              lifecycleSink,
              entry,
              successEvent: PLUGIN_LIFECYCLE_EVENT.DEACTIVATED,
              entryErrors,
              errors,
            });
          }
          activations.clear();
          const error = cleanupError(cause, errors, "plugin scope disposal failed");
          if (error) throw error;
        })();
        return disposalPromise;
      };
  const dispose = synchronous
    ? (options) => {
        if (disposed || disposalRequested) return;
        disposalRequested = true;
        disposalOptions = options;
        if (leaseCount > 0) return;
        return performDispose(options);
      }
    : performDispose;
  function retain() {
    if (!synchronous) throw new Error("Only synchronous plugin scopes support execution leases");
    if (disposed || disposalRequested) throw new Error("plugin scope is closing");
    leaseCount += 1;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      leaseCount -= 1;
      if (leaseCount < 0) throw new Error("plugin scope lease underflow");
      if (leaseCount === 0 && disposalRequested) performDispose(disposalOptions);
    };
  }
  return Object.freeze({
    entries: Object.freeze([...entries]),
    getActivation(pluginId) {
      return activations.get(text(pluginId));
    },
    get lifecycleEvents() {
      return Object.freeze([...lifecycleEvents]);
    },
    get disposed() {
      return disposed;
    },
    retain,
    dispose,
  });
}

function rollbackScopeSync({
  entries,
  activations,
  transactions,
  lifecycleEvents,
  lifecycleSink,
  primaryError,
  errors = [],
}) {
  for (const entry of [...entries].reverse()) {
    if (!transactions.has(entry.pluginId)) continue;
    const entryErrors = [];
    try {
      ensureSync(transactions.get(entry.pluginId).rollback(), `plugin ${entry.pluginId} rollback`);
    } catch (error) {
      entryErrors.push(error);
    }
    try {
      ensureSync(
        activations.get(entry.pluginId)?.dispose(),
        `plugin ${entry.pluginId} rollback dispose`,
      );
    } catch (error) {
      entryErrors.push(error);
    }
    captureCleanupOutcome({
      lifecycleEvents,
      lifecycleSink,
      entry,
      successEvent: PLUGIN_LIFECYCLE_EVENT.ROLLED_BACK,
      entryErrors,
      errors,
    });
  }
  throw cleanupError(primaryError, errors, "plugin activation rollback failed");
}

async function rollbackScope({
  entries,
  activations,
  transactions,
  lifecycleEvents,
  lifecycleSink,
  primaryError,
  errors = [],
}) {
  for (const entry of [...entries].reverse()) {
    if (!transactions.has(entry.pluginId)) continue;
    const entryErrors = [];
    try {
      await transactions.get(entry.pluginId).rollback();
    } catch (error) {
      entryErrors.push(error);
    }
    try {
      await activations.get(entry.pluginId)?.dispose();
    } catch (error) {
      entryErrors.push(error);
    }
    captureCleanupOutcome({
      lifecycleEvents,
      lifecycleSink,
      entry,
      successEvent: PLUGIN_LIFECYCLE_EVENT.ROLLED_BACK,
      entryErrors,
      errors,
    });
  }
  throw cleanupError(primaryError, errors, "plugin activation rollback failed");
}

function activateEntry(entry, hostFactory, configFactory, transaction) {
  const config = resolvePluginOptions(entry.manifest, configFactory?.(entry));
  return entry.activate(
    hostFactory(entry, transaction),
    config,
    projectPluginIdentity(entry.manifest),
  );
}

function activateScopeSync({
  entries = [],
  hostFactory,
  configFactory,
  transactionFactory,
  lifecycleSink,
} = {}) {
  const selectedEntries = [...entries];
  const activations = new Map();
  const transactions = new Map();
  const lifecycleEvents = [];
  let currentEntry = null;
  try {
    for (const entry of selectedEntries) {
      currentEntry = entry;
      lifecycleEvents.push(emitLifecycle(lifecycleSink, PLUGIN_LIFECYCLE_EVENT.ACTIVATING, entry));
      const transaction =
        transactionFactory?.(entry) ||
        createContributionTransaction({
          commit: () => undefined,
          rollback: () => undefined,
        });
      transactions.set(entry.pluginId, transaction);
      const result = ensureSync(
        activateEntry(entry, hostFactory, configFactory, transaction),
        `plugin ${entry.pluginId} activate`,
      );
      const activation = validatePluginActivationResult(result, {
        pluginId: entry.pluginId,
        surface: entry.surface,
      });
      activations.set(entry.pluginId, activation);
      lifecycleEvents.push(emitLifecycle(lifecycleSink, PLUGIN_LIFECYCLE_EVENT.ACTIVATED, entry));
      validatePluginContributionReceipt(entry.manifest, entry.surface, transaction.receipt());
      ensureSync(transaction.commit(), `plugin ${entry.pluginId} contribution commit`);
      lifecycleEvents.push(
        emitLifecycle(lifecycleSink, PLUGIN_LIFECYCLE_EVENT.CONTRIBUTION_COMMITTED, entry),
      );
    }
  } catch (error) {
    const cleanupErrors = [];
    if (currentEntry)
      captureLifecycle({
        lifecycleEvents,
        lifecycleSink,
        event: PLUGIN_LIFECYCLE_EVENT.FAILED,
        entry: currentEntry,
        options: { error },
        errors: cleanupErrors,
      });
    rollbackScopeSync({
      entries: selectedEntries,
      activations,
      transactions,
      lifecycleEvents,
      lifecycleSink,
      primaryError: error,
      errors: cleanupErrors,
    });
  }
  return createScopeHandle({
    entries: selectedEntries,
    activations,
    transactions,
    lifecycleEvents,
    lifecycleSink,
    synchronous: true,
  });
}

export function createPluginActivationScopeSync(options = {}) {
  if (!isFunction(options.hostFactory)) throw new TypeError("plugin hostFactory is required");
  return activateScopeSync(options);
}

export async function createPluginActivationScope(options = {}) {
  if (!isFunction(options.hostFactory)) throw new TypeError("plugin hostFactory is required");
  const entries = [...(options.entries || [])];
  const activations = new Map();
  const transactions = new Map();
  const lifecycleEvents = [];
  let currentEntry = null;
  try {
    for (const entry of entries) {
      currentEntry = entry;
      lifecycleEvents.push(
        emitLifecycle(options.lifecycleSink, PLUGIN_LIFECYCLE_EVENT.ACTIVATING, entry),
      );
      const transaction =
        options.transactionFactory?.(entry) ||
        createContributionTransaction({
          commit: () => undefined,
          rollback: () => undefined,
        });
      transactions.set(entry.pluginId, transaction);
      const result = await activateEntry(
        entry,
        options.hostFactory,
        options.configFactory,
        transaction,
      );
      const activation = validatePluginActivationResult(result, {
        pluginId: entry.pluginId,
        surface: entry.surface,
      });
      activations.set(entry.pluginId, activation);
      lifecycleEvents.push(
        emitLifecycle(options.lifecycleSink, PLUGIN_LIFECYCLE_EVENT.ACTIVATED, entry),
      );
      validatePluginContributionReceipt(entry.manifest, entry.surface, transaction.receipt());
      await transaction.commit();
      lifecycleEvents.push(
        emitLifecycle(options.lifecycleSink, PLUGIN_LIFECYCLE_EVENT.CONTRIBUTION_COMMITTED, entry),
      );
    }
  } catch (error) {
    const cleanupErrors = [];
    if (currentEntry)
      captureLifecycle({
        lifecycleEvents,
        lifecycleSink: options.lifecycleSink,
        event: PLUGIN_LIFECYCLE_EVENT.FAILED,
        entry: currentEntry,
        options: { error },
        errors: cleanupErrors,
      });
    await rollbackScope({
      entries,
      activations,
      transactions,
      lifecycleEvents,
      lifecycleSink: options.lifecycleSink,
      primaryError: error,
      errors: cleanupErrors,
    });
  }
  return createScopeHandle({
    entries,
    activations,
    transactions,
    lifecycleEvents,
    lifecycleSink: options.lifecycleSink,
    synchronous: false,
  });
}
