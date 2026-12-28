/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { _electron } from "@playwright/test";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

async function openChatWindow(page) {
  const skip = page.getByRole("button", { name: /^(跳过|Skip)$/ });
  await skip.waitFor();
  const failure = Promise.withResolvers();
  await page.exposeFunction("reportDesktopStartupFailure", (message) => {
    failure.resolve(new Error(`Desktop startup failed: ${message}`));
  });
  await page.evaluate(() => {
    window.noobotDesktop.onStartupStatus(({ phase, message }) => {
      if (phase === "error") void window.reportDesktopStartupFailure(message);
    });
  });
  await skip.click();
  const { desktop, service } = TIME_THRESHOLDS;
  const result = await Promise.race([
    failure.promise,
    page.waitForURL(`${process.env.NOOBOT_E2E_BASE_URL}/**`, {
      timeout:
        desktop.dependencyDetectTimeoutMs +
        service.startupUnresponsiveTimeoutMs +
        desktop.agentProxyStartupTimeoutMs,
    }),
  ]);
  if (result instanceof Error) throw result;
}

export async function launchNativeDesktop(profile) {
  const desktop = await _electron.launch({
    executablePath: process.env.NOOBOT_E2E_DESKTOP_EXECUTABLE,
    args: [`--user-data-dir=${profile}`],
  });
  try {
    const page = await desktop.firstWindow();
    await openChatWindow(page);
    return { desktop, page };
  } catch (error) {
    await desktop.close();
    throw error;
  }
}

export async function withNativeDesktop(profile, use) {
  const { desktop } = await launchNativeDesktop(profile);
  try {
    return await use(desktop);
  } finally {
    await desktop.close();
  }
}
