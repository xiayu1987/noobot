/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export const API_REQUEST_ERROR_NAME = "ApiRequestError";

export const API_REQUEST_ERROR_CODE = Object.freeze({
  NETWORK: "network",
  HTTP: "http",
  NOT_FOUND: "not_found",
});

const KNOWN_CODES = new Set(Object.values(API_REQUEST_ERROR_CODE));
const JSON_CONTENT_TYPE = "application/json";
const HTTP_NOT_FOUND = 404;
const HTTP_TOO_MANY_REQUESTS = 429;
const SECOND_MS = 1000;

function isPositiveInteger(value) {
  return Number.isInteger(value) && value > 0;
}

function isNonNegativeInteger(value) {
  return Number.isInteger(value) && value >= 0;
}

function readRetryAfterMs(value) {
  const seconds = Number(value);
  if (!isPositiveInteger(seconds)) {
    throw new TypeError("api 429 response violates contract: retry-after seconds required");
  }
  return seconds * SECOND_MS;
}

export async function requestWithHttpAdmission(
  send,
  { maxRetries, maxDelayMs, minDelayMs, isStale, statusOf, retryAfterOf },
) {
  let response = await send();
  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    if (statusOf(response) !== HTTP_TOO_MANY_REQUESTS) break;
    const delayMs = Math.max(minDelayMs, readRetryAfterMs(retryAfterOf(response)));
    if (delayMs > maxDelayMs) break;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
    if (isStale?.()) return null;
    response = await send();
  }
  return response;
}

export function fetchWithHttpAdmission(send, policy) {
  return requestWithHttpAdmission(send, {
    ...policy,
    statusOf: (response) => response.status,
    retryAfterOf: (response) => response.headers.get("retry-after"),
  });
}

export class ApiRequestError extends Error {
  constructor(
    message,
    { code, status, serverErrorCode = "", retryAfterMs, currentVersion, cause },
  ) {
    if (!KNOWN_CODES.has(code)) throw new TypeError(`unknown api request error code: ${code}`);
    if (status !== null && !Number.isInteger(status)) {
      throw new TypeError("api request error status must be an integer or null");
    }
    if (code === API_REQUEST_ERROR_CODE.HTTP && status === HTTP_NOT_FOUND) {
      throw new TypeError("api request error for http 404 must use the not_found code");
    }
    if (typeof serverErrorCode !== "string") {
      throw new TypeError("api request error serverErrorCode must be a string");
    }
    if (
      status === HTTP_TOO_MANY_REQUESTS
        ? !isPositiveInteger(retryAfterMs)
        : retryAfterMs !== undefined
    ) {
      throw new TypeError("api request error retryAfterMs is required only for http 429");
    }
    if (currentVersion !== undefined && !isNonNegativeInteger(currentVersion)) {
      throw new TypeError("api request error currentVersion must be a non-negative integer");
    }
    super(message, { cause });
    this.name = API_REQUEST_ERROR_NAME;
    this.code = code;
    this.status = status;
    this.serverErrorCode = serverErrorCode;
    if (status === HTTP_TOO_MANY_REQUESTS) this.retryAfterMs = retryAfterMs;
    if (currentVersion !== undefined) this.currentVersion = currentVersion;
  }
}

export function isApiRequestError(error) {
  return (
    error instanceof Error && error.name === API_REQUEST_ERROR_NAME && KNOWN_CODES.has(error.code)
  );
}

export function isApiRequestNotFound(error) {
  return isApiRequestError(error) && error.code === API_REQUEST_ERROR_CODE.NOT_FOUND;
}

function isJsonResponse(response) {
  return response.headers.get("content-type")?.includes(JSON_CONTENT_TYPE) === true;
}

async function readFailureEnvelope(response) {
  if (!isJsonResponse(response)) return { error: `http ${response.status}`, errorCode: "" };
  const payload = await response.json();
  const hasErrorCode = Object.hasOwn(payload ?? {}, "errorCode");
  const hasCurrentVersion = Object.hasOwn(payload ?? {}, "currentVersion");
  if (
    payload?.ok !== false ||
    typeof payload.error !== "string" ||
    !payload.error ||
    (hasErrorCode && (typeof payload.errorCode !== "string" || !payload.errorCode)) ||
    (hasCurrentVersion && !isNonNegativeInteger(payload.currentVersion))
  ) {
    throw new TypeError(`api failure envelope violates contract: http ${response.status}`);
  }
  return {
    error: payload.error,
    errorCode: hasErrorCode ? payload.errorCode : "",
    currentVersion: hasCurrentVersion ? payload.currentVersion : undefined,
  };
}

export async function readApiResponseEnvelope(response) {
  if (!response.ok) {
    const retryAfterMs =
      response.status === HTTP_TOO_MANY_REQUESTS
        ? readRetryAfterMs(response.headers.get("retry-after"))
        : undefined;
    const { error, errorCode, currentVersion } = await readFailureEnvelope(response);
    throw new ApiRequestError(error, {
      code:
        response.status === HTTP_NOT_FOUND
          ? API_REQUEST_ERROR_CODE.NOT_FOUND
          : API_REQUEST_ERROR_CODE.HTTP,
      status: response.status,
      serverErrorCode: errorCode,
      retryAfterMs,
      currentVersion,
    });
  }
  const payload = await response.json();
  if (payload?.ok !== true) {
    throw new TypeError(`api success envelope violates contract: http ${response.status}`);
  }
  return payload;
}
