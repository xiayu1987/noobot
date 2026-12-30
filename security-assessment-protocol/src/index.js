/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import accessibilityEvidence from "./accessibility-evidence.json" with { type: "json" };
import levels from "./risk-levels.json" with { type: "json" };
import { isRestrictedHostExecutionView } from "@noobot/execution-isolation-protocol/execution-views";
import { text, isPlainObject } from "@noobot/shared/value";

export const SECURITY_ASSESSMENT_PROTOCOL_NAME = "noobot.security-assessment";
export const SECURITY_ASSESSMENT_PROTOCOL_VERSION = 1;

export const SECURITY_RISK_LEVEL = Object.freeze(levels);

export const SECURITY_RISK_LEVELS = Object.freeze([
  SECURITY_RISK_LEVEL.LOW,
  SECURITY_RISK_LEVEL.MEDIUM,
  SECURITY_RISK_LEVEL.HIGH,
  SECURITY_RISK_LEVEL.CRITICAL,
]);

export const SECURITY_EVIDENCE_SOURCE = Object.freeze({
  MODEL_DECLARATION: "model_declaration",
  TOOL_PROFILE: "tool_profile",
  EXECUTION_VIEW: "execution_view",
  ACCESSIBILITY_OPERATION: "accessibility_operation",
  NORMALIZED_RESOURCE: "normalized_resource",
});

export const RESOURCE_OPERATION = Object.freeze({
  READ: "read",
  SEARCH: "search",
  WRITE: "write",
  PATCH: "patch",
  DELETE: "delete",
});

export const RESOURCE_SCOPE = Object.freeze({
  WORKSPACE: "workspace",
  MOUNT: "mount",
  ATTACHMENT: "attachment",
  TRUSTED_HOST: "trusted_host",
  HOST: "host",
});

const RISK_ORDER = Object.freeze(
  Object.fromEntries(SECURITY_RISK_LEVELS.map((riskLevel, index) => [riskLevel, index])),
);
const CONFIRMATION_MINIMUM_RISK = Object.freeze({
  low: 3,
  medium: 2,
  high: 1,
  critical: 0,
});

const TOOL_BASELINE_PROFILES = Object.freeze({
  write_file: SECURITY_RISK_LEVEL.MEDIUM,
  patch_file: SECURITY_RISK_LEVEL.MEDIUM,
  execute_script: SECURITY_RISK_LEVEL.MEDIUM,
  execute_adb_shell: SECURITY_RISK_LEVEL.CRITICAL,
  execute_android_accessibility: SECURITY_RISK_LEVEL.LOW,
  execute_native_script: SECURITY_RISK_LEVEL.MEDIUM,
});

const TRUSTED_RESOURCE_RISK_PROFILE = Object.freeze({
  [RESOURCE_OPERATION.READ]: SECURITY_RISK_LEVEL.LOW,
  [RESOURCE_OPERATION.SEARCH]: SECURITY_RISK_LEVEL.LOW,
  [RESOURCE_OPERATION.WRITE]: SECURITY_RISK_LEVEL.MEDIUM,
  [RESOURCE_OPERATION.PATCH]: SECURITY_RISK_LEVEL.MEDIUM,
  [RESOURCE_OPERATION.DELETE]: SECURITY_RISK_LEVEL.HIGH,
});

const RESOURCE_RISK_PROFILES = Object.freeze({
  [RESOURCE_SCOPE.WORKSPACE]: TRUSTED_RESOURCE_RISK_PROFILE,

  [RESOURCE_SCOPE.MOUNT]: TRUSTED_RESOURCE_RISK_PROFILE,
  [RESOURCE_SCOPE.ATTACHMENT]: TRUSTED_RESOURCE_RISK_PROFILE,
  [RESOURCE_SCOPE.TRUSTED_HOST]: TRUSTED_RESOURCE_RISK_PROFILE,
  [RESOURCE_SCOPE.HOST]: Object.freeze({
    [RESOURCE_OPERATION.READ]: SECURITY_RISK_LEVEL.HIGH,
    [RESOURCE_OPERATION.SEARCH]: SECURITY_RISK_LEVEL.HIGH,
    [RESOURCE_OPERATION.WRITE]: SECURITY_RISK_LEVEL.CRITICAL,
    [RESOURCE_OPERATION.PATCH]: SECURITY_RISK_LEVEL.CRITICAL,
    [RESOURCE_OPERATION.DELETE]: SECURITY_RISK_LEVEL.CRITICAL,
  }),
});

