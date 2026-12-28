/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import "@noobot/shared/testing/runtime-params";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { afterEach, expect, it, vi } from "vitest";
import { _electron } from "@playwright/test";
import {
  launchNativeDesktop,
  withNativeDesktop,
} from "../../e2e/protocol/helpers/native-desktop.js";

vi.mock("@playwright/test", () => ({ _electron: { launch: vi.fn() } }));

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

function setupDesktop() {
  vi.stubEnv("NOOBOT_E2E_BASE_URL", "http://127.0.0.1:1234");
  const onStartupStatus = vi.fn();
  vi.stubGlobal("window", { noobotDesktop: { onStartupStatus } });
  const skip = { waitFor: vi.fn(), click: vi.fn() };
  const page = {
    getByRole: () => skip,
    exposeFunction: (name, callback) => {
      window[name] = callback;
    },
    evaluate: (callback) => callback(),
    waitForURL: vi.fn(),
  };
  const desktop = { firstWindow: () => page, close: vi.fn() };
  _electron.launch.mockResolvedValue(desktop);
  return { desktop, page, skip, onStartupStatus };
}

it("allows the desktop startup phases to finish and requires navigation to the configured chat", async () => {
  const { desktop, page, skip, onStartupStatus } = setupDesktop();
  skip.click.mockImplementation(() => onStartupStatus.mock.calls[0][0]({ phase: "ready" }));
  const use = vi.fn().mockResolvedValue("done");
  await expect(withNativeDesktop("profile", use)).resolves.toBe("done");
  const { desktop: limits, service } = TIME_THRESHOLDS;
  expect(page.waitForURL).toHaveBeenCalledWith("http://127.0.0.1:1234/**", {
    timeout:
      limits.dependencyDetectTimeoutMs +
      service.startupUnresponsiveTimeoutMs +
      limits.agentProxyStartupTimeoutMs,
  });
  expect(use).toHaveBeenCalledWith(desktop);
  expect(desktop.close).toHaveBeenCalledOnce();
});

it("reports an immediate backend error without waiting for navigation or leaking the app", async () => {
  const { desktop, page, skip, onStartupStatus } = setupDesktop();
  page.waitForURL.mockReturnValue(new Promise(() => {}));
  skip.click.mockImplementation(() =>
    onStartupStatus.mock.calls[0][0]({ phase: "error", message: "service failed" }),
  );
  await expect(launchNativeDesktop("peer")).rejects.toThrow("service failed");
  expect(desktop.close).toHaveBeenCalledOnce();
});

it("propagates a failed navigation and closes the app", async () => {
  const { desktop, page } = setupDesktop();
  page.waitForURL.mockRejectedValue(new Error("navigation failed"));
  await expect(launchNativeDesktop("profile")).rejects.toThrow("navigation failed");
  expect(desktop.close).toHaveBeenCalledOnce();
});
