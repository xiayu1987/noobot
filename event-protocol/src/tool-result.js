/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { mergeTransferEnvelopes } from "@noobot/semantic-transfer-protocol";
import { isCanonicalText, isPlainObject } from "@noobot/shared/value";
import {
  assertToolResultObject as assertBaseResult,
  decodeToolResultText as decodeBaseResult,
  isNonEmptyText,
} from "./tool-result-v24.js";
export { TOOL_RESULT_ERROR, isToolResultError } from "./tool-result-v24.js";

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
  assertBaseResult(value);
  if (Object.hasOwn(value, "artifactPublication")) assertArtifactPublication(value);
  if (Object.hasOwn(value, "overflowed")) {
    if (value.overflowed !== true) throw new TypeError("tool_result_overflow_flag_invalid");
    toolResultOverflow(value);
  }
  return value;
}

export function decodeToolResultText(value) {
  return assertToolResultObject(decodeBaseResult(value));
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
