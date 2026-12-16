/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  CONNECTOR_ACCESS_CANCELLATION,
  CONNECTOR_ARTIFACT_KIND,
  CONNECTOR_FAILURE_CODE,
} from "@noobot/connector-protocol";
import { DEFAULT_BUTTON, validClick } from "@noobot/desktop-core/input-contract";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { captureSchema } from "./operations.js";
import { missingTransferSettings, transferFile } from "./transfer.js";
import { commandOutput, connectorFailure } from "../channel-result.js";
import { isFunction, isPlainObject } from "@noobot/shared/value";

const isTransfer = (operation) => operation === "upload" || operation === "download";

async function sendKeyOrText(handle, operation, input, label) {
  const beforeRevision = handle.revision;
  const field = operation === "key" ? "keys" : "text";
  if (Object.keys(input).length !== 1 || typeof input[field] !== "string") {
    return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, `Invalid ${label} input`);
  }
  try {
    await handle[operation](input[field]);
  } catch (error) {
    if (error instanceof RangeError || error instanceof TypeError) {
      return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, `Invalid ${label} input`);
    }
    throw error;
  }
  return commandOutput({ sent: true, beforeRevision, revision: handle.revision });
}

async function clickDesktop(handle, input, label) {
  const { x, y, button = DEFAULT_BUTTON } = input;
  if (
    Object.keys(input).some((key) => !["x", "y", "button"].includes(key)) ||
    !validClick(x, y, button, handle)
  ) {
    return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, `Invalid ${label} input`);
  }
  const beforeRevision = handle.revision;
  await handle.click({ x, y, button });
  return commandOutput({ sent: true, beforeRevision, x, y, button, revision: handle.revision });
}

function validRegion(region, handle) {
  const { required, properties } = captureSchema.properties.region;
  return (
    isPlainObject(region) &&
    Object.keys(region).length === required.length &&
    required.every(
      (k) =>
        Object.hasOwn(region, k) &&
        Number.isSafeInteger(region[k]) &&
        region[k] >= properties[k].minimum,
    ) &&
    region.x + region.width <= handle.width &&
    region.y + region.height <= handle.height
  );
}

function validCapture(input, handle, timeoutMs) {
  const { afterRevision, region } = input;
  if (
    Object.keys(input).some((k) => !Object.hasOwn(captureSchema.properties, k)) ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < captureSchema.properties.timeoutMs.minimum ||
    timeoutMs > captureSchema.properties.timeoutMs.maximum ||
    (afterRevision !== undefined &&
      (!Number.isSafeInteger(afterRevision) ||
        afterRevision < 0 ||
        afterRevision > handle.revision)) ||
    (region !== undefined && !validRegion(region, handle))
  )
    return false;
  return true;
}

async function captureDesktop(handle, context, input, protocol) {
  const { afterRevision, timeoutMs = TIME_THRESHOLDS.desktop.captureTimeoutMs, region } = input;
  if (!validCapture(input, handle, timeoutMs))
    return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid capture options");
  const signal = AbortSignal.any(
    [AbortSignal.timeout(timeoutMs), context.abortSignal, handle.signal].filter(Boolean),
  );
  if (!isFunction(context.artifactSink)) {
    return connectorFailure(
      CONNECTOR_FAILURE_CODE.CONFIG_INVALID,
      "Session attachment sink required",
    );
  }
  let image;
  try {
    signal.throwIfAborted();
    image = await handle.capture({ afterRevision, region, signal });
    signal.throwIfAborted();
  } catch (error) {
    if (context.abortSignal?.aborted)
      return connectorFailure(CONNECTOR_FAILURE_CODE.ABORTED, "Desktop capture cancelled");
    if (error.name === "TimeoutError")
      return connectorFailure(CONNECTOR_FAILURE_CODE.EXECUTION_FAILED, "Desktop capture timed out");
    if (error instanceof RangeError)
      return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Invalid capture options");
    throw error;
  }
  const { png, revision, width, height } = image;
  const { attachments } = await context.artifactSink(
    [
      {
        name: `${protocol}-${revision}.png`,
        mimeType: "image/png",
        contentBase64: png.toString("base64"),
      },
    ],
    {
      kind: CONNECTOR_ARTIFACT_KIND.SESSION_FILE,
      generationSource: `${protocol}_connector_capture`,
    },
  );
  if (!attachments?.length) {
    return connectorFailure(CONNECTOR_FAILURE_CODE.EXECUTION_FAILED, "Screenshot not saved");
  }
  return commandOutput({
    width,
    height,
    revision,
    ...(region ? { x: region.x, y: region.y } : {}),
    attachments,
  });
}

