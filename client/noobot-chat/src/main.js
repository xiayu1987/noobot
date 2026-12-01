/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { activateRuntimeParams, RUNTIME_PARAMS_SNAPSHOT_API } from "@noobot/shared/runtime-params";

try {
  const response = await fetch(`/api${RUNTIME_PARAMS_SNAPSHOT_API}`, { cache: "no-store" });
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
