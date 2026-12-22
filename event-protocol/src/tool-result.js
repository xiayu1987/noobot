/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mergeTransferEnvelopes } from "@noobot/semantic-transfer-protocol";
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";

export const TOOL_RESULT_ERROR = Object.freeze({
  NOT_TEXT: "tool_result_not_text",
  NOT_JSON: "tool_result_not_json",
  NOT_OBJECT: "tool_result_not_object",
  OK_NOT_BOOLEAN: "tool_result_ok_not_boolean",
  FAILURE_ERROR_REQUIRED: "tool_result_failure_error_required",
  FAILURE_CODE_REQUIRED: "tool_result_failure_code_required",
  CODE_NOT_TEXT: "tool_result_code_not_text",
});

const TOOL_RESULT_ERROR_CODES = new Set(Object.values(TOOL_RESULT_ERROR));

function toolResultError(code, cause) {
  const error = new TypeError(code, cause === undefined ? undefined : { cause });
  error.code = code;
  return error;
}

export function isToolResultError(error) {
  return error instanceof TypeError && TOOL_RESULT_ERROR_CODES.has(error.code);
}

function isNonEmptyText(value) {
  return typeof value === "string" && value.trim() !== "";
}

function parseToolPayload(value) {
  if (typeof value !== "string") throw toolResultError(TOOL_RESULT_ERROR.NOT_TEXT);
  try {
    return JSON.parse(value);
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw toolResultError(TOOL_RESULT_ERROR.NOT_JSON, error);
  }
}

export const SESSION_ARTIFACT_PUBLICATION_STATUS = Object.freeze({
  PUBLISHED: "published",
  SNAPSHOT_UNCONFIRMED: "snapshot_unconfirmed",
  REGISTRATION_UNCONFIRMED: "registration_unconfirmed",
});

function assertArtifactPublication(result) {
  const { artifactPublication: publication } = result;
  if (!result.ok || !isPlainObject(publication) || !Object.hasOwn(publication, "status"))
    throw new TypeError("tool_result_artifact_publication_invalid");
  const { PUBLISHED, SNAPSHOT_UNCONFIRMED, REGISTRATION_UNCONFIRMED } =
    SESSION_ARTIFACT_PUBLICATION_STATUS;
  if (publication.status === SNAPSHOT_UNCONFIRMED && Reflect.ownKeys(publication).length === 1)
    return;
  if (
    (publication.status === PUBLISHED || publication.status === REGISTRATION_UNCONFIRMED) &&
    Reflect.ownKeys(publication).length === 2 &&
    Object.hasOwn(publication, "keys") &&
    Array.isArray(publication.keys) &&
    publication.keys.length > 0 &&
    new Set(publication.keys).size === publication.keys.length &&
    publication.keys.every(isCanonicalText)
  )
    return;
  throw new TypeError("tool_result_artifact_publication_invalid");
}

export function assertToolResultObject(value) {
  if (!isPlainObject(value)) throw toolResultError(TOOL_RESULT_ERROR.NOT_OBJECT);
  if (typeof value.ok !== "boolean") throw toolResultError(TOOL_RESULT_ERROR.OK_NOT_BOOLEAN);
  if (value.code !== undefined && !isNonEmptyText(value.code)) {
    throw toolResultError(TOOL_RESULT_ERROR.CODE_NOT_TEXT);
  }
  if (value.ok === false) {
    if (!isNonEmptyText(value.error)) {
      throw toolResultError(TOOL_RESULT_ERROR.FAILURE_ERROR_REQUIRED);
    }
    if (value.code === undefined) throw toolResultError(TOOL_RESULT_ERROR.FAILURE_CODE_REQUIRED);
  }
  if (Object.hasOwn(value, "artifactPublication")) assertArtifactPublication(value);
  if (Object.hasOwn(value, "overflowed")) {
    if (value.overflowed !== true) throw new TypeError("tool_result_overflow_flag_invalid");
    toolResultOverflow(value);
  }
  return value;
}

export function decodeToolResultText(value) {
  return assertToolResultObject(parseToolPayload(value));
}

export function assertToolDeliveryObject(value) {
  if (!isPlainObject(value) || value.kind !== "accepted" || Object.hasOwn(value, "ok"))
    return assertToolResultObject(value);
  if (
    Object.keys(value).length !== 6 ||
    !isCanonicalText(value.toolName) ||
    !isCanonicalText(value.taskId) ||
    !Number.isSafeInteger(value.acceptedAt) ||
    value.acceptedAt <= 0 ||
    !isCanonicalText(value.message) ||
    value.query !== `help --tasks --id ${value.taskId}`
  )
    throw new TypeError("Invalid tool acceptance receipt");
  return value;
}

export function decodeToolDeliveryText(value) {
  return assertToolDeliveryObject(parseToolPayload(value));
}

export function encodeToolResultObject(value) {
  return JSON.stringify(assertToolResultObject(value));
}

export function projectToolResultExitCode(value) {
  const result = assertToolResultObject(value);
  if (result.ok !== true || result.termination !== "exited") return null;
  if (!Number.isInteger(result.exitCode)) {
    throw new TypeError("tool_result_exited_exit_code_required");
  }
  return result.exitCode;
}

export function toolResultOverflow({ message, transferEnvelopes }) {
  if (!isNonEmptyText(message)) throw new TypeError("tool_result_overflow_message_required");
  if (!Array.isArray(transferEnvelopes) || !transferEnvelopes.length) {
    throw new TypeError("tool_result_overflow_transfers_required");
  }
  return {
    overflowed: true,
    message,
    transferEnvelopes: mergeTransferEnvelopes(transferEnvelopes),
  };
}
