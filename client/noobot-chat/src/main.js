/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { activateRuntimeParams, RUNTIME_PARAMS_SNAPSHOT_API } from "@noobot/shared/runtime-params";
import { fetchWithHttpAdmission } from "@noobot/shared/request-error";
import { DEFAULT_TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { DEFAULT_TURN_THRESHOLDS } from "@noobot/shared/turn-thresholds";
import { connectAndroidDownloads } from "./infrastructure/downloads/androidDownloads.js";

connectAndroidDownloads();
try {
  const response = await fetchWithHttpAdmission(
    () => fetch(`/api${RUNTIME_PARAMS_SNAPSHOT_API}`, { cache: "no-store" }),
    {
      maxRetries: DEFAULT_TURN_THRESHOLDS.client.admissionMaxRetries,
      minDelayMs: DEFAULT_TIME_THRESHOLDS.client.admissionRetryMinDelayMs,
      maxDelayMs: DEFAULT_TIME_THRESHOLDS.client.admissionRetryMaxDelayMs,
    },
  );
  if (!response.ok)
    throw new Error(`Runtime parameters initialization failed: HTTP ${response.status}`);
  activateRuntimeParams(await response.json());
  await import("./app-runtime.js");
} catch (error) {
  console.error("Noobot startup failed", error);
  const panel = globalThis.document?.getElementById("startup-error");
  if (!panel) throw error;
  const { translateMessageKey } = await import("./shared/i18n/messageCatalog.js");
  const inChinese = navigator.language.toLowerCase().startsWith("zh");
  const language = inChinese ? "zh-CN" : "en-US";
  panel.lang = language;
  panel.querySelector("p").textContent = translateMessageKey(language, "startup.loadFailed");
  const retryButton = panel.querySelector("button");
  retryButton.textContent = translateMessageKey(language, "startup.retry");
  retryButton.addEventListener("click", () => window.location.reload());
  panel.hidden = false;
}
