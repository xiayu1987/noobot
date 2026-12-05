/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";
import { resolveMimeTypeFromFileName } from "@noobot/attachment-protocol/mime";
import {
  createSessionFileArtifactCommitRequest,
  sessionFileArtifactKey,
} from "@noobot/event-protocol/session-file-artifact-event";
import { filePath } from "@noobot/path-resolver";
import { createLocator } from "@noobot/shared/locator";
import { isFunction } from "@noobot/shared/value";
import { TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import { AGENT_RUN_EVENT } from "../../events/run-event.js";
import { emitEvent } from "../../events/emitter.js";
import { persistTransferArtifacts } from "../../transfer-adapter/index.js";
import { logWarn } from "../../observability/console/logger.js";
import { SESSION_ARTIFACT_PUBLICATION_STATUS as STATUS } from "@noobot/event-protocol/tool-result";

export function assertSessionFilePublisher(runtime, identity) {
  const { systemRuntime, sessionManager } = runtime;
  if (
    identity?.producer?.type !== "tool" ||
    !identity.transferId ||
    !identity.runId ||
    identity.sessionId !== systemRuntime.sessionId ||
    identity.turnScopeId !== systemRuntime.turnScopeId ||
    !isFunction(sessionManager?.commitAuthorityEvent)
  ) {
    throw new TypeError(
      "Session file delivery requires the producing tool call and its session authority",
    );
  }
}

async function commitFileOutputs({ runtime, toolId, attachments, receipts }) {
  const { sessionId, turnScopeId, userId, persistenceScope } = runtime.systemRuntime;
  for (const { identity: attachment } of attachments) {
    const result = await runtime.sessionManager.commitAuthorityEvent({
      ...createSessionFileArtifactCommitRequest({ attachment, sessionId, turnScopeId, toolId }),
      userId,
      sessionId,
      persistenceScope,
    });
    if (result.committed !== true) throw new Error("Session file publication was not committed");
    if (result.deduplicated !== true) receipts.push(result.envelope);
  }
}

async function notifyCommittedOutputs(runtime, toolId, receipts) {
  for (const envelope of receipts) {
    try {
      await emitEvent(runtime.eventListener, AGENT_RUN_EVENT.AUTHORITY_EVENT_COMMITTED, {
        envelope,
        persistenceScope: runtime.systemRuntime.persistenceScope,
      });
    } catch (error) {
      logWarn("Session artifact notification failed", {
        toolId,
        eventId: envelope.identity.eventId,
        error,
      });
    }
  }
}

export async function publishToolFileOutputs({
  runtime,
  identity,
  toolId,
  outputKeys,
  reason,
  ...transfer
}) {
  assertSessionFilePublisher(runtime, identity);
  const delivery = {
    executionKey: JSON.stringify([identity.runId, identity.transferId]),
    outputKeys,
    toolId,
  };
  let persisted;
  try {
    persisted = await persistTransferArtifacts({
      ...transfer,
      runtime,
      identity,
      attachmentSource: ATTACHMENT_SOURCE.SESSION_ARTIFACT,
      delivery,
      intent: { source: "tool", reason, scenario: "tool", strategy: "tool_output" },
    });
  } catch (error) {
    logWarn("Session artifact snapshot was not confirmed", { toolId, error });
    return {
      artifactPublication: { status: STATUS.SNAPSHOT_UNCONFIRMED },
      attachments: [],
      transferEnvelopes: [],
    };
  }
  const keys = persisted.attachments.map(({ identity }) => sessionFileArtifactKey(identity));
  const receipts = [];
  let publication = { ...persisted, artifactPublication: { status: STATUS.PUBLISHED, keys } };
  try {
    await commitFileOutputs({ runtime, toolId, attachments: persisted.attachments, receipts });
  } catch (error) {
    logWarn("Session artifact registration was not confirmed", { toolId, error });
    publication = {
      artifactPublication: { status: STATUS.REGISTRATION_UNCONFIRMED, keys },
      attachments: [],
      transferEnvelopes: [],
    };
  }
  await notifyCommittedOutputs(runtime, toolId, receipts);
  return publication;
}

export async function publishMutationOutputs({ runtime, identity, toolId, outputs }) {
  if (!outputs.length) return {};
  const { artifactPublication, transferEnvelopes } = await publishToolFileOutputs({
    runtime,
    identity,
    toolId,
    outputKeys: outputs.map(({ pathRef }) => JSON.stringify(createLocator(pathRef))),
    artifacts: outputs.map(({ pathRef, bytes }) => {
      const origin = createLocator(pathRef);
      const name = filePath.basename(origin.path);
      return {
        name,
        mimeType: resolveMimeTypeFromFileName(name),
        contentBase64: bytes.toString("base64"),
        origin,
      };
    }),
    generationSource: toolId,
    reason: TRANSFER_REASON.TOOL_OUTPUT_ARTIFACT,
  });
  return {
    artifactPublication,
    ...(transferEnvelopes.length ? { transferEnvelopes } : {}),
  };
}