export function normalizeSecurityRiskLevel(value, fallback = "") {
  const normalized = text(value).toLowerCase();
  return Object.hasOwn(RISK_ORDER, normalized) ? normalized : fallback;
}

function securityRiskRank(value) {
  const normalized = normalizeSecurityRiskLevel(value);
  return normalized ? RISK_ORDER[normalized] : -1;
}

export function maxSecurityRiskLevel(...values) {
  return values.reduce((highest, value) => {
    const normalized = normalizeSecurityRiskLevel(value);
    if (!normalized) return highest;
    return !highest || securityRiskRank(normalized) > securityRiskRank(highest)
      ? normalized
      : highest;
  }, SECURITY_RISK_LEVEL.LOW);
}

export function classifyToolCallBaselineRisk({ toolName = "", args = {} } = {}) {
  const name = text(toolName);
  if (name === "patch_file" && args?.dryRun === true) return SECURITY_RISK_LEVEL.LOW;
  return TOOL_BASELINE_PROFILES[name] || SECURITY_RISK_LEVEL.LOW;
}

export function classifyToolExecutionRisk({ toolName = "", executionView = "" } = {}) {
  const name = text(toolName);
  const view = text(executionView);
  if (name === "execute_script") {
    return isRestrictedHostExecutionView(view)
      ? SECURITY_RISK_LEVEL.CRITICAL
      : SECURITY_RISK_LEVEL.MEDIUM;
  }
  return classifyToolCallBaselineRisk({ toolName: name });
}

const accessibilityReads = new Set(["capabilities", "events", "windows", "snapshot", "wait"]);
const accessibilityNavigation = new Set(["launchApp", "home", "back"]);
const searchLabels = new Set(accessibilityEvidence.searchLabels);

export function classifyAccessibilityRisk({ operation, node }) {
  const { LOW, MEDIUM, HIGH, CRITICAL } = SECURITY_RISK_LEVEL;
  if (node?.redacted || node?.restricted || node?.labelTruncated) return CRITICAL;
  if (accessibilityReads.has(operation)) return LOW;
  if (accessibilityNavigation.has(operation)) return MEDIUM;
  if (operation === "screenshot") return HIGH;
  if (!node) return CRITICAL;
  if (operation === "scroll") return LOW;
  if (operation === "selectText") return MEDIUM;
  if (operation !== "click" && operation !== "setText") return CRITICAL;
  const label = text(node.label).toLowerCase();
  const evidence = `${label} ${text(node.viewId).toLowerCase()}`;
  if (accessibilityEvidence.criticalTerms.some((term) => evidence.includes(term))) return CRITICAL;
  if (accessibilityEvidence.highTerms.some((term) => evidence.includes(term))) return HIGH;
  if (searchLabels.has(label) || (operation === "setText" && node.editable === true)) return MEDIUM;
  return CRITICAL;
}

export function classifyResourceRisk({ operation, scope } = {}) {
  const declaredOperation = text(operation);
  const declaredScope = text(scope);
  const profile = RESOURCE_RISK_PROFILES[declaredScope];
  if (!profile) throw new TypeError(`unsupported resource scope: ${declaredScope || "<empty>"}`);
  const riskLevel = profile[declaredOperation];
  if (!riskLevel) {
    throw new TypeError(`unsupported resource operation: ${declaredOperation || "<empty>"}`);
  }
  return riskLevel;
}

export function classifyResourceSetRisk({ operation, scopes } = {}) {
  if (!Array.isArray(scopes) || scopes.length === 0) {
    throw new TypeError("resource scope set must contain at least one scope");
  }
  return maxSecurityRiskLevel(...scopes.map((scope) => classifyResourceRisk({ operation, scope })));
}

function normalizeEvidence(evidence = {}) {
  const source = text(evidence?.source);
  const riskLevel = normalizeSecurityRiskLevel(evidence?.riskLevel);
  if (!Object.values(SECURITY_EVIDENCE_SOURCE).includes(source)) {
    throw new TypeError(`unsupported security evidence source: ${source || "<empty>"}`);
  }
  if (!riskLevel) throw new TypeError("security evidence riskLevel is required");
  return Object.freeze({ source, riskLevel });
}

