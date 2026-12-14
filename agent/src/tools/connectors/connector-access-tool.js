/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { structuredTool } from "../core/structured-tool.js";
import {
  assertConnectorAccessPort,
  CONNECTOR_ARTIFACT_KIND,
  requireConnectorArtifactBatch,
  normalizeSelectedConnectorIds,
} from "@noobot/connector-protocol";
import { z } from "zod";
import { mapAttachmentRecordsToMetas } from "../../artifacts/meta-ops.js";
import {
  getRuntimeFromAgentContext,
  resolveRuntimeUserId,
} from "../../context/agent-context-accessor.js";
import { ATTACHMENT_SOURCE } from "@noobot/attachment-protocol";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import { recoverableToolError } from "../../shared/errors/index.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { tToolDescription, tToolParamDescription } from "../core/tool-schema-i18n.js";
import { TOOL_NAME } from "../constants/index.js";
import { TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";
import { SESSION_ARTIFACT_PUBLICATION_STATUS } from "@noobot/event-protocol/tool-result";
import { publishToolFileOutputs } from "../core/session-file-publication.js";
import { registerTransferAttachmentResources } from "../core/resource-broker.js";
import { text } from "@noobot/shared/value";

function assertSelectedConnector(selectedConnectorIds = [], connectorId = "") {
  const normalizedId = text(connectorId);
  if (!normalizedId || !selectedConnectorIds.includes(normalizedId)) {
    throw recoverableToolError("connector_id is not selected for this session", {
      code: ERROR_CODE.RECOVERABLE_SELECTED_CONNECTOR_MISMATCH,
    });
  }
  return normalizedId;
}

function createArtifactSink({ runtime, agentContext, identity, publication }) {
  return async (files, options) => {
    const { kind, generationSource, artifacts } = requireConnectorArtifactBatch(files, options);
    if (kind === CONNECTOR_ARTIFACT_KIND.EMAIL) {
      const records = await runtime.attachmentService.ingestGeneratedArtifacts({
        userId: resolveRuntimeUserId(runtime),
        sessionId: runtime.systemRuntime.sessionId,
        attachmentSource: ATTACHMENT_SOURCE.EMAIL,
        generationSource,
        artifacts,
      });
      return { attachments: mapAttachmentRecordsToMetas(records), transferEnvelopes: [] };
    }
    const { attachments, artifactPublication, transferEnvelopes } = await publishToolFileOutputs({
      runtime,
      identity,
      toolId: TOOL_NAME.ACCESS_CONNECTOR,
      generationSource,
      artifacts,
      outputKeys: artifacts.map(({ name }) => name),
      reason: TRANSFER_REASON.TOOL_OUTPUT_ARTIFACT,
    });
    if (artifactPublication.status !== SESSION_ARTIFACT_PUBLICATION_STATUS.PUBLISHED) {
      throw new Error(`Session file publication failed: ${artifactPublication.status}`);
    }
    Object.assign(publication, {
      artifactPublication,
      transferEnvelopes,
      outputResources: registerTransferAttachmentResources({ agentContext, attachments }),
    });
    return { attachments, transferEnvelopes };
  };
}

export function createConnectorAccessTool({ agentContext }) {
  const runtime = getRuntimeFromAgentContext(agentContext);
  const effectiveConfig = runtime.configSnapshot.config;
  if (effectiveConfig?.tools?.[TOOL_NAME.ACCESS_CONNECTOR]?.enabled === false) return [];
  const userId = resolveRuntimeUserId(runtime);
  const selectedConnectorIds = normalizeSelectedConnectorIds(
    runtime?.systemRuntime?.config?.selectedConnectorIds,
  );
  const tool = structuredTool(
    runtime,
    async ({ connector_id, operation, input }, toolConfig) => {
      const connectorId = assertSelectedConnector(selectedConnectorIds, connector_id);
      if (!userId) {
        throw recoverableToolError("connector owner userId is unavailable", {
          code: ERROR_CODE.RECOVERABLE_RUNTIME_CONTEXT_MISSING,
        });
      }
      const connectorAccessPort = runtime?.sharedTools?.connectorAccess;
      if (!connectorAccessPort) {
        throw recoverableToolError("connector access port is unavailable", {
          code: ERROR_CODE.RECOVERABLE_CONNECTOR_STORE_MISSING,
        });
      }
      try {
        const publication = {};
        const result = await assertConnectorAccessPort(connectorAccessPort).access({
          userId,
          request: { connectorId, operation, input },
          context: {
            artifactSink: createArtifactSink({
              runtime,
              agentContext,
              identity: toolConfig.configurable?.transferIdentity,
              publication,
            }),
            sessionId: text(runtime?.systemRuntime?.sessionId),
            abortSignal: toolConfig.signal,
          },
        });
        if (!result.ok) return toToolJsonResult(TOOL_NAME.ACCESS_CONNECTOR, result);
        return toToolJsonResult(TOOL_NAME.ACCESS_CONNECTOR, { ...result, ...publication });
      } catch (error) {
        if (!(error instanceof Error)) throw error;
        throw recoverableToolError(error.message, {
          code: ERROR_CODE.RECOVERABLE_CONNECTOR_ACCESS_FAILED,
          cause: error,
        });
      }
    },
    {
      name: TOOL_NAME.ACCESS_CONNECTOR,
      description: tToolDescription(runtime, TOOL_NAME.ACCESS_CONNECTOR),
      schema: z.strictObject({
        connector_id: z
          .string()
          .describe(tToolParamDescription(runtime, TOOL_NAME.ACCESS_CONNECTOR, "connector_id")),
        operation: z
          .string()
          .describe(tToolParamDescription(runtime, TOOL_NAME.ACCESS_CONNECTOR, "operation")),
        input: z
          .record(z.string(), z.unknown())
          .describe(tToolParamDescription(runtime, TOOL_NAME.ACCESS_CONNECTOR, "input")),
      }),
    },
    agentContext,
  );
  return [tool];
}
