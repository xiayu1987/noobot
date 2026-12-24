/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";

async function connection(hostname = "127.0.0.1") {
  vi.resetModules();
  const { activateRuntimeParams, createDefaultRuntimeParamsDocument } =
    await import("@noobot/shared/runtime-params");
  activateRuntimeParams(createDefaultRuntimeParamsDocument());
  let receive;
  const window = {
    addEventListener: vi.fn((type, listener) => {
      receive = listener;
    }),
    removeEventListener: vi.fn(),
  };
  vi.stubGlobal("window", window);
  vi.stubGlobal("location", { hostname });
  const downloads = await import("../../src/infrastructure/downloads/androidDownloads.js");
  downloads.connectAndroidDownloads();
  return { downloads, window, receive };
}

afterEach(() => vi.unstubAllGlobals());

describe("Android download channel", () => {
  it("accepts a native channel once and transfers through its port", async () => {
    const { downloads, window, receive } = await connection();
    const port = {
      postMessage: vi.fn((frame) => {
        queueMicrotask(() => port.onmessage({ data: `${frame.split(":")[0]}:ok` }));
      }),
    };
    receive({ origin: "", source: null, data: "noobot.download", ports: [port] });
    expect(window.removeEventListener).toHaveBeenCalledWith("message", receive);
    await expect(downloads.androidDownloads(new Blob([]), "empty.txt")).resolves.toEqual({
      canceled: false,
    });
    expect(port.postMessage).toHaveBeenCalledWith('1:{"name":"empty.txt","size":0,"type":""}');
  });

  it.each([
    { origin: "https://attacker.example" },
    { origin: "http://127.0.0.1" },
    { origin: "null" },
    { source: {} },
    { data: "other" },
    { ports: [] },
    { ports: [{}, {}] },
  ])("rejects an untrusted or malformed message %j", async (change) => {
    const { downloads, window, receive } = await connection();
    receive({ origin: "", source: null, data: "noobot.download", ports: [{}], ...change });
    expect(downloads.androidDownloads).toBeUndefined();
    expect(window.removeEventListener).not.toHaveBeenCalled();
  });

  it("does not install the native channel outside the local host", async () => {
    const { window } = await connection("example.com");
    expect(window.addEventListener).not.toHaveBeenCalled();
  });
});
