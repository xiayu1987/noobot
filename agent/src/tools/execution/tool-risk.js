/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { z } from "zod";
import { AsyncLocalStorage } from "node:async_hooks";
import {
  SECURITY_EVIDENCE_SOURCE,
  SECURITY_RISK_LEVEL,
  createSecurityAssessment,
  assertSecurityAssessment,
  assessSecurityStep,
  raiseSecurityAssessment,
  shouldRequireSecurityConfirmation,
} from "@noobot/security-assessment-protocol";
import { formatAttachmentIdentityRef } from "@noobot/attachment-protocol";
import { ERROR_CODE } from "../../shared/errors/constants.js";
import { recoverableToolError } from "../../shared/errors/index.js";
import { tTool } from "../core/tool-i18n.js";
import { resolveUserInteractionAuthority } from "../core/user-interaction-authority.js";
import { text, isObjectLike } from "@noobot/shared/value";

const toolRiskAssessmentStorage = new AsyncLocalStorage();

export function createToolRiskAssessment(call = {}) {
  return {
    current: createSecurityAssessment({
      toolName: call?.name,
      args: call?.args && typeof call.args === "object" ? call.args : {},
    }),
  };
}

export function getToolRiskLevel(assessment) {
  return assertSecurityAssessment(assessment?.current).effectiveRiskLevel;
}

export function runWithToolRiskAssessment(assessment, operation) {
  return toolRiskAssessmentStorage.run(assessment, operation);
}

function assessToolOperation({ toolName, declaredRiskLevel, serverEvidence }) {
  const activeAssessment = toolRiskAssessmentStorage.getStore();
  const assessment =
    activeAssessment ||
    createToolRiskAssessment({ name: toolName, args: { riskLevel: declaredRiskLevel } });
  if (assessment.current.toolName !== text(toolName)) {
    throw new TypeError("security assessment toolName does not match the active tool call");
  }
  if (
    !serverEvidence ||
    serverEvidence.source === SECURITY_EVIDENCE_SOURCE.MODEL_DECLARATION ||
    serverEvidence.source === SECURITY_EVIDENCE_SOURCE.TOOL_PROFILE
  ) {
    throw new TypeError("tool operation requires one server-owned security evidence item");
  }
  if (serverEvidence.source === SECURITY_EVIDENCE_SOURCE.ACCESSIBILITY_OPERATION) {
    const { step, peak } = assessSecurityStep(assessment.current, serverEvidence);
    assessment.current = peak;
    return { current: step };
  }
  assessment.current = raiseSecurityAssessment(assessment.current, serverEvidence);
  return assessment;
}

export function createRiskLevelSchema(runtime, descriptionKey) {
  return z.enum(Object.values(SECURITY_RISK_LEVEL)).describe(tTool(runtime, descriptionKey));
}

function confirmationContent(
  runtime,
  { toolName, operation, target = "", reason = "", riskLevel = "" },
) {
  const formatTarget = (value) => {
    if (Array.isArray(value)) return value.map(formatTarget).filter(Boolean).join(", ");
    if (!isObjectLike(value)) return text(value);
    if (value.view === "attachment" && value.identity) {
      return formatAttachmentIdentityRef(value.identity);
    }
    if (value.view && value.path) return String(value.path).trim();
    if (value.path) {
      const pathText = formatTarget(value.path);
      return [text(value.action), pathText].filter(Boolean).join(": ");
    }
    return "";
  };
  return tTool(runtime, "tools.risk.criticalConfirmation", {
    toolName,
    operation,
    target: formatTarget(target),
    reason,
    riskLevel,
  });
}

export async function confirmToolOperation({
  agentContext,
  runtime,
  declaredRiskLevel,
  serverEvidence,
  toolName,
  operation,
  target = "",
  reason = "",
  confirmation,
}) {
  const assessment = assessToolOperation({ toolName, declaredRiskLevel, serverEvidence });
  const effectiveRiskLevel = getToolRiskLevel(assessment);
  const { config } = runtime.systemRuntime;
  if (
    !shouldRequireSecurityConfirmation({
      safeConfirm: config.safeConfirm,
      safeConfirmLevel: config.safeConfirmLevel,
      riskLevel: effectiveRiskLevel,
    })
  )
    return effectiveRiskLevel;
  const bridge = runtime?.userInteractionBridge || null;
  if (!bridge?.requestUserInteraction) {
    throw recoverableToolError(tTool(runtime, "tools.risk.criticalConfirmationUnavailable"), {
      code: ERROR_CODE.RECOVERABLE_USER_INTERACTION_BRIDGE_MISSING,
    });
  }
  const ask = () =>
    bridge.requestUserInteraction({
      ...(confirmation && {
        interactionId: confirmation.id,
        presentation: { signal: confirmation.signal, present: confirmation.present },
        interactionData: { operation, target, riskLevel: effectiveRiskLevel },
      }),
      authority: resolveUserInteractionAuthority(agentContext),
      content: confirmationContent(runtime, {
        toolName,
        operation,
        target,
        reason,
        riskLevel: effectiveRiskLevel,
      }),
      fields: [],
      requireEncryption: false,
      toolName,
      lifecycle: "pending",
      resolvedBy: "",
    });
  const result = await (confirmation ? confirmation.wait(ask) : ask());
  if (result?.confirmed !== true) {
    throw recoverableToolError(tTool(runtime, "tools.risk.criticalCancelled"), {
      code: ERROR_CODE.RECOVERABLE_USER_CANCELLED,
      details: { confirmed: false, cancelled: true },
    });
  }
  return effectiveRiskLevel;
}
