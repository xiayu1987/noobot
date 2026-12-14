/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, h } from "vue";
import { flushPromises, mount } from "@vue/test-utils";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ConnectorManager from "../../../../src/modules/connectors/components/ConnectorManager.vue";
import { SSH_DEFINITION } from "../../../../../../connector-instances/src/definitions.js";
import { createElementPlusMountOptions } from "../../fixtures/elementPlusStubs.js";

const { confirm } = vi.hoisted(() => ({ confirm: vi.fn() }));

vi.mock("element-plus", async (importOriginal) => ({
  ...(await importOriginal()),
  ElMessage: { error: vi.fn() },
  ElMessageBox: { confirm },
}));

vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));

const ButtonStub = defineComponent({
  name: "ElButton",
  inheritAttrs: false,
  setup(_props, { attrs, slots }) {
    return () => h("button", attrs, slots.default?.());
  },
});

function jsonResponse(payload, { ok = true } = {}) {
  return { ok, json: async () => payload };
}

describe("ConnectorManager", () => {
  it("observes connections added from another view when the catalog starts empty", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let items = [];
    const fetcher = vi.fn(async (url) =>
      jsonResponse(
        url.endsWith("/catalog") ? { ok: true, catalog: [] } : { ok: true, connectors: items },
      ),
    );
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions(),
    });
    try {
      await flushPromises();
      items = [
        {
          connectorId: "external",
          name: "external",
          type: "desktop",
          subType: "rdp",
          status: "connected",
        },
      ];
      await vi.advanceTimersByTimeAsync(5000);
      await flushPromises();
      expect(wrapper.findAll(".connector-row")).toHaveLength(1);
      expect(wrapper.emitted("changed")).toHaveLength(1);
      expect(fetcher.mock.calls.filter(([url]) => !url.endsWith("/catalog"))).toHaveLength(2);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  beforeEach(() => {
    confirm.mockReset();
    confirm.mockResolvedValue("confirm");
  });

  it("renders SSH secrets and submits multiline private keys without trimming", async () => {
    const InputStub = defineComponent({
      props: ["modelValue", "type", "showPassword"],
      emits: ["update:modelValue"],
      setup(props, { emit }) {
        return () =>
          h(props.type === "textarea" ? "textarea" : "input", {
            type: props.type,
            value: props.modelValue,
            onInput: (event) => emit("update:modelValue", event.target.value),
          });
      },
    });
    const DrawerStub = defineComponent({
      setup(_props, { slots }) {
        return () => h("aside", [slots.default?.(), slots.footer?.()]);
      },
    });
    const fetcher = vi.fn(async (url, options = {}) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [SSH_DEFINITION] });
      if (options.method === "POST")
        return jsonResponse({ ok: true, connection: { connected: true } });
      return jsonResponse({ ok: true, connectors: [] });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({
        ElInput: InputStub,
        "el-input": InputStub,
        ElButton: ButtonStub,
        "el-button": ButtonStub,
        ElDrawer: DrawerStub,
        "el-drawer": DrawerStub,
      }),
    });
    await flushPromises();
    await wrapper.get('button[title="connectors.add"]').trigger("click");
    const privateKey =
      "-----BEGIN OPENSSH PRIVATE KEY-----\nsynthetic-key\n-----END OPENSSH PRIVATE KEY-----\n";
    const passphrase = " key passphrase ";
    const fields = wrapper.findAll("el-form-item");
    const field = (name) =>
      fields.find((item) => item.attributes("label") === `connectors.fields.${name}`);
    await field("privateKey").get("textarea").setValue(privateKey);
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "common.cancel")
      .trigger("click");
    await wrapper.get('button[title="connectors.add"]').trigger("click");
    expect(wrapper.get("textarea").element.value).toBe("");
    await field("host").get("input").setValue("localhost");
    await field("username").get("input").setValue("test-user");
    await field("privateKey").get("textarea").setValue(privateKey);
    expect(field("passphrase").get("input").attributes("type")).toBe("password");
    expect(field("password").get("input").attributes("type")).toBe("password");
    await field("passphrase").get("input").setValue(passphrase);
    await wrapper
      .findAll("button")
      .find((button) => button.text() === "connectors.connect")
      .trigger("click");
    await flushPromises();
    const [, options] = fetcher.mock.calls.find(([, request]) => request?.method === "POST");
    expect(JSON.parse(options.body)).toMatchObject({
      instanceType: "builtin.terminal.ssh",
      parameters: { host: "localhost", username: "test-user", privateKey, passphrase },
    });
    expect(wrapper.get("textarea").element.value).toBe("");
    await wrapper.get('button[title="connectors.add"]').trigger("click");
    await wrapper.get("textarea").setValue(privateKey);
    await wrapper.setProps({ connected: false });
    await wrapper.setProps({ connected: true });
    await flushPromises();
    await wrapper.get('button[title="connectors.add"]').trigger("click");
    expect(wrapper.get("textarea").element.value).toBe("");
    wrapper.unmount();
  });

  it("keeps the desktop online and shows pending SSH trust after cancellation", async () => {
    const connector = { connectorId: "con_test", name: "Desktop", status: "disconnected" };
    const certificate = {
      kind: "ssh",
      host: "desktop",
      port: 22,
      fingerprint: "SHA256:example",
      expires: "2030",
    };
    confirm.mockRejectedValueOnce("cancel");
    const fetcher = vi.fn(async (url, request) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      if (url.endsWith("/connect")) {
        if (request?.body && JSON.parse(request.body).trust !== "retry") {
          expect(JSON.parse(request.body)).toEqual({ trust: certificate });
          delete connector.pendingTrustKind;
          return jsonResponse({ ok: true, connection: { connected: true, connector } });
        }
        Object.assign(connector, { status: "connected", pendingTrustKind: "ssh" });
        return jsonResponse({ ok: true, connection: { connected: true, connector, certificate } });
      }
      return jsonResponse({ ok: true, connectors: [connector] });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      await wrapper.get('[title="connectors.connect"]').trigger("click");
      await flushPromises();
      expect(wrapper.get(".manager-count").text()).toBe("1");
      expect(wrapper.get('[role="alert"]').text()).toBe("connectors.sshPending");
      expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/connect"))).toHaveLength(1);
      await wrapper.get('[title="connectors.retryTrust"]').trigger("click");
      await flushPromises();
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(
        fetcher.mock.calls.some(
          ([, options]) => options?.body === JSON.stringify({ trust: "retry" }),
        ),
      ).toBe(true);
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.get(".manager-count").text()).toBe("1");
      expect(fetcher.mock.calls.some(([url]) => url.endsWith("/disconnect"))).toBe(false);
    } finally {
      wrapper.unmount();
    }
  });

  it("shows the certificate fingerprint and does not retry when dismissed", async () => {
    const connector = { connectorId: "con_test", name: "Desktop", status: "disconnected" };
    const certificate = {
      kind: "tls",
      host: "test.local",
      port: 3389,
      fingerprint: "AB:CD",
      serverName: "test.local",
      expires: "2027",
    };
    confirm.mockRejectedValueOnce("cancel");
    const fetcher = vi.fn(async (url) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      if (url.endsWith("/connect"))
        return jsonResponse({ ok: true, connection: { connected: false, connector, certificate } });
      return jsonResponse({ ok: true, connectors: [connector] });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      await wrapper.get('[title="connectors.connect"]').trigger("click");
      await flushPromises();
      expect(confirm.mock.calls[0][0]).toContain(certificate.fingerprint);
      expect(fetcher.mock.calls.filter(([url]) => url.endsWith("/connect"))).toHaveLength(1);
      expect(wrapper.get('[role="alert"]').text()).toContain("connectors.trustCertificate");
    } finally {
      wrapper.unmount();
    }
  });

  it("retries only the confirmed certificate and displays the retry error after refresh", async () => {
    const connector = { connectorId: "con_test", name: "Desktop", status: "error" };
    const certificate = {
      kind: "tls",
      host: "test.local",
      port: 3389,
      fingerprint: "AB:CD",
      serverName: "test.local",
      expires: "2027",
    };
    const ssh = {
      kind: "ssh",
      host: "test.local",
      port: 22,
      fingerprint: "SHA256:example",
      expires: "2027",
    };
    const requests = [];
    const fetcher = vi.fn(async (url, options) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      if (!url.endsWith("/connect")) return jsonResponse({ ok: true, connectors: [connector] });
      requests.push([url, options.body]);
      const connection =
        requests.length === 1
          ? { connected: false, connector, certificate }
          : requests.length === 2
            ? { connected: true, connector, certificate: ssh }
            : {
                connected: false,
                connector: { ...connector, statusMessage: "RDP delegation failed" },
              };
      return jsonResponse({ ok: true, connection });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      await wrapper.get('[title="connectors.connect"]').trigger("click");
      await flushPromises();
      const url = "/api/internal/connectors/admin/con_test/connect";
      expect(requests).toEqual([
        [url, undefined],
        [url, JSON.stringify({ trust: certificate })],
        [url, JSON.stringify({ trust: ssh })],
      ]);
      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm.mock.calls[1][0]).toContain(ssh.fingerprint);
      expect(confirm.mock.calls[1][0]).not.toContain("undefined");
      expect(wrapper.get('[role="alert"]').text()).toBe("RDP delegation failed");
    } finally {
      wrapper.unmount();
    }
  });

  it("keeps the connection failure visible after refresh and clears it on retry", async () => {
    const connector = { connectorId: "con_test", name: "Desktop", status: "disconnected" };
    let attempts = 0;
    const fetcher = vi.fn(async (url) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      if (url.endsWith("/connect")) {
        const connected = ++attempts > 1;
        if (connected) connector.status = "connected";
        return jsonResponse({
          ok: true,
          connection: {
            connected,
            connector: {
              ...connector,
              statusMessage: connected ? "" : "RDP first-frame timeout",
            },
          },
        });
      }
      return jsonResponse({ ok: true, connectors: [{ ...connector }] });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      await wrapper.get('[title="connectors.connect"]').trigger("click");
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toBe("RDP first-frame timeout");
      await wrapper.get('[title="connectors.connect"]').trigger("click");
      await flushPromises();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
      expect(wrapper.find(".connector-status-icon.is-connected").exists()).toBe(true);
    } finally {
      wrapper.unmount();
    }
  });

  it.each(["catalog", "list"])("recovers failed %s only from its own response", async (failure) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let offline = true;
    const fetcher = vi.fn(async (url) => {
      const catalog = url.endsWith("/catalog");
      if (offline && catalog === (failure === "catalog")) throw new Error("unavailable");
      return jsonResponse(catalog ? { ok: true, catalog: [] } : { ok: true, connectors: [] });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      expect(wrapper.get('[role="alert"]').text()).toBe("unavailable");
      offline = false;
      await vi.advanceTimersByTimeAsync(6000);
      if (failure === "catalog") {
        expect(wrapper.get('[role="alert"]').text()).toBe("unavailable");
        expect(fetcher).toHaveBeenCalledTimes(2);
        await wrapper.get('[title="common.refresh"]').trigger("click");
      }
      await flushPromises();
      expect(wrapper.find('[role="alert"]').exists()).toBe(false);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("resumes status checks after a failed poll and reports desktop disconnect", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let requests = 0;
    const fetcher = vi.fn(async (url) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      requests += 1;
      if (requests === 2) throw new Error("offline");
      const status = requests === 1 ? "connected" : "disconnected";
      return jsonResponse({
        ok: true,
        connectors: [
          { connectorId: "con_test", name: "test", type: "desktop", subType: "rdp", status },
        ],
      });
    });
    const wrapper = mount(ConnectorManager, {
      props: { userId: "admin", connected: true, fetcher },
      global: createElementPlusMountOptions({ ElButton: ButtonStub }),
    });
    try {
      await flushPromises();
      expect(wrapper.find(".connector-status-icon.is-connected").exists()).toBe(true);
      expect(wrapper.get(".manager-count").text()).toBe("1");
      await vi.advanceTimersByTimeAsync(5000);
      expect(wrapper.find(".connector-status-icon.is-connected").exists()).toBe(false);
      expect(wrapper.find(".manager-count").exists()).toBe(false);
      expect(wrapper.get('[role="alert"]').text()).toBe("offline");
      await vi.advanceTimersByTimeAsync(5000);
      expect(requests).toBe(3);
      expect(wrapper.get(".manager-count").text()).toBe("0");
      expect(wrapper.find(".connector-status-icon.is-disconnected").exists()).toBe(true);
      expect(wrapper.emitted("changed")).toHaveLength(1);
    } finally {
      wrapper.unmount();
      vi.useRealTimers();
    }
  });

  it("replaces the visible list from the authoritative delete response", async () => {
    const initialConnectors = [
      {
        connectorId: "con_delete",
        name: "PBE delete target",
        type: "database",
        subType: "mysql",
        status: "disconnected",
      },
      {
        connectorId: "con_keep",
        name: "keep target",
        type: "database",
        subType: "mysql",
        status: "connected",
      },
    ];
    const fetcher = vi.fn(async (url, options = {}) => {
      if (url.endsWith("/catalog")) return jsonResponse({ ok: true, catalog: [] });
      if (options.method === "DELETE") {
        return jsonResponse({ ok: true, connectors: [initialConnectors[1]] });
      }
      return jsonResponse({ ok: true, connectors: initialConnectors });
    });
    const wrapper = mount(ConnectorManager, {
      props: {
        userId: "admin",
        connected: true,
        fetcher,
      },
      global: {
        ...createElementPlusMountOptions({
          ElButton: ButtonStub,
          "el-button": ButtonStub,
          ElIcon: true,
          "el-icon": true,
          ElTag: true,
          "el-tag": true,
          ElEmpty: true,
          "el-empty": true,
          ElDrawer: true,
          "el-drawer": true,
        }),
      },
    });
    await flushPromises();

    expect(wrapper.findAll(".connector-row")).toHaveLength(2);
    await wrapper
      .findAll(".connector-row")
      .find((row) => row.text().includes("PBE delete target"))
      .find('button[title="common.delete"]')
      .trigger("click");
    await flushPromises();

    expect(wrapper.findAll(".connector-row")).toHaveLength(1);
    expect(wrapper.text()).not.toContain("PBE delete target");
    expect(wrapper.text()).toContain("keep target");
    expect(wrapper.emitted("changed")).toHaveLength(1);
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === "DELETE")).toHaveLength(
      1,
    );
    expect(
      fetcher.mock.calls.filter(([url, options]) => !url.endsWith("/catalog") && !options?.method),
    ).toHaveLength(1);
  });
});
