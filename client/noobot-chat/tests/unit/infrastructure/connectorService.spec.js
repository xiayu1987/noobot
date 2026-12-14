/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { effectScope, ref } from "vue";
import { useConnectorPanel } from "../../../src/modules/composer/composables/useConnectorPanel.js";
import { describe, expect, it, vi } from "vitest";
import {
  createConnectorService,
  subscribeConnectorStatus,
} from "../../../src/infrastructure/api/connectors/connectorService.js";
import { jsonResponse } from "../helpers/jsonResponse.js";

const okResponse = (payload) => jsonResponse({ ok: true, ...payload });

describe("connectorService", () => {
  it("shares one poll per owner and releases it when the last view closes", async () => {
    vi.useFakeTimers();
    const list = vi.fn(async () => okResponse({ connectors: [] }));
    const options = { fetcher: vi.fn(), userId: "alice", list, failed: vi.fn() };
    const receive = vi.fn();
    const first = subscribeConnectorStatus({ ...options, receive });
    const second = subscribeConnectorStatus({ ...options, receive });
    try {
      await vi.advanceTimersByTimeAsync(5000);
      expect(list).toHaveBeenCalledTimes(1);
      expect(receive).toHaveBeenCalledTimes(2);
      first();
      second();
      await vi.advanceTimersByTimeAsync(5000);
      expect(list).toHaveBeenCalledTimes(1);
    } finally {
      first();
      second();
      vi.useRealTimers();
    }
  });

  it("invalidates pending reads and queued writes across owner changes", async () => {
    const userId = ref("alice");
    const read = Promise.withResolvers();
    const put = vi.fn();
    const service = createConnectorService({
      userId,
      ensureConnected: () => true,
      authFetch: vi.fn(),
      listUserConnectorsApi: vi.fn(),
      getSessionConnectorsApi: () => read.promise,
      putSessionConnectorSelectionApi: put,
    });
    const session = { sessionId: "s" };
    const refresh = service.refreshSessionConnectors({ sessionId: "s", sessions: [session] });
    const write = service.updateSessionSelectedConnectors({
      activeSession: session,
      selectedConnectorIds: [],
    });
    await Promise.resolve();
    userId.value = "bob";
    expect(service.waitForSessionConnectorState("s")).toBeUndefined();
    userId.value = "alice";
    read.resolve(okResponse({ connectors: [], selectedConnectorIds: [] }));
    for (const result of await Promise.allSettled([refresh, write])) {
      expect(result.status).toBe("rejected");
      expect(result.reason.name).toBe("AbortError");
    }
    expect(put).not.toHaveBeenCalled();
    expect(session.connectorPanelState).toBeUndefined();
  });

  it("executes the next queued refresh after rejection", async () => {
    const list = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(okResponse({ connectors: [] }));
    const service = createConnectorService({
      userId: ref("alice"),
      ensureConnected: () => true,
      listUserConnectorsApi: list,
      authFetch: vi.fn(),
      getSessionConnectorsApi: vi.fn(),
      putSessionConnectorSelectionApi: vi.fn(),
    });
    const options = { sessionId: "s", sessions: [{ sessionId: "s", isLocal: true }] };
    const results = await Promise.allSettled([
      service.refreshSessionConnectors(options),
      service.refreshSessionConnectors(options),
    ]);
    expect(results.map((result) => result.status)).toEqual(["rejected", "fulfilled"]);
    expect(list).toHaveBeenCalledTimes(2);
  });
  it("observes external connections from an unselected offline catalog", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const scope = effectScope();
    const selectedConnectorIds = [];
    const connectors = (status) => [{ connectorId: "con_rdp", status }];
    const activeSession = ref({
      sessionId: "test",
      connectorPanelState: {
        selectedConnectorIds,
        connectors: connectors("disconnected"),
      },
    });
    const listUserConnectorsApi = vi
      .fn()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce(okResponse({ connectors: connectors("disconnected") }))
      .mockResolvedValueOnce(okResponse({ connectors: connectors("connected") }));
    try {
      scope.run(() =>
        useConnectorPanel({
          connected: ref(true),
          activeSession,
          userId: ref("alice"),
          sessions: ref([activeSession.value]),
          listUserConnectorsApi,
          ensureConnected: () => true,
          getSessionConnectorsApi: vi.fn(),
          putSessionConnectorSelectionApi: vi.fn(),
          authFetch: vi.fn(),
        }),
      );
      await vi.advanceTimersByTimeAsync(5000);
      expect(activeSession.value.connectorPanelState).toEqual({
        selectedConnectorIds,
        connectors: [],
        catalogError: "offline",
      });
      for (const status of ["disconnected", "connected"]) {
        await vi.advanceTimersByTimeAsync(5000);
        expect(activeSession.value.connectorPanelState).toEqual({
          selectedConnectorIds,
          connectors: connectors(status),
        });
      }
    } finally {
      scope.stop();
      vi.useRealTimers();
    }
  });

  it("preserves the child session view when the catalog or selection is missing", async () => {
    const previous = { connectors: [{ connectorId: "con_db" }], selectedConnectorIds: ["con_db"] };
    const session = { sessionId: "child", connectorPanelState: previous };
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      authFetch: vi.fn(),
      userId: ref("alice"),
      getSessionConnectorsApi: vi
        .fn()
        .mockResolvedValueOnce(okResponse({ selectedConnectorIds: [] }))
        .mockResolvedValueOnce(okResponse({ connectors: [] })),
      putSessionConnectorSelectionApi: vi.fn(async () => okResponse({})),
    });
    const refresh = () =>
      service.refreshSessionConnectors({ sessionId: "child", sessions: [session] });
    await expect(refresh()).rejects.toThrow(/catalog/);
    await expect(refresh()).rejects.toThrow(/selectedConnectorIds/);
    await expect(
      service.updateSessionSelectedConnectors({ activeSession: session, selectedConnectorIds: [] }),
    ).rejects.toThrow(/selectedConnectorIds/);
    expect(session.connectorPanelState).toBe(previous);
  });

  it.each([true, false])(
    "keeps catalog failures until a real refresh (local=%s)",
    async (isLocal) => {
      const session = {
        sessionId: "s",
        isLocal,
        connectorPanelState: {
          catalogError: "offline",
          connectors: [],
          selectedConnectorIds: ["con"],
        },
      };
      const list = vi.fn(async () => okResponse({ connectors: [], selectedConnectorIds: [] }));
      let online = false;
      const service = createConnectorService({
        userId: ref("alice"),
        ensureConnected: () => online,
        authFetch: vi.fn(),
        listUserConnectorsApi: list,
        getSessionConnectorsApi: list,
        putSessionConnectorSelectionApi: vi.fn(async () =>
          okResponse({ selectedConnectorIds: [] }),
        ),
      });
      const refresh = () =>
        service.refreshSessionConnectorsAsync({ sessionId: "s", sessions: [session] });
      expect(await refresh()).toBe(false);
      expect(list).not.toHaveBeenCalled();
      online = true;
      await service.updateSessionSelectedConnectors({
        activeSession: session,
        selectedConnectorIds: [],
      });
      expect(session.connectorPanelState.catalogError).toBe("offline");
      expect(await refresh()).toBe(true);
      expect(session.connectorPanelState).toEqual({ connectors: [], selectedConnectorIds: [] });
    },
  );

  it("renders background refresh failures and recovers without an unhandled rejection", async () => {
    const session = {
      sessionId: "s",
      connectorPanelState: { connectors: [{ connectorId: "con" }], selectedConnectorIds: ["con"] },
    };
    const service = createConnectorService({
      userId: ref("alice"),
      ensureConnected: () => true,
      authFetch: vi.fn(),
      listUserConnectorsApi: vi.fn(),
      getSessionConnectorsApi: vi
        .fn()
        .mockRejectedValueOnce(new Error("offline"))
        .mockResolvedValueOnce(okResponse({ connectors: [], selectedConnectorIds: ["con"] })),
      putSessionConnectorSelectionApi: vi.fn(),
    });
    const options = { sessionId: "s", sessions: [session] };
    await expect(service.refreshSessionConnectorsAsync(options)).resolves.toBe(false);
    expect(session.connectorPanelState).toEqual({
      connectors: [],
      selectedConnectorIds: ["con"],
      catalogError: "offline",
    });
    await expect(service.refreshSessionConnectorsAsync(options)).resolves.toBe(true);
    expect(session.connectorPanelState).toEqual({ connectors: [], selectedConnectorIds: ["con"] });
  });

  it("renders a queued failure after a prior refresh replaced the panel", async () => {
    const session = {
      sessionId: "s",
      connectorPanelState: { connectors: [], selectedConnectorIds: [] },
    };
    const service = createConnectorService({
      userId: ref("alice"),
      ensureConnected: () => true,
      authFetch: vi.fn(),
      listUserConnectorsApi: vi.fn(),
      getSessionConnectorsApi: vi
        .fn()
        .mockResolvedValueOnce(
          okResponse({ connectors: [{ connectorId: "con" }], selectedConnectorIds: ["con"] }),
        )
        .mockRejectedValueOnce(new Error("queued failure"))
        .mockResolvedValueOnce(okResponse({ connectors: [], selectedConnectorIds: ["con"] })),
      putSessionConnectorSelectionApi: vi.fn(),
    });
    const options = { sessionId: "s", sessions: [session] };
    await Promise.all([
      service.refreshSessionConnectorsAsync(options),
      service.refreshSessionConnectorsAsync(options),
    ]);
    expect(session.connectorPanelState).toEqual({
      connectors: [],
      selectedConnectorIds: ["con"],
      catalogError: "queued failure",
    });
    await service.refreshSessionConnectorsAsync(options);
    expect(session.connectorPanelState).toEqual({ connectors: [], selectedConnectorIds: ["con"] });
  });

  it("does not render a cancelled owner's background failure in a new owner's panel", async () => {
    const userId = ref("alice");
    const read = Promise.withResolvers();
    const panel = { connectors: [], selectedConnectorIds: [] };
    const session = { sessionId: "s", connectorPanelState: panel };
    const service = createConnectorService({
      userId,
      ensureConnected: () => true,
      authFetch: vi.fn(),
      listUserConnectorsApi: vi.fn(),
      getSessionConnectorsApi: () => read.promise,
      putSessionConnectorSelectionApi: vi.fn(),
    });
    const task = service.refreshSessionConnectorsAsync({ sessionId: "s", sessions: [session] });
    await Promise.resolve();
    userId.value = "bob";
    read.reject(new Error("old owner"));
    await expect(task).resolves.toBe(false);
    expect(session.connectorPanelState).toBe(panel);
  });

  it("hydrates public connectors and the root Session selection", async () => {
    const session = { sessionId: "session-1" };
    const getSessionConnectorsApi = vi.fn(async () =>
      okResponse({
        sessionId: "session-1",
        connectors: [
          {
            connectorId: "con_db",
            name: "database",
            type: "database",
            subType: "postgres",
            status: "connected",
          },
        ],
        selectedConnectorIds: ["con_db"],
      }),
    );
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      getSessionConnectorsApi,
      putSessionConnectorSelectionApi: vi.fn(),
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    await service.refreshSessionConnectors({ sessionId: "session-1", sessions: [session] });

    expect(session.connectorPanelState).toEqual({
      connectors: [
        {
          connectorId: "con_db",
          name: "database",
          type: "database",
          subType: "postgres",
          status: "connected",
        },
      ],
      selectedConnectorIds: ["con_db"],
    });
  });

  it("writes only normalized connector ids to the Session selection endpoint", async () => {
    const putSessionConnectorSelectionApi = vi.fn(async () =>
      okResponse({
        selectedConnectorIds: ["con_db", "con_mail"],
      }),
    );
    const activeSession = {
      sessionId: "session-1",
      connectorPanelState: { connectors: [] },
    };
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      getSessionConnectorsApi: vi.fn(),
      putSessionConnectorSelectionApi,
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    await service.updateSessionSelectedConnectors({
      activeSession,
      selectedConnectorIds: ["con_db", "con_db", "con_mail"],
    });

    expect(putSessionConnectorSelectionApi).toHaveBeenCalledWith(
      {
        userId: "alice",
        sessionId: "session-1",
        selectedConnectorIds: ["con_db", "con_mail"],
      },
      { fetcher: expect.any(Function) },
    );
    expect(activeSession.connectorPanelState.selectedConnectorIds).toEqual(["con_db", "con_mail"]);
  });

  it("keeps a new Session selection as an explicit local creation draft", async () => {
    const putSessionConnectorSelectionApi = vi.fn();
    const activeSession = {
      sessionId: "local-1",
      isLocal: true,
      connectorPanelState: { connectors: [{ connectorId: "con_db" }] },
    };
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      getSessionConnectorsApi: vi.fn(),
      putSessionConnectorSelectionApi,
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    await expect(
      service.updateSessionSelectedConnectors({
        activeSession,
        selectedConnectorIds: ["con_db", "con_db"],
      }),
    ).resolves.toBe(true);

    expect(putSessionConnectorSelectionApi).not.toHaveBeenCalled();
    expect(activeSession.connectorPanelState).toMatchObject({
      selectedConnectorIds: ["con_db"],
    });
  });

  it("refreshes a new Session from the user catalog without replacing its local selection", async () => {
    let releaseCatalog;
    const listUserConnectorsApi = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseCatalog = () =>
            resolve(
              okResponse({
                connectors: [{ connectorId: "con_db", status: "connected" }],
              }),
            );
        }),
    );
    const activeSession = {
      sessionId: "local-1",
      isLocal: true,
      connectorPanelState: { connectors: [], selectedConnectorIds: [] },
    };
    const service = createConnectorService({
      ensureConnected: () => true,
      listUserConnectorsApi,
      getSessionConnectorsApi: vi.fn(),
      putSessionConnectorSelectionApi: vi.fn(),
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    const refresh = service.refreshSessionConnectors({
      sessionId: "local-1",
      sessions: [activeSession],
    });
    await vi.waitFor(() => expect(listUserConnectorsApi).toHaveBeenCalledOnce());
    await service.updateSessionSelectedConnectors({
      activeSession,
      selectedConnectorIds: ["con_db"],
    });
    releaseCatalog();
    await refresh;

    expect(listUserConnectorsApi).toHaveBeenCalledWith({
      userId: "alice",
      fetcher: expect.any(Function),
    });
    expect(activeSession.connectorPanelState).toMatchObject({
      connectors: [{ connectorId: "con_db", status: "connected" }],
      selectedConnectorIds: ["con_db"],
    });
  });

  it("exposes the authoritative selection write as a send barrier", async () => {
    let releaseSelection;
    const putSessionConnectorSelectionApi = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseSelection = () => resolve(okResponse({ selectedConnectorIds: ["con_db"] }));
        }),
    );
    const activeSession = {
      sessionId: "session-1",
      connectorPanelState: { connectors: [{ connectorId: "con_db" }] },
    };
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      getSessionConnectorsApi: vi.fn(),
      putSessionConnectorSelectionApi,
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    const update = service.updateSessionSelectedConnectors({
      activeSession,
      selectedConnectorIds: ["con_db"],
    });
    let barrierSettled = false;
    const barrier = service.waitForSessionConnectorState("session-1").then(() => {
      barrierSettled = true;
    });
    await vi.waitFor(() => expect(putSessionConnectorSelectionApi).toHaveBeenCalledOnce());
    expect(barrierSettled).toBe(false);

    releaseSelection();
    await Promise.all([update, barrier]);
    expect(activeSession.connectorPanelState.selectedConnectorIds).toEqual(["con_db"]);
  });

  it("serializes persisted Session refresh and selection writes", async () => {
    let releaseRefresh;
    const getSessionConnectorsApi = vi.fn(
      () =>
        new Promise((resolve) => {
          releaseRefresh = () =>
            resolve(
              okResponse({ sessionId: "session-1", connectors: [], selectedConnectorIds: [] }),
            );
        }),
    );
    const putSessionConnectorSelectionApi = vi.fn(async () =>
      okResponse({ selectedConnectorIds: ["con_db"] }),
    );
    const activeSession = {
      sessionId: "session-1",
      isLocal: false,
      connectorPanelState: { connectors: [{ connectorId: "con_db" }] },
    };
    const service = createConnectorService({
      listUserConnectorsApi: vi.fn(),
      ensureConnected: () => true,
      getSessionConnectorsApi,
      putSessionConnectorSelectionApi,
      userId: ref("alice"),
      authFetch: vi.fn(),
    });

    const refresh = service.refreshSessionConnectors({
      sessionId: "session-1",
      sessions: [activeSession],
    });
    await vi.waitFor(() => expect(getSessionConnectorsApi).toHaveBeenCalledOnce());
    const update = service.updateSessionSelectedConnectors({
      activeSession,
      selectedConnectorIds: ["con_db"],
    });
    expect(putSessionConnectorSelectionApi).not.toHaveBeenCalled();

    releaseRefresh();
    await Promise.all([refresh, update]);
    expect(putSessionConnectorSelectionApi).toHaveBeenCalledOnce();
    expect(activeSession.connectorPanelState.selectedConnectorIds).toEqual(["con_db"]);
  });
});
