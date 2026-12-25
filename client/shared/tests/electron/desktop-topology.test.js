/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { unlink } from "node:fs/promises";
import { joinClientPath } from "../../path-resolver.js";
import "@noobot/shared/testing/runtime-params";
import { proxyRouteId } from "@noobot/runtime-topology-protocol/desktop-proxy";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import {
  resolveDesktopClientUrl,
  resolveDesktopService,
  desktopProxyPolicy,
} from "../../electron/runtime/topology.js";
import {
  createFixture,
  mockServiceHealth,
  mockProxyResponse,
  TEST_INDEX,
  TEST_PROXY_HEALTH,
} from "./desktop-service-fixture.js";

test("reserved service ports skip occupied alternatives but an existing default service is retained", async () => {
  const occupied = async () => {
    throw Object.assign(new Error(), { code: "EADDRINUSE" });
  };
  const probe = async (port) => {
    if (port === 10061) throw Object.assign(new Error(), { code: "EACCES" });
    if (port === 11061) return occupied();
  };
  assert.equal((await resolveDesktopService({}, { platform: "win32", probe })).port, 12061);
  assert.equal(
    (await resolveDesktopService({}, { platform: "win32", probe: occupied })).port,
    10061,
  );
});

test("explicit URLs and ports describe a single endpoint", async () => {
  const options = { platform: "win32", probe: assert.fail };
  assert.equal(
    (await resolveDesktopService({ NOOBOT_SERVICE_PORT: "13061" }, options)).port,
    13061,
  );
  assert.equal(
    (await resolveDesktopService({ NOOBOT_SERVICE_URL: "http://localhost:14061" }, options)).port,
    14061,
  );
  assert.equal(
    (await resolveDesktopService({}, { platform: "linux", probe: assert.fail })).port,
    10061,
  );
  assert.throws(() => desktopProxyPolicy({ AGENT_PROXY_PORT: "12xyz" }));
  assert.throws(() =>
    desktopProxyPolicy({
      AGENT_PROXY_PORT: "1234",
      NOOBOT_AGENT_PROXY_URL: "http://localhost:4567",
    }),
  );
});

async function setup(t, respond, options = {}) {
  const fixture = await createFixture({
    packaged: true,
    managerOptions: {
      fetchImpl: async (url, request) => {
        if (new URL(url).port === "10061") return mockServiceHealth(true);
        return respond(url, request, fixture.calls);
      },
      ...options,
    },
  });
  t.after(async () => {
    try {
      await fixture.manager.stopManagedService();
    } finally {
      await fixture.restore();
    }
  });
  assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
  return fixture;
}

const html = (body) => new Response(body, { headers: { "content-type": "text/html" } });
for (const [scenario, health, home, reason] of [
  ["matching frontend", TEST_PROXY_HEALTH, () => html(TEST_INDEX), null],
  ["missing identity", { ok: true, service: "agentProxy" }, null, "missing desktop route"],
  ["other service", { ok: true, service: "other" }, null, "unexpected proxy service"],
  ["proxy not ready", { ...TEST_PROXY_HEALTH, ok: false }, null, "not ready"],
  [
    "different upstream",
    { ...TEST_PROXY_HEALTH, desktopRouteId: "other" },
    null,
    "upstream routes differ",
  ],
  [
    "401 homepage",
    TEST_PROXY_HEALTH,
    () => Response.json({ ok: false }, { status: 401 }),
    "homepage HTTP 401",
  ],
  ["different frontend", TEST_PROXY_HEALTH, () => html("other"), "homepage differs"],
  ["wrong content type", TEST_PROXY_HEALTH, () => new Response(TEST_INDEX), "not HTML"],
  ["oversized homepage", TEST_PROXY_HEALTH, () => html(TEST_INDEX + "!"), "size limit"],
  [
    "redirect",
    TEST_PROXY_HEALTH,
    () => Response.redirect("https://example.test/"),
    "homepage HTTP 302",
  ],
]) {
  test(`packaged startup reports and selects a proxy for ${scenario}`, async (t) => {
    const fixture = await setup(t, (url, request, calls) => {
      assert.equal(request.redirect, "manual");
      if (new URL(url).port === "11062") return mockProxyResponse(url, calls.length > 0);
      return url.endsWith("/health") ? Response.json(health) : home();
    });
    await fixture.manager.ensureServiceStarted();
    assert.equal(
      fixture.manager.getAgentProxyOrigin(),
      reason ? "http://127.0.0.1:11062" : "http://127.0.0.1:10062",
    );
    assert.equal(fixture.calls.length, reason ? 1 : 0);
    if (reason) {
      assert.ok(fixture.statuses.some((entry) => entry.message.includes(reason)));
      assert.equal(fixture.calls[0].options.env.AGENT_PROXY_PORT, "11062");
    }
  });
}

test("a malformed endpoint and reserved port are skipped before reusing a matching proxy", async (t) => {
  const fixture = await setup(
    t,
    (url) => {
      const { port } = new URL(url);
      if (port === "10062") return new Response("bad JSON");
      return mockProxyResponse(url, port === "12062");
    },
    {
      probePort: async () => {
        throw Object.assign(new Error(), { code: "EACCES" });
      },
    },
  );
  await fixture.manager.ensureServiceStarted();
  assert.equal(fixture.manager.getAgentProxyOrigin(), "http://127.0.0.1:12062");
  assert.equal(fixture.calls.length, 0);
});

