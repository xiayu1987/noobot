/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect } from "@playwright/test";
import { ADMISSION_RETRY_BUDGET_MS } from "../helpers/http-admission.js";
import { text } from "@noobot/shared/value";

export function readE2eCredentials(env = process.env) {
  const userId = text(env.NOOBOT_E2E_USER_ID);
  const connectCode = text(env.NOOBOT_E2E_CONNECT_CODE);
  if (!userId || !connectCode) {
    throw new Error("NOOBOT_E2E_USER_ID and NOOBOT_E2E_CONNECT_CODE are required");
  }
  return Object.freeze({ userId, connectCode });
}

export async function connectThroughUi(page, credentials) {
  const userIdField = page.getByRole("textbox", { name: /^(Enter User ID|输入 User ID)$/ });
  const startupError = page.locator("#startup-error:visible");
  await expect(userIdField.or(startupError)).toBeVisible({ timeout: ADMISSION_RETRY_BUDGET_MS });
  await expect(startupError, "Noobot failed to initialize before login").toHaveCount(0);
  await userIdField.fill(credentials.userId);
  await page
    .getByRole("textbox", { name: /^(Enter Connection Code|输入连接码)$/ })
    .fill(credentials.connectCode);
  const responsePromise = page.waitForResponse(
    (response) =>
      response.url().endsWith("/api/internal/connect") &&
      response.request().method() === "POST" &&
      response.status() !== 429,
    { timeout: ADMISSION_RETRY_BUDGET_MS },
  );
  await page.locator(".connect-btn").click();
  const response = await responsePromise;
  const payload = await response.json();
  expect(response.ok(), String(payload?.error || "connection failed")).toBe(true);
  await expect(page.locator(".sidebar-settings-btn")).toHaveAttribute("data-connected", "true", {
    timeout: ADMISSION_RETRY_BUDGET_MS,
  });
  await expect(page.locator(".connection-panel")).toHaveCount(0);
  return payload;
}
