/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { ref } from "vue";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectApi } from "../../../../../../src/infrastructure/api/chat/chatApi.js";
import { useApiConnection as createConnection } from "../../../../../../src/modules/chat/composables/connectivity/useApiConnection.js";
import {
  toolDisplayName,
  clearToolNameBindings,
} from "../../../../../../src/shared/state/toolNameBindings.js";

vi.mock("../../../../../../src/infrastructure/api/chat/chatApi", () => ({ connectApi: vi.fn() }));
vi.mock("../../../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({ translate: (key) => key, locale: ref("zh-CN") }),
}));

function useApiConnection(options) {
  return createConnection({ preferences: { connect: vi.fn(), clear: vi.fn() }, ...options });
}

describe("useApiConnection authentication recovery", () => {
  beforeEach(() => {
    clearToolNameBindings();
    const values = new Map();
    vi.stubGlobal("localStorage", {
      getItem: (key) => values.get(key) || null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
      clear: () => values.clear(),
    });
    localStorage.clear();
    localStorage.setItem("noobot_connect_code", "legacy-connect-code");
    localStorage.setItem("noobot_api_key", "stale-key");
    localStorage.setItem("noobot_api_user_id", "admin");
    vi.clearAllMocks();
  });

  it("single-flights credential refresh and retries concurrent 401 requests once", async () => {
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "initial-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const connection = useApiConnection({ userId: ref("admin") });
    connection.connectCode.value = "connect-code";
    await expect(connection.connectBackend({ silent: true })).resolves.toBe(true);
    connectApi.mockClear();
    connectApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "fresh-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const fetchMock = vi.fn(async (_url, options = {}) => ({
      status: options.headers?.["x-api-key"] === "fresh-key" ? 200 : 401,
    }));
    vi.stubGlobal("fetch", fetchMock);
    const [first, second] = await Promise.all([
      connection.authFetch("/api/first"),
      connection.authFetch("/api/second"),
    ]);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(connectApi).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(connection.apiKey.value).toBe("fresh-key");
  });

  it("does not retry a retired account's 401 with the new account or clear its credentials", async () => {
    const selectedAccount = ref("admin");
    const connection = useApiConnection({ userId: selectedAccount });
    const authenticate = async (accountId, apiKey) => {
      connectApi.mockResolvedValueOnce({
        ok: true,
        json: async () => ({
          ok: true,
          userId: accountId,
          apiKey,
          role: "user",
          toolNameBindings: {},
        }),
      });
      await expect(connection.connectBackend({ silent: true })).resolves.toBe(true);
    };
    connection.connectCode.value = "code";
    await authenticate("admin", "first-key");
    const delayed = Promise.withResolvers();
    const fetchMock = vi.fn(() => delayed.promise);
    vi.stubGlobal("fetch", fetchMock);
    const request = connection.authFetch("/old-account-snapshot", {}, "admin");
    selectedAccount.value = "other";
    connection.connectCode.value = "other-code";
    await authenticate("other", "second-key");
    delayed.resolve({ status: 401 });
    await expect(request).resolves.toMatchObject({ status: 401 });
    await expect(connection.authFetch("/old-account-snapshot", {}, "admin")).rejects.toMatchObject({
      status: 401,
    });
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith("/old-account-snapshot", {
      headers: { "x-api-key": "first-key", "x-noobot-locale": "zh-CN" },
    });
    expect(connection.apiKey.value).toBe("second-key");
  });

  it("preserves the current credential when background recovery races service downtime", async () => {
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "current-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const connection = useApiConnection({ userId: ref("admin") });
    connection.connectCode.value = "connect-code";
    await connection.connectBackend({ silent: true });
    connectApi.mockRejectedValue(new Error("service unavailable"));

    await expect(connection.refreshAuthentication()).resolves.toBe(false);

    expect(connection.apiKey.value).toBe("current-key");
    expect(connection.connected.value).toBe(true);
  });

  it("clears authentication when the retried request still returns 401", async () => {
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "initial-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const connection = useApiConnection({ userId: ref("admin") });
    connection.connectCode.value = "connect-code";
    await connection.connectBackend({ silent: true });
    connectApi.mockClear();
    connectApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "rejected-fresh-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const fetchMock = vi.fn(async () => ({ status: 401 }));
    vi.stubGlobal("fetch", fetchMock);
    const response = await connection.authFetch("/api/still-unauthorized");

    expect(response.status).toBe(401);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(connectApi).toHaveBeenCalledTimes(1);
    expect(connection.apiKey.value).toBe("");
    expect(connection.connected.value).toBe(false);
    expect(localStorage.getItem("noobot_api_key")).toBe(null);
  });

  it("keeps foreground initialization when it joins a background credential refresh", async () => {
    let resolveConnect;
    connectApi.mockImplementation(
      () =>
        new Promise((resolve) => {
          resolveConnect = resolve;
        }),
    );
    const onConnected = vi.fn(async () => {});
    const connection = useApiConnection({ userId: ref("admin"), onConnected });
    connection.connectCode.value = "connect-code";

    const backgroundRefresh = connection.refreshAuthentication();
    const foregroundConnect = connection.connectBackend({ silent: true, runConnected: true });
    expect(connection.connecting.value).toBe(true);
    expect(connectApi).toHaveBeenCalledTimes(1);

    resolveConnect({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "shared-fresh-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });

    await expect(backgroundRefresh).resolves.toBe(true);
    await expect(foregroundConnect).resolves.toBe(true);
    expect(onConnected).toHaveBeenCalledTimes(1);
    expect(connection.apiKey.value).toBe("shared-fresh-key");
    expect(connection.connecting.value).toBe(false);
  });

  it("runs concurrent foreground initialization only once", async () => {
    connectApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "fresh-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    let releaseConnected;
    const onConnected = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseConnected = resolve;
        }),
    );
    const connection = useApiConnection({ userId: ref("admin"), onConnected });
    connection.connectCode.value = "connect-code";

    const first = connection.connectBackend({ silent: true });
    const second = connection.connectBackend({ silent: true });
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    expect(connectApi).toHaveBeenCalledTimes(1);

    releaseConnected();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);
    expect(onConnected).toHaveBeenCalledTimes(1);
  });

  it("does not bind an API key response to credentials selected after the request started", async () => {
    let resolveAdminConnect;
    connectApi.mockImplementation(({ userId }) => {
      if (userId === "admin") {
        return new Promise((resolve) => {
          resolveAdminConnect = resolve;
        });
      }
      return Promise.resolve({
        ok: true,
        json: async () => ({
          ok: true,
          userId: "xiayu",
          apiKey: "xiayu-key",
          role: "user",
          toolNameBindings: {},
        }),
      });
    });
    const selectedUserId = ref("admin");
    const connection = useApiConnection({ userId: selectedUserId });
    connection.connectCode.value = "connect-code";

    const adminConnect = connection.connectBackend({ silent: true });
    selectedUserId.value = "xiayu";
    await Promise.resolve();
    const xiayuConnect = connection.connectBackend({ silent: true });
    resolveAdminConnect({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "admin-key",
        role: "super_admin",
        toolNameBindings: { read_file: { bindingName: "stale_admin_read" } },
      }),
    });

    await expect(adminConnect).resolves.toBe(false);
    await expect(xiayuConnect).resolves.toBe(true);
    expect(connection.apiKey.value).toBe("xiayu-key");
    expect(connection.apiRole.value).toBe("user");
    expect(toolDisplayName("read_file")).toBe("read_file");
    expect(connection.connected.value).toBe(true);
    expect(localStorage.getItem("noobot_api_user_id")).toBe(null);
  });

  it("rejects a server credential whose canonical owner differs from the requested user", async () => {
    connectApi.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "admin-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });
    const connection = useApiConnection({ userId: ref("xiayu") });
    connection.connectCode.value = "connect-code";

    await expect(connection.connectBackend({ silent: true })).resolves.toBe(false);

    expect(connection.apiKey.value).toBe("");
    expect(connection.connected.value).toBe(false);
    expect(localStorage.getItem("noobot_api_key")).toBe(null);
  });

  it("removes all persisted legacy credentials without importing them into memory", () => {
    const connection = useApiConnection({ userId: ref("xiayu") });

    expect(connection.apiKey.value).toBe("");
    expect(connection.connected.value).toBe(false);
    expect(localStorage.getItem("noobot_api_key")).toBe(null);
    expect(localStorage.getItem("noobot_api_user_id")).toBe(null);
    expect(localStorage.getItem("noobot_connect_code")).toBe(null);
  });

  it("restores a complete system connection profile and re-authenticates on startup", async () => {
    localStorage.setItem("noobot_user_id", "admin");
    localStorage.setItem(
      "noobot_connection_profile",
      JSON.stringify({ userId: "admin", connectCode: "stored-connect-code" }),
    );
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "restored-key",
        role: "super_admin",
        toolNameBindings: {},
      }),
    });

    const connection = useApiConnection({ userId: ref("admin") });

    await expect(connection.tryAutoConnect()).resolves.toBe(true);
    expect(connectApi).toHaveBeenCalledWith(
      expect.objectContaining({
        userId: "admin",
        connectCode: "stored-connect-code",
      }),
    );
    expect(connection.connected.value).toBe(true);
  });

  it("does not reuse a stored connection profile after switching to another user", async () => {
    localStorage.setItem(
      "noobot_connection_profile",
      JSON.stringify({ userId: "admin", connectCode: "admin-code" }),
    );
    const selectedUserId = ref("admin");
    const connection = useApiConnection({ userId: selectedUserId });
    selectedUserId.value = "xiayu";
    await Promise.resolve();

    expect(connection.connectCode.value).toBe("");
    expect(localStorage.getItem("noobot_connection_profile")).toBe(null);
    await expect(connection.tryAutoConnect()).resolves.toBe(false);
    expect(connectApi).not.toHaveBeenCalled();
  });

  it("reports unavailable profile storage without losing authenticated preferences", async () => {
    const blocked = () => {
      throw new Error("blocked");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, removeItem: blocked, setItem: blocked });
    const notify = vi.fn();
    const preferences = { connect: vi.fn(), clear: vi.fn() };
    const snapshot = { version: 1, revision: 1, values: { streamOutput: false } };
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "key",
        toolNameBindings: {},
        preferences: snapshot,
      }),
    });
    const connection = useApiConnection({ userId: ref("admin"), preferences, notify });
    connection.connectCode.value = "admin-code";
    await expect(connection.connectBackend({ silent: true })).resolves.toBe(true);
    expect(connection.connected.value).toBe(true);
    expect(preferences.connect).toHaveBeenCalledWith("admin", snapshot, connection.authFetch);
    expect(notify).toHaveBeenCalledOnce();
    expect(notify).toHaveBeenCalledWith(expect.objectContaining({ type: "warning" }));
  });

  it("persists the system connection profile only after successful authentication", async () => {
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "key",
        role: "super_admin",
        toolNameBindings: { read_file: { bindingName: "nb_read_file" } },
      }),
    });
    const connection = useApiConnection({ userId: ref("admin") });
    connection.connectCode.value = "admin-code";

    expect(localStorage.getItem("noobot_connection_profile")).toBe(null);
    await expect(connection.connectBackend({ silent: true })).resolves.toBe(true);
    expect(toolDisplayName("read_file")).toBe("nb_read_file");
    expect(JSON.parse(localStorage.getItem("noobot_connection_profile"))).toEqual({
      userId: "admin",
      connectCode: "admin-code",
    });
  });

  it("runs connection initialization once for each canonical owner during an account switch", async () => {
    connectApi.mockImplementation(({ userId }) =>
      Promise.resolve({
        ok: true,
        json: async () => ({
          ok: true,
          userId,
          apiKey: `${userId}-key`,
          role: userId === "admin" ? "super_admin" : "user",
          toolNameBindings: {},
        }),
      }),
    );
    const selectedUserId = ref("admin");
    const callbackUsers = [];
    let releaseAdminInitialization;
    const onConnected = vi.fn(() => {
      callbackUsers.push(selectedUserId.value);
      if (callbackUsers.length === 1) {
        return new Promise((resolve) => {
          releaseAdminInitialization = resolve;
        });
      }
      return Promise.resolve();
    });
    const connection = useApiConnection({ userId: selectedUserId, onConnected });
    connection.connectCode.value = "connect-code";

    const adminConnect = connection.connectBackend({ silent: true });
    await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1));
    selectedUserId.value = "xiayu";
    await Promise.resolve();
    const xiayuConnect = connection.connectBackend({ silent: true });
    releaseAdminInitialization();

    await expect(adminConnect).resolves.toBe(false);
    await expect(xiayuConnect).resolves.toBe(true);
    expect(callbackUsers).toEqual(["admin", "xiayu"]);
    expect(connection.apiKey.value).toBe("xiayu-key");
    expect(connection.connected.value).toBe(true);
  });

  function rateLimitedResponse(retryAfterSeconds) {
    return {
      ok: false,
      status: 429,
      headers: { get: (name) => (name === "retry-after" ? String(retryAfterSeconds) : null) },
      json: async () => ({ ok: false, error: "Too Many Requests" }),
    };
  }

  it("surfaces a session display 429 without waiting out the admission window", async () => {
    const { getSessionDetailStartApi } = await vi.importActual(
      "../../../../../../src/infrastructure/api/chat/chatApi.js",
    );
    const connection = useApiConnection({ userId: ref("admin") });
    const response = Response.json(
      { ok: false, error: "rate_limit_exceeded" },
      { status: 429, headers: { "Retry-After": "60" } },
    );
    const fetchMock = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetchMock);
    vi.useFakeTimers();
    try {
      const read = getSessionDetailStartApi(
        {
          userId: "admin",
          request: {
            sessionId: "s1",
            cursor: null,
            direction: "backward",
            limit: 1,
            maxBytes: 4096,
            terminalLimit: 1,
            reconcileTurnScopeIds: [],
          },
        },
        { fetcher: connection.authFetch },
      );
      const rejected = expect(read).rejects.toMatchObject({ status: 429, retryAfterMs: 60000 });
      await vi.advanceTimersByTimeAsync(0);
      expect(vi.getTimerCount()).toBe(0);
      await rejected;
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("waits for Retry-After and retries connect after admission rejection", async () => {
    vi.useFakeTimers();
    try {
      connectApi.mockResolvedValueOnce(rateLimitedResponse(2)).mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          ok: true,
          userId: "admin",
          apiKey: "after-429",
          role: "user",
          toolNameBindings: {},
        }),
      });
      const connection = useApiConnection({ userId: ref("admin") });
      connection.connectCode.value = "connect-code";
      const pending = connection.connectBackend({ silent: true });
      await vi.advanceTimersByTimeAsync(1999);
      expect(connectApi).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toBe(true);
      expect(connectApi).toHaveBeenCalledTimes(2);
      expect(connection.apiKey.value).toBe("after-429");
    } finally {
      vi.useRealTimers();
    }
  });

  it("gives up connect after bounded admission retries", async () => {
    vi.useFakeTimers();
    try {
      connectApi.mockResolvedValue(rateLimitedResponse(1));
      const connection = useApiConnection({ userId: ref("admin") });
      connection.connectCode.value = "connect-code";
      const pending = connection.connectBackend({ silent: true });
      await vi.advanceTimersByTimeAsync(10000);
      await expect(pending).resolves.toBe(false);
      expect(connectApi).toHaveBeenCalledTimes(4);
      expect(connection.connected.value).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("abandons admission retry when credentials change during the wait", async () => {
    vi.useFakeTimers();
    try {
      connectApi.mockResolvedValue(rateLimitedResponse(5));
      const selectedUserId = ref("admin");
      const connection = useApiConnection({ userId: selectedUserId });
      connection.connectCode.value = "connect-code";
      const pending = connection.connectBackend({ silent: true });
      await vi.advanceTimersByTimeAsync(0);
      selectedUserId.value = "xiayu";
      await vi.advanceTimersByTimeAsync(5000);
      await expect(pending).resolves.toBe(false);
      expect(connectApi).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("retries authenticated requests after admission rejection", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi
        .fn()
        .mockResolvedValueOnce(rateLimitedResponse(1))
        .mockResolvedValueOnce({ ok: true, status: 200 });
      vi.stubGlobal("fetch", fetchMock);
      const connection = useApiConnection({ userId: ref("admin") });
      const pending = connection.authFetch("/api/internal/session/admin/s1", { method: "POST" });
      await vi.advanceTimersByTimeAsync(999);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ status: 200 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(fetchMock.mock.calls[1][1]).toMatchObject({ method: "POST" });
    } finally {
      vi.useRealTimers();
    }
  });

  it("returns the admission rejection after bounded authenticated retries", async () => {
    vi.useFakeTimers();
    try {
      const fetchMock = vi.fn(async () => rateLimitedResponse(1));
      vi.stubGlobal("fetch", fetchMock);
      const connection = useApiConnection({ userId: ref("admin") });
      const pending = connection.authFetch("/api/internal/connectors/admin");
      await vi.advanceTimersByTimeAsync(10000);
      await expect(pending).resolves.toMatchObject({ status: 429 });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });
  it("normalizes the server-projected scenario and plugin contract during authentication", async () => {
    connectApi.mockResolvedValueOnce({
      ok: true,
      json: async () => ({
        ok: true,
        userId: "admin",
        apiKey: "scenario-key",
        role: "user",
        scenarios: {
          default: "programming",
          definitions: {
            programming: {
              name: "编程",
              description: "编程场景",
              model: "coder",
              tools: [" help ", ""],
              context: ["memory"],
              services: ["workspace"],
              mcpServers: ["local"],
            },
          },
        },
        plugins: {
          "example-plugin": { description: " Example ", enabled: true, mode: "ON" },
        },
        pluginQuickSettingsCatalog: [{ pluginId: "example-plugin", settings: [] }],
        enabledModels: [{ alias: "coder", model: "model-v1" }],
        defaultModelAlias: "coder",
        toolNameBindings: {},
      }),
    });
    const connection = useApiConnection({ userId: ref("admin") });
    connection.connectCode.value = "connect-code";

    await expect(connection.connectBackend({ silent: true })).resolves.toBe(true);

    expect(connection.scenarioConfig.value).toEqual({
      default: "programming",
      definitions: {
        programming: {
          name: "编程",
          description: "编程场景",
          model: "coder",
          tools: ["help"],
          context: ["memory"],
          services: ["workspace"],
          mcpServers: ["local"],
        },
      },
      plugins: {
        "example-plugin": { description: "Example", enabled: true, mode: "on" },
      },
      pluginQuickSettingsCatalog: [{ pluginId: "example-plugin", settings: [] }],
      enabledModels: [expect.objectContaining({ alias: "coder", model: "model-v1" })],
      defaultModelAlias: "coder",
    });
  });
});
