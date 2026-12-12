/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";

import { resolveDesktopClientUrl, resolveDesktopPorts } from "../../electron/runtime/topology.js";

test("Windows skips reserved defaults and occupied fallback ports", async () => {
  const probe = async (port) => {
    if (port === 10061 || port === 10062) throw Object.assign(new Error(), { code: "EACCES" });
    if (port === 11061) throw Object.assign(new Error(), { code: "EADDRINUSE" });
  };
  assert.deepEqual(await resolveDesktopPorts({}, { platform: "win32", probe }), {
    servicePort: 12061,
    agentProxyPort: 11062,
  });
});

test("desktop keeps an existing service and respects explicit port and URL overrides", async () => {
  const probe = async (port) => {
    assert.equal(port, 10061);
    throw Object.assign(new Error(), { code: "EADDRINUSE" });
  };
  const options = { platform: "win32", probe };
  assert.deepEqual(await resolveDesktopPorts({ AGENT_PROXY_PORT: "11062" }, options), {
    servicePort: 10061,
    agentProxyPort: 11062,
  });
  const explicit = {
    NOOBOT_SERVICE_PORT: "13061",
    NOOBOT_AGENT_PROXY_URL: "http://localhost:10062",
  };
  assert.deepEqual(await resolveDesktopPorts(explicit, options), {
    servicePort: 13061,
    agentProxyPort: 10062,
  });
  assert.deepEqual(await resolveDesktopPorts({}, { platform: "linux", probe: assert.fail }), {
    servicePort: 10061,
    agentProxyPort: 10062,
  });
});

test("desktop client URL is projected from the runtime topology protocol", () => {
  assert.equal(resolveDesktopClientUrl({}), "http://127.0.0.1:10060");
  assert.equal(resolveDesktopClientUrl({ CADDY_ADDR: "0.0.0.0:12060" }), "http://127.0.0.1:12060");
});

test("desktop client URL preserves its explicit runtime configuration", () => {
  assert.equal(
    resolveDesktopClientUrl({ NOOBOT_CLIENT_URL: " http://localhost:13060/app " }),
    "http://localhost:13060/app",
  );
});
