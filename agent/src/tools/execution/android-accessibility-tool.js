/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { resolveWorkspaceAccess } from "@noobot/execution-isolation-protocol";
import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import {
  classifyAccessibilityRisk,
  SECURITY_EVIDENCE_SOURCE,
} from "@noobot/security-assessment-protocol";
import { confirmToolOperation } from "./tool-risk.js";
import {
  getRuntimeFromAgentContext,
  getSessionIdsFromAgentContext,
} from "../../context/agent-context-accessor.js";
import { structuredTool } from "../core/structured-tool.js";
import { tToolTemplate } from "../core/tool-i18n.js";
import { toToolJsonResult } from "../core/tool-json-result.js";
import { TOOL_NAME } from "../constants/index.js";
import { publishToolFileOutputs } from "../core/session-file-publication.js";
import { registerTransferAttachmentResources } from "../core/resource-broker.js";
import { TRANSFER_REASON } from "@noobot/semantic-transfer-protocol";

import { devicePolicy, runDevice, presentAccessibilityInteraction } from "./runtime/device-task.js";
import { readBridgeStatus } from "./runtime/android-bridge.js";
import { runAccessibilityScript } from "./accessibility/runtime.js";
import {
  accessibilityTarget,
  ACCESSIBILITY_POLICY_VERSION,
  ACCESSIBILITY_SCRIPT_LIMITS as limits,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";

const name = TOOL_NAME.EXECUTE_ANDROID_ACCESSIBILITY;
const schema = z.strictObject({
  script_body: z.string().trim().min(1).max(limits.sourceBytes),
  arguments: z.record(z.string(), z.json()).optional(),
});
export function createAndroidAccessibilityTool(
  { agentContext },
  { accessibilitySession: session },
) {
  if (!session) return [];
  const policy = devicePolicy(agentContext, name);
  if (!policy) return [];
  const runtime = getRuntimeFromAgentContext(agentContext);
  return [
    structuredTool(
      runtime,
      async (params, config = {}) => {
        if (!devicePolicy(agentContext, name)) throw new Error("ui_access_denied");
        const { sessionId, turnScopeId } = getSessionIdsFromAgentContext(agentContext);
        if (!sessionId || !turnScopeId) throw new Error("accessibility_execution_scope_required");
        const taskScope = createHash("sha256")
          .update(JSON.stringify([sessionId, turnScopeId]))
          .digest("hex");
        const result = await runAccessibilityScript(params, {
          signal: config.signal,
          assertSession: async () => {
            if (!devicePolicy(agentContext, name)) throw new Error("ui_access_denied");
            if ((await readBridgeStatus()).accessibilitySession !== session)
              throw new Error("accessibility_session_changed");
          },
          execute: async (request, signal, binding, wait) => {
            const { node } = binding;
            const target = accessibilityTarget(request, binding);
            const riskLevel = await confirmToolOperation({
              runtime,
              agentContext,
              toolName: name,
              operation: request.operation,
              target,
              serverEvidence: {
                source: SECURITY_EVIDENCE_SOURCE.ACCESSIBILITY_OPERATION,
                riskLevel: classifyAccessibilityRisk({ operation: request.operation, node }),
              },
              reason: JSON.stringify({
                ...request,
                snapshotId: undefined,
                text: request.text == null ? undefined : `[${request.text.length}]`,
                label: node?.editable ? undefined : node?.label,
                viewId: node?.viewId,
              }),
              confirmation: {
                id: randomUUID(),
                wait,
                signal,
                present: (fields, expiresAt, displaySignal) =>
                  presentAccessibilityInteraction(
                    session,
                    { ...fields, app: target },
                    expiresAt,
                    displaySignal,
                  ),
              },
            });
            signal.throwIfAborted();
            if (!devicePolicy(agentContext, name)) throw new Error("ui_access_denied");
            return runDevice(
              "accessibility",
              { ...request, taskScope, riskLevel, policyVersion: ACCESSIBILITY_POLICY_VERSION },
              session,
              signal,
            );
          },
          publishCaptures: async (artifacts) => {
            const { attachments, artifactPublication, transferEnvelopes } =
              await publishToolFileOutputs({
                runtime,
                identity: config.configurable?.transferIdentity,
                toolId: name,
                artifacts,
                outputKeys: artifacts.map(({ name }) => name),
                generationSource: name,
                reason: TRANSFER_REASON.TOOL_OUTPUT_ARTIFACT,
              });
            return {
              artifactPublication,
              transferEnvelopes,
              outputResources: registerTransferAttachmentResources({ agentContext, attachments }),
            };
          },
        });
        return toToolJsonResult(name, result);
      },
      {
        name,
        metadata: { workspaceAccess: resolveWorkspaceAccess({ toolName: name, policy }) },
        description: tToolTemplate(runtime, "tools.androidAccessibility.description"),
        schema,
      },
      agentContext,
    ),
  ];
}
