/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import contract from "./android-accessibility-contract.json" with { type: "json" };
import { ANDROID_ACCESSIBILITY_SCRIPT_LENGTH } from "@noobot/shared/length-thresholds";
import { ANDROID_ACCESSIBILITY_SCRIPT_TIME } from "@noobot/shared/time-thresholds";

export const ACCESSIBILITY_POLICY_VERSION = contract.policyVersion;
export const ACCESSIBILITY_FOREGROUND_TARGET = contract.foregroundTarget;

export function accessibilityTarget(request, binding) {
  const { required, optional } = contract.operations[request.operation];
  let target;
  if (required.includes("snapshotId")) target = binding.packageName;
  else if (required.includes("packageName")) target = request.packageName;
  else if (
    optional.includes("expectedPackageName") &&
    Object.hasOwn(request, "expectedPackageName")
  )
    target = request.expectedPackageName;
  else return ACCESSIBILITY_FOREGROUND_TARGET;
  if (!validPackageName(target)) throw accessibilityError("UI_INVALID_PARAMETERS");
  return target;
}

export function accessibilityPresentation(fields) {
  if (
    Object.keys(fields).length !== contract.presentationFields.length ||
    !contract.presentationFields.every(
      (key) => typeof fields[key] === "string" && fields[key].trim(),
    ) ||
    (fields.app !== ACCESSIBILITY_FOREGROUND_TARGET && !validPackageName(fields.app))
  ) {
    throw accessibilityError("UI_INVALID_PARAMETERS");
  }
  return {
    ...fields,
    operation: contract.presentationOperation,
    policyVersion: contract.policyVersion,
  };
}

export function accessibilityDecision(request, result) {
  if (result.state !== "completed")
    throw accessibilityError(result.error || "UI_PRESENTATION_FAILED");
  if (
    result.requestId !== request.requestId ||
    result.interactionId !== request.interactionId ||
    typeof result.confirmed !== "boolean"
  )
    throw accessibilityError("UI_INVALID_DECISION");
  return { confirmed: result.confirmed };
}

export const ACCESSIBILITY_SCRIPT_LIMITS = Object.freeze({
  ...ANDROID_ACCESSIBILITY_SCRIPT_LENGTH,
  ...ANDROID_ACCESSIBILITY_SCRIPT_TIME,
  workerMemoryMb: 128,
  deviceCalls: 100,
  screenshots: 5,
});

function method(operation, scope, args = []) {
  const { optional } = contract.operations[operation];
  const options = args.includes("options")
    ? optional.filter((field) => !["reset", "expectedPackageName"].includes(field))
    : [];
  const required = args.filter((key) => key !== "options" || operation === "magnification");
  return Object.freeze({
    operation,
    scope,
    args: Object.freeze(args),
    options: Object.freeze(options),
    required: Object.freeze(required),
  });
}

function launchReceipt(params, result, verified) {
  const { accepted, packageName } = result;
  if (accepted !== true || result.verified !== verified || packageName !== params.packageName)
    throw accessibilityError("INVALID_NATIVE_LAUNCH");
  return { accepted, verified, packageName };
}

export function assertAccessibilityCompleted(params, result) {
  const { operation } = params;
  if (result?.state === "unknown")
    throw Object.assign(accessibilityError("UI_RESULT_UNKNOWN"), { state: "unknown", operation });
  if (result?.state === "completed") {
    if (operation === "launchApp") launchReceipt(params, result, true);
    return;
  }
  if (result?.state !== "failed" || typeof result.error !== "string" || !result.error.length)
    throw accessibilityError("INVALID_NATIVE_FAILURE");
  const failure = Object.assign(accessibilityError(result.error), { operation });
  if (operation === "launchApp" && result.error === "UI_APP_NOT_FOREGROUND")
    failure.receipt = launchReceipt(params, result, false);
  if (result.error === "UI_CAPABILITY_DENIED") {
    const category = result.requiredCategory;
    if (
      typeof category !== "string" ||
      !Object.hasOwn(contract.categories, category) ||
      !contract.categories[category].includes(operation)
    )
      throw accessibilityError("INVALID_NATIVE_FAILURE");
    failure.requiredCategory = category;
  }
  throw failure;
}

