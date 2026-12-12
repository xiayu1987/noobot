/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { CONFIG_FILE_ERROR_CODE } from "@noobot/shared/config-file";
import { loadFileConfig } from "../../src/shared/config.js";

async function withSetting(name, value) {
  const previous = process.env[name];
  try {
    process.env[name] = value;
    const module = await import(`../../src/shared/config.js?${name}=${encodeURIComponent(value)}`);
    return module.config;
  } finally {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  }
}

test("proxy port accepts both boundaries and rejects invalid explicit values", async () => {
  for (const port of [1, 65535]) {
    assert.equal((await withSetting("AGENT_PROXY_PORT", String(port))).proxyPort, port);
  }
  for (const value of ["", "0", "65536", "1.5", "1e2", "invalid"]) {
    await assert.rejects(withSetting("AGENT_PROXY_PORT", value), /AGENT_PROXY_PORT/);
  }
});

test("explicit replay settings never fall back on parse errors", async () => {
  const name = "AGENT_PROXY_REPLAY_ON_RECONNECT";
  assert.equal((await withSetting(name, "ON")).replayOnReconnect, true);
  assert.equal((await withSetting(name, "0")).replayOnReconnect, false);
  await assert.rejects(withSetting(name, "maybe"), /AGENT_PROXY_REPLAY_ON_RECONNECT/);
});

test("agent proxy config fails closed when the configured JSON is malformed", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "noobot-agent-proxy-config-"));
  try {
    const configPath = path.join(root, "config.json");
    await writeFile(configPath, "{broken", "utf8");
    assert.throws(() => loadFileConfig(configPath), {
      code: CONFIG_FILE_ERROR_CODE.CORRUPTED,
    });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