function buildAssessment({ toolName = "", evidence = [] } = {}) {
  const normalizedEvidence = Object.freeze(evidence.map(normalizeEvidence));
  if (new Set(normalizedEvidence.map((item) => item.source)).size !== normalizedEvidence.length) {
    throw new TypeError("security assessment evidence sources must be unique");
  }
  return Object.freeze({
    protocol: SECURITY_ASSESSMENT_PROTOCOL_NAME,
    version: SECURITY_ASSESSMENT_PROTOCOL_VERSION,
    toolName: text(toolName),
    evidence: normalizedEvidence,
    effectiveRiskLevel: maxSecurityRiskLevel(...normalizedEvidence.map((item) => item.riskLevel)),
  });
}

export function validateSecurityAssessment(value) {
  const errors = [];
  if (!isPlainObject(value)) {
    return Object.freeze({ valid: false, errors: Object.freeze(["invalid_assessment"]) });
  }
  if (value.protocol !== SECURITY_ASSESSMENT_PROTOCOL_NAME) errors.push("protocol_mismatch");
  if (value.version !== SECURITY_ASSESSMENT_PROTOCOL_VERSION) errors.push("version_mismatch");
  if (!text(value.toolName)) errors.push("missing_tool_name");
  if (!Array.isArray(value.evidence) || value.evidence.length === 0) {
    errors.push("missing_evidence");
  } else {
    for (const evidence of value.evidence) {
      if (!Object.values(SECURITY_EVIDENCE_SOURCE).includes(text(evidence?.source))) {
        errors.push("invalid_evidence_source");
      }
      if (!normalizeSecurityRiskLevel(evidence?.riskLevel)) {
        errors.push("invalid_evidence_risk");
      }
    }
    if (new Set(value.evidence.map((item) => text(item?.source))).size !== value.evidence.length) {
      errors.push("duplicate_evidence_source");
    }
  }
  const expectedRisk = Array.isArray(value.evidence)
    ? maxSecurityRiskLevel(...value.evidence.map((item) => item?.riskLevel))
    : "";
  if (!normalizeSecurityRiskLevel(value.effectiveRiskLevel)) {
    errors.push("invalid_effective_risk");
  } else if (expectedRisk && value.effectiveRiskLevel !== expectedRisk) {
    errors.push("effective_risk_mismatch");
  }
  return Object.freeze({ valid: errors.length === 0, errors: Object.freeze(errors) });
}

export function assertSecurityAssessment(value) {
  const validation = validateSecurityAssessment(value);
  if (!validation.valid) {
    throw new TypeError(`invalid security assessment: ${validation.errors.join(",")}`);
  }
  return value;
}

export function createSecurityAssessment({ toolName = "", args = {} } = {}) {
  return buildAssessment({
    toolName,
    evidence: [
      {
        source: SECURITY_EVIDENCE_SOURCE.MODEL_DECLARATION,
        riskLevel: normalizeSecurityRiskLevel(args?.riskLevel, SECURITY_RISK_LEVEL.LOW),
      },
      {
        source: SECURITY_EVIDENCE_SOURCE.TOOL_PROFILE,
        riskLevel: classifyToolCallBaselineRisk({ toolName, args }),
      },
    ],
  });
}

export function assessSecurityStep(assessment, evidence) {
  assertSecurityAssessment(assessment);
  const previous = assessment.evidence.find((item) => item.source === evidence.source);
  const step = buildAssessment({
    toolName: assessment.toolName,
    evidence: [...assessment.evidence.filter((item) => item !== previous), evidence],
  });
  const peak =
    previous && maxSecurityRiskLevel(previous.riskLevel, evidence.riskLevel) === previous.riskLevel
      ? assessment
      : step;
  return { step, peak };
}

export function raiseSecurityAssessment(assessment, evidence) {
  assertSecurityAssessment(assessment);
  return buildAssessment({
    toolName: assessment.toolName,
    evidence: [...assessment.evidence, evidence],
  });
}

export function shouldRequireSecurityConfirmation({ safeConfirm, safeConfirmLevel, riskLevel }) {
  if (typeof safeConfirm !== "boolean") throw new TypeError("safeConfirm must be boolean");
  if (!Object.hasOwn(CONFIRMATION_MINIMUM_RISK, safeConfirmLevel)) {
    throw new TypeError(`unsupported safeConfirmLevel: ${safeConfirmLevel}`);
  }
  if (!Object.hasOwn(RISK_ORDER, riskLevel)) {
    throw new TypeError(`unsupported riskLevel: ${riskLevel}`);
  }
  if (!safeConfirm) return false;
  return RISK_ORDER[riskLevel] >= CONFIRMATION_MINIMUM_RISK[safeConfirmLevel];
}