export function consumesAccessibilitySnapshot(params, result) {
  const { operation } = params;
  if (operation === "wait") {
    if (typeof result?.changed !== "boolean") throw accessibilityError("INVALID_NATIVE_WAIT");
    return result.changed;
  }
  if (!contract.operations[operation].required.includes("snapshotId"))
    return operation === "launchApp";
  if (!contract.categories.assistive.includes(operation)) return true;
  return contract.operations[operation].optional.some((field) => Object.hasOwn(params, field));
}
export const ACCESSIBILITY_SCRIPT_METHODS = Object.freeze({
  capabilities: method("capabilities", "android"),
  launchApp: method("launchApp", "android", ["packageName", "options"]),
  windows: method("windows", "android"),
  snapshot: method("snapshot", "android", ["options"]),
  "events.read": method("events", "android", ["options"]),
  waitForChange: method("wait", "page", ["options"]),
  screenshot: method("screenshot", "page"),
  click: method("click", "node"),
  longClick: method("longClick", "node"),
  tap: method("tap", "node"),
  swipe: method("swipe", "node", ["direction"]),
  scroll: method("scroll", "node", ["direction"]),
  focus: method("focus", "node"),
  clearFocus: method("clearFocus", "node"),
  accessibilityFocus: method("accessibilityFocus", "node"),
  clearAccessibilityFocus: method("clearAccessibilityFocus", "node"),
  showOnScreen: method("showOnScreen", "node"),
  setText: method("setText", "node", ["text"]),
  selectText: method("selectText", "node", ["selectionStart", "selectionEnd"]),
  moveText: method("moveText", "node", ["direction", "granularity", "options"]),
  setProgress: method("setProgress", "node", ["progress"]),
  performAction: method("nodeAction", "node", ["actionId"]),
  "gesture.dispatch": method("gesture", "page", ["strokes"]),
  "system.perform": method("globalAction", "page", ["actionId"]),
  "system.back": method("back", "page"),
  "system.home": method("home", "page"),
  "magnification.get": method("magnification", "page"),
  "magnification.set": method("magnification", "page", ["options"]),
  "magnification.reset": method("magnification", "page"),
  "softKeyboard.get": method("softKeyboard", "page"),
  "softKeyboard.set": method("softKeyboard", "page", ["mode"]),
});
export const ACCESSIBILITY_SELECTOR_FIELDS = Object.freeze([
  "id",
  "parentId",
  "label",
  "role",
  "viewId",
  "enabled",
  "clickable",
  "editable",
  "scrollable",
  "longClickable",
  "focused",
  "accessibilityFocused",
  "selected",
  "checked",
]);
export const ACCESSIBILITY_EVENT_NAMES = Object.freeze(contract.eventTypes);
const eventTypes = Object.values(ACCESSIBILITY_EVENT_NAMES);
const snapshotPattern = new RegExp(`^${contract.snapshotPattern}$`, "u");
const packageNamePattern = new RegExp(`^${contract.packageNamePattern}$`, "u");

const integers = contract.integerRanges;
const finite = (value) => typeof value === "number" && Number.isFinite(value);
const within = (value, min, max) => finite(value) && value >= min && value <= max;
export const accessibilityError = (code) => Object.assign(new Error(code), { code });

export function accessibilityFailure(error) {
  const typed = typeof error?.code === "string" && error.code.length > 0;
  return {
    code: typed ? error.code : "SCRIPT_RUNTIME_ERROR",
    message: error instanceof Error ? error.message : String(error),
    operation: error?.operation,
    ...(error?.receipt && { receipt: error.receipt }),
    ...(error?.requiredCategory && { requiredCategory: error.requiredCategory }),
  };
}

function validStrokes(value) {
  return (
    Array.isArray(value) &&
    value.length >= 1 &&
    value.length <= contract.limits.strokes &&
    value.every(
      (stroke) =>
        stroke &&
        Object.keys(stroke).length === 3 &&
        Number.isInteger(stroke.startMs) &&
        within(stroke.startMs, 0, contract.limits.gestureMs - 1) &&
        Number.isInteger(stroke.durationMs) &&
        within(stroke.durationMs, 1, contract.limits.gestureMs) &&
        stroke.startMs + stroke.durationMs <= contract.limits.gestureMs &&
        Array.isArray(stroke.points) &&
        within(stroke.points.length, 1, contract.limits.points) &&
        stroke.points.every(
          (point) =>
            point &&
            Object.keys(point).length === 2 &&
            within(point.x, 0, 1) &&
            within(point.y, 0, 1),
        ),
    )
  );
}
function validPackageName(value) {
  return (
    typeof value === "string" &&
    value.length <= contract.limits.packageNameLength &&
    packageNamePattern.test(value)
  );
}