const required = Object.freeze({
  status: null,
  capture: "capture",
  key: "keyboard",
  type: "text",
  click: "pointer",
  move: "move",
  drag: "drag",
  scroll: "scroll",
  upload: "fileTransfer",
  download: "fileTransfer",
});
function disabledOperation(operation, parameters, handle) {
  if (isTransfer(operation) && parameters && !parameters.viewOnly && !handle.viewOnly) {
    const missing = missingTransferSettings(parameters);
    if (missing.length)
      return connectorFailure(
        CONNECTOR_FAILURE_CODE.CONFIG_INVALID,
        `Missing SFTP settings: ${missing.join(", ")}`,
      );
    return connectorFailure(CONNECTOR_FAILURE_CODE.CONFIG_INVALID, "SFTP trust not verified");
  }
  return connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, "Desktop operation disabled");
}

export function desktopAccess(protocol, publicFailureMessage, policy) {
  const label = protocol.toUpperCase();
  function health({ handle }) {
    if (["ready", "resizing"].includes(handle.state) && !handle.signal?.aborted)
      return { ok: true };
    return connectorFailure(
      CONNECTOR_FAILURE_CODE.CONNECT_FAILED,
      publicFailureMessage?.(handle.signal?.reason) ?? `${label} desktop disconnected`,
    );
  }
  function allowsOperation(parameters, operation, handle, trustVerified) {
    if (!Object.hasOwn(required, operation)) return false;
    if (operation === "status") return true;
    if (operation !== "capture") {
      if (parameters?.viewOnly || handle?.viewOnly || (policy && !policy(parameters))) return false;
      if (isTransfer(operation))
        return trustVerified === true && !missingTransferSettings(parameters).length;
      if (handle?.state === "resizing") return false;
    }
    if (!handle) return true;
    const caps = handle.capabilities;
    if (caps?.[required[operation]] !== true || !isFunction(handle[operation])) return false;
    if (operation === "type") return caps.keyboard === true;
    if (["move", "scroll", "drag"].includes(operation)) return caps.pointer === true;
    return true;
  }

  return {
    allowsOperation,
    accessCancellation: (operation) =>
      isTransfer(operation) || operation === "capture"
        ? CONNECTOR_ACCESS_CANCELLATION.REQUEST_CANCELLABLE
        : CONNECTOR_ACCESS_CANCELLATION.NOT_CANCELLABLE,
    health,
    async access({
      handle,
      trustVerified,
      connector,
      request = { operation: "status", input: {} },
      context = {},
    }) {
      const result = health({ handle });
      if (!result.ok) return result;
      const { operation, input } = request;
      const parameters = connector?.parameters;
      const caps = handle.capabilities;
      const enabled = (name) => allowsOperation(parameters, name, handle, trustVerified);
      if (!enabled(operation)) return disabledOperation(operation, parameters, handle);
      if (isTransfer(operation)) {
        return transferFile({
          parameters: connector.parameters,
          request,
          context,
          handle,
          protocol,
        });
      }
      const invalid = () =>
        connectorFailure(CONNECTOR_FAILURE_CODE.INPUT_INVALID, `Invalid ${label} input`);
      if (operation === "capture") return captureDesktop(handle, context, input, protocol);
      if (["move", "scroll", "drag"].includes(operation))
        return sendGesture(handle, operation, input, invalid);
      if (operation === "key" || operation === "type")
        return sendKeyOrText(handle, operation, input, label);
      if (operation === "click") return clickDesktop(handle, input, label);
      if (Object.keys(input).length) return invalid();
      if (operation === "status") {
        const dimensions = {
          width: handle.width,
          height: handle.height,
          revision: handle.revision,
        };
        if (!caps)
          return connectorFailure(
            CONNECTOR_FAILURE_CODE.CONFIG_INVALID,
            "Missing desktop capabilities",
          );
        return commandOutput({
          state: handle.state,
          ...dimensions,
          capabilities: {
            ...Object.fromEntries(
              Object.entries(required)
                .filter(([, key]) => key)
                .map(([name, key]) => [key, enabled(name)]),
            ),
            unicodeText: enabled("type") && caps.unicodeText === true,
            clipboard: false,
            resize: false,
          },
        });
      }
      return invalid();
    },
    async dispose({ handle }) {
      await handle.disconnect();
    },
  };
}

async function sendGesture(handle, operation, input, invalid) {
  const beforeRevision = handle.revision;
  try {
    await handle[operation](input);
  } catch (error) {
    if (error instanceof RangeError) return invalid();
    throw error;
  }
  return commandOutput({ sent: true, beforeRevision, revision: handle.revision });
}
