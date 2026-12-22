/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export * from "./version.js";
export * from "./background-task.js";
export { decideTurnLifecycleSnapshotApplication } from "./lifecycle/turn-snapshot-application.js";
export * from "./aggregate/session-settings.js";
export * from "./aggregate/turn-view.js";
export * from "./identity.js";
export * from "./persistence-scope.js";
export * from "./detached-session-metadata.js";
export * from "./aggregate/scoped-session-metadata.js";
export * from "./policies.js";
export {
  TURN_LIFECYCLE_PROTOCOL_VERSION,
  TURN_LIFECYCLE_RECEIPT_ACTION,
  TURN_LIFECYCLE_RECEIPT_PROTOCOL_VERSION,
  TURN_LIFECYCLE_TRANSPORT_PROTOCOL_VERSION,
  TURN_LIFECYCLE_WIRE_EVENT,
  TURN_SNAPSHOT_WIRE_EVENT,
  TURN_TERMINAL_RESOLUTION_PROTOCOL_VERSION,
  TURN_TERMINAL_RESOLVED_EVENT,
  createTurnLifecycleEnvelope,
  createTurnLifecycleReceipt,
  createTurnLifecycleSnapshot,
  createTurnTerminalResolution,
  requireTurnTerminalResolutionIdentity,
  requireTurnLifecycleHeader,
  collectTurnReplacementTombstoneErrors,
  isAuthoritativeTurnLifecycleEnvelope,
  validateSessionProvisionIntent,
  validateTurnLifecycleEnvelope,
  validateTurnLifecycleReceipt,
  validateTurnLifecycleSnapshot,
  validateTurnTerminalResolution,
} from "./turn-lifecycle.js";
export * from "./execution-lifecycle.js";
export * from "./errors.js";
export * from "./turn-attachment-bind.js";
export * from "./turn-acceptance.js";
export * from "./message-entity-contract.js";
export * from "./aggregate/session-artifact-events.js";
export * from "./turn-presentation.js";
export * from "./identity/session-identity.js";
export * from "./identity/turn-identity.js";
export * from "./identity/message-identity-schema.js";
export * from "./identity/turn-lookup-key.js";
export * from "./aggregate/turn-partition-identity.js";
export {
  SESSION_COMMAND,
  assertSessionCommand,
  createSessionCommand,
  isSessionAggregateVersion,
  isNewerSessionAggregateVersion,
  createAggregateVersionConflictError,
  createTurnLifecycleRejectedError,
  normalizeExpectedAggregateVersion,
  requireSessionAggregateVersion,
  validateSessionCommand,
} from "./command/session-command.js";
export * from "./command/command-fingerprint.js";
export {
  appendCommandReceipt,
  createMessageDeleteResult,
  isCanonicalCommandReceipt,
  normalizeCommandReceipt,
  normalizeCommandReceipts,
  resolveMessageDeleteResultEffect,
  validateCommandReceiptResult,
} from "./command/command-receipt.js";
export * from "./command/turn-commit-command.js";
export * from "./command/turn-attachment-bind-command.js";
export * from "./command/turn-replace-command.js";
export * from "./command/message-delete-command.js";
export * from "./lifecycle/turn-state.js";
export * from "./lifecycle/turn-event.js";
export * from "./lifecycle/turn-command-id.js";
export * from "./lifecycle/turn-recovery.js";
export * from "./lifecycle/turn-execution-state.js";
export * from "./lifecycle/turn-commit-action.js";
export * from "./lifecycle/turn-action.js";
export * from "./lifecycle/turn-transition-policy.js";
export * from "./lifecycle/turn-terminal.js";
export * from "./lifecycle/turn-capability.js";
export * from "./lifecycle/turn-continuation.js";
export * from "./lifecycle/turn-failure.js";
export {
  assertTurnRecord,
  collectTurnRecordErrors,
  requireAcceptedTurnRecord,
} from "./lifecycle/turn-record.js";
export * from "./lifecycle/turn-request.js";
export * from "./lifecycle/turn-replacement.js";
export * from "./lifecycle/turn-timing.js";
export * from "./lifecycle/execution-abort.js";
export * from "./lifecycle/execution-cancellation-scope.js";
export * from "./aggregate/session-invariants.js";
export * from "./aggregate/turn-commit-metadata.js";
export * from "./aggregate/session-message-record.js";
export * from "./aggregate/session-document-identity-migration.js";
export * from "./aggregate/session-manifest-layout.js";
export * from "./aggregate/session-storage-journal.js";
export * from "./aggregate/session-artifact-journal.js";
export * from "./aggregate/execution-event-index.js";
export * from "./aggregate/execution-log-entity.js";
export * from "./aggregate/sessions-summary.js";
export * from "./aggregate/session-detail.js";
export * from "./aggregate/server-clock.js";
export * from "./aggregate/session-mutation-response.js";
export * from "./aggregate/session-mutation-projection.js";
export * from "./aggregate/message-suffix.js";