for (const env of [
  { AGENT_PROXY_PORT: "11062" },
  { NOOBOT_AGENT_PROXY_URL: "http://localhost:11062" },
]) {
  test(`a pinned ${Object.keys(env)[0]} cannot bypass validation`, async (t) => {
    const fixture = await setup(
      t,
      (url) => {
        assert.equal(new URL(url).port, "11062");
        return Response.json({ ok: true });
      },
      { proxyPolicy: desktopProxyPolicy(env, "win32") },
    );
    await assert.rejects(fixture.manager.ensureServiceStarted(), /unexpected proxy service/);
    assert.equal(fixture.calls.length, 0);
    assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
  });
}

test("a newly started proxy and a retry must pass homepage checks before publishing the origin", async (t) => {
  let valid = false;
  const fixture = await setup(t, (url, request, calls) => {
    if (calls.length && !valid && url.endsWith("/")) return new Response(null, { status: 401 });
    return mockProxyResponse(url, calls.length > 0);
  });
  await assert.rejects(fixture.manager.ensureServiceStarted(), /homepage HTTP 401/);
  assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
  valid = true;
  await fixture.manager.ensureServiceStarted();
  assert.equal(fixture.manager.getAgentProxyOrigin(), "http://127.0.0.1:10062");
  assert.equal(fixture.calls.length, 1);
});

test("missing packaged frontend fails before proxy selection", async (t) => {
  const fixture = await setup(t, assert.fail);
  await unlink(joinClientPath(fixture.rootDir, "resources/frontend/index.html"));
  await assert.rejects(fixture.manager.ensureServiceStarted(), { code: "ENOENT" });
  assert.equal(fixture.calls.length, 0);
});

test("crash recovery withdraws the origin and rejects a replacement with the wrong routes", async (t) => {
  const failure = Promise.withResolvers();
  let replaced = false;
  let recoveries = 0;
  const fixture = await setup(
    t,
    (url, request, calls) => {
      if (replaced) return Response.json({ ...TEST_PROXY_HEALTH, desktopRouteId: "wrong" });
      return mockProxyResponse(url, calls.length > 0);
    },
    {
      crashRestartDelaysMs: [0],
      sendStatus(status) {
        if (status.message.includes("backend restart failed")) failure.resolve(status.message);
      },
    },
  );
  fixture.manager.setBackendRecoveredHandler(() => {
    recoveries += 1;
  });
  await fixture.manager.ensureServiceStarted();
  assert.equal(fixture.manager.getAgentProxyOrigin(), "http://127.0.0.1:10062");
  replaced = true;
  fixture.calls[0].child.emit("exit", 1, null);
  assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
  assert.match(await failure.promise, /upstream routes differ/);
  assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
  assert.equal(recoveries, 0);
  assert.equal(fixture.calls.length, 1);
});

test("a newly occupied port cannot pass startup polling with only an ok response", async (t) => {
  const fixture = await setup(t, (url, request, calls) =>
    calls.length ? Response.json({ ok: true }) : mockProxyResponse(url, false),
  );
  await assert.rejects(fixture.manager.ensureServiceStarted(), /unexpected proxy service/);
  assert.throws(fixture.manager.getAgentProxyOrigin, /readiness/);
});

test("the process receives both routes from the configured service URL", async (t) => {
  const fixture = await setup(
    t,
    (url, request, calls) => {
      if (!calls.length) return mockProxyResponse(url, false);
      const { env } = calls[0].options;
      const routes = {
        upstreamHttpBase: env.AGENT_PROXY_UPSTREAM_HTTP_BASE,
        upstreamWsUrl: env.AGENT_PROXY_UPSTREAM_WS_URL,
        upstreamHttpStripPrefix: env.AGENT_PROXY_UPSTREAM_HTTP_STRIP_PREFIX,
      };
      assert.equal(routes.upstreamHttpBase, "https://example.test:14561");
      assert.equal(routes.upstreamWsUrl, "wss://example.test:14561/chat/ws");
      if (url.endsWith("/health"))
        return Response.json({ ...TEST_PROXY_HEALTH, desktopRouteId: proxyRouteId(routes) });
      return mockProxyResponse(url);
    },
    { serviceOrigin: "https://example.test:14561" },
  );
  await fixture.manager.ensureServiceStarted();
  assert.equal(fixture.calls.length, 1);
});

test("unexpected local probe errors are propagated", async (t) => {
  const fixture = await setup(t, () => {
    throw new Error("local probe failure");
  });
  await assert.rejects(fixture.manager.ensureServiceStarted(), /local probe failure/);
  assert.equal(fixture.calls.length, 0);
});

test("a stalled homepage is aborted and the timeout is reported", async (t) => {
  const schedule = globalThis.setTimeout;
  t.mock.method(globalThis, "setTimeout", (callback, ms, ...args) =>
    schedule(callback, ms === TIME_THRESHOLDS.desktop.healthProbeTimeoutMs ? 5 : ms, ...args),
  );
  const fixture = await setup(t, (url, { signal }) => {
    if (url === "http://127.0.0.1:10062/")
      return new Promise((_resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
      });
    return mockProxyResponse(url);
  });
  await fixture.manager.ensureServiceStarted();
  assert.equal(fixture.manager.getAgentProxyOrigin(), "http://127.0.0.1:11062");
  assert.ok(fixture.statuses.some((status) => status.message.includes("timeout")));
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
