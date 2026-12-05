/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requestWithHttpAdmission } from "@noobot/shared/request-error";
import { DEFAULT_TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { DEFAULT_TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";

export const ADMISSION_RETRY_BUDGET_MS = 240000;

export function playwrightRequestWithHttpAdmission(send) {
  return requestWithHttpAdmission(send, {
    maxRetries: DEFAULT_TURN_THRESHOLDS.client.admissionMaxRetries,
    minDelayMs: DEFAULT_TIME_THRESHOLDS.client.admissionRetryMinDelayMs,
    maxDelayMs: DEFAULT_TIME_THRESHOLDS.client.admissionRetryMaxDelayMs,
    statusOf: (response) => response.status(),
    retryAfterOf: (response) => response.headers()["retry-after"],
  });
}