function validField(key, value) {
  if (Object.hasOwn(integers, key))
    return Number.isSafeInteger(value) && within(value, ...integers[key]);
  if (Object.hasOwn(contract.numberRanges, key))
    return within(value, ...contract.numberRanges[key]);
  switch (key) {
    case "snapshotId":
      return typeof value === "string" && snapshotPattern.test(value);
    case "direction":
      return contract.directions.includes(value);
    case "expectedPackageName":
    case "packageName":
      return validPackageName(value);
    case "text":
      return (
        typeof value === "string" &&
        value.length <= contract.limits.textLength &&
        !/[\p{Cc}\p{Cf}]/u.test(value)
      );
    case "granularity":
      return contract.granularities.includes(value);
    case "extendSelection":
      return typeof value === "boolean";
    case "reset":
      return value === true;
    case "progress":
      return finite(value);
    case "eventTypes":
      return (
        Array.isArray(value) &&
        within(value.length, 1, eventTypes.length) &&
        value.every((type) => eventTypes.includes(type))
      );
    case "strokes":
      return validStrokes(value);
    default:
      return false;
  }
}
export function validateAccessibilitySnapshot(
  { snapshotId, nodes, packageName },
  expectedPackageName,
) {
  const [first, last] = integers.nodeId;
  if (
    !validPackageName(packageName) ||
    (expectedPackageName !== undefined && packageName !== expectedPackageName) ||
    !validField("snapshotId", snapshotId) ||
    !Array.isArray(nodes) ||
    nodes.length > last - first + 1
  )
    throw accessibilityError("INVALID_NATIVE_SNAPSHOT");
  for (let rowIndex = 0; rowIndex < nodes.length; rowIndex++) {
    if (nodes[rowIndex]?.id !== first + rowIndex)
      throw accessibilityError("INVALID_NATIVE_SNAPSHOT");
  }
}

export function validateAccessibilityRequest(params) {
  const definition =
    Object.hasOwn(contract.operations, params.operation) && contract.operations[params.operation];
  if (!definition) throw accessibilityError("UI_INVALID_PARAMETERS");
  const keys = Object.keys(params).filter((key) => key !== "operation");
  if (
    !definition.required.every((key) => Object.hasOwn(params, key)) ||
    !keys.every(
      (key) =>
        [...definition.required, ...definition.optional].includes(key) &&
        validField(key, params[key]),
    ) ||
    (params.operation === "selectText" && params.selectionStart > params.selectionEnd) ||
    (params.centerX === undefined) !== (params.centerY === undefined) ||
    (params.reset === true && !keys.every((key) => ["snapshotId", "reset"].includes(key)))
  ) {
    throw accessibilityError("UI_INVALID_PARAMETERS");
  }
  return params;
}
export function accessibilityMethodRequest(methodName, args, launchedPackage) {
  const spec =
    Object.hasOwn(ACCESSIBILITY_SCRIPT_METHODS, methodName) &&
    ACCESSIBILITY_SCRIPT_METHODS[methodName];
  if (!spec || !Array.isArray(args) || args.length > spec.args.length)
    throw accessibilityError("UI_INVALID_METHOD");
  if (args.length < spec.required.length) throw accessibilityError("UI_INVALID_PARAMETERS");
  const params = { operation: spec.operation };
  spec.args.forEach((key, index) => {
    if (index >= args.length) return;
    if (key !== "options") {
      params[key] = args[index];
      return;
    }
    const options = args[index];
    if (
      !options ||
      Array.isArray(options) ||
      typeof options !== "object" ||
      !Object.keys(options).every((field) => spec.options.includes(field))
    )
      throw accessibilityError("UI_INVALID_PARAMETERS");
    Object.assign(params, options);
  });
  if (methodName === "magnification.reset") params.reset = true;
  if (methodName === "magnification.set" && !consumesAccessibilitySnapshot(params))
    throw accessibilityError("UI_INVALID_PARAMETERS");
  if (
    launchedPackage !== undefined &&
    contract.operations[spec.operation].optional.includes("expectedPackageName")
  )
    params.expectedPackageName = launchedPackage;
  return { spec, params };
}
