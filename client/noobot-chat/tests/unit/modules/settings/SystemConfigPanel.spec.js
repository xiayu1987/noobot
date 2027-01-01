/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, reactive } from "vue";
import { flushPromises, mount, shallowMount } from "@vue/test-utils";
import { ElAlert } from "element-plus";
import SystemConfigPanel from "../../../../src/modules/settings/panels/SystemConfigPanel.vue";
import ConfigParamsPanel from "../../../../src/modules/settings/panels/ConfigParamsPanel.vue";
import ConfigDocumentForm from "../../../../src/modules/settings/components/ConfigDocumentForm.vue";
import {
  CONFIG_DOCUMENT_SCOPE,
  CONFIG_STRUCTURE,
  diagnoseConfigDocument,
  isConfigNodeEditable,
} from "@noobot/agent-config-protocol";
import {
  buildConfigNavTree,
  indexConfigIssues,
  findConfigNavTrail,
  ensureConfigNavContainer,
  resolveConfigNavContainer,
} from "../../../../src/modules/settings/state/configNavigation.js";
import { buildConfigDocumentForSave } from "../../../../src/modules/settings/state/configDocumentState.js";
import { translateMessageKey } from "../../../../src/shared/i18n/messageCatalog.js";

const message = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../../../src/shared/i18n/useLocale.js", () => ({
  useLocale: () => ({ translate: (key) => key }),
}));
vi.mock("element-plus", async (importOriginal) => ({
  ...(await importOriginal()),
  ElMessage: message,
}));
const snapshot = {
  ok: true,
  document: { workspace_root: "/workspace", extension: { preserved: true } },
  version: "v1",
  filePath: "/app/global.config.json",
  declarations: { toolBindings: { toolIds: ["nb_read_file", "write_file"], bindings: {} } },
};
const response = (data, ok = true) => ({ ok, json: async () => structuredClone(data) });
let wrapper;
afterEach(() => {
  wrapper?.unmount();
  vi.clearAllMocks();
});
async function setup(fetcher, active = true) {
  wrapper = shallowMount(SystemConfigPanel, {
    props: { fetcher, active, connected: true },
    global: { stubs: { ElButton: true } },
  });
  await flushPromises();
  return wrapper.findComponent(ConfigDocumentForm);
}

describe("system configuration", () => {
  it("separates notices from actionable diagnostics and clears resolved issues", async () => {
    const document = reactive({
      default_provider: "retired",
      tools: { bindings: { read_file: { bindingName: "bad.name" } } },
    });
    const scope = CONFIG_DOCUMENT_SCOPE.GLOBAL;
    const activePath = "workspace_root";
    const slot = { template: "<div><slot /></div>" };
    wrapper = mount(ConfigDocumentForm, {
      props: { document, scope, activePath, notice: "Restart required" },
      global: {
        components: { ElAlert },
        stubs: {
          transition: false,
          SettingsTreeWorkspace: { template: '<div><slot name="editor-right"/><slot /></div>' },
          SettingsActionGroup: true,
          ElTooltip: slot,
          ElIcon: slot,
          ElButton: slot,
          ElScrollbar: slot,
          ElBreadcrumb: true,
          ElBreadcrumbItem: true,
          BaseModelPicker: true,
          ElTag: true,
          ElCheckbox: true,
          ElInputNumber: true,
          ElSelect: true,
          ElOption: true,
          ElSwitch: true,
          ElInput: true,
          ConfigValueEditor: true,
        },
      },
    });
    expect(wrapper.get('[role="status"]').attributes("aria-label")).toBe("Restart required");
    expect(wrapper.find('.section-body [role="alert"]').exists()).toBe(false);
    expect(wrapper.findAll(".config-issue")).toHaveLength(0);
    await wrapper.get(".issue-toggle").trigger("click");
    const issues = wrapper.findAll(".config-issue");
    expect(issues).toHaveLength(2);
    expect(issues[0].text()).toContain("retired");
    expect(issues[0].text()).toContain("default_provider");
    expect(issues[1].text()).toContain("configDiagnostics.INVALID_TOOL_BINDING_CONFIG");
    expect(issues[1].findAll("code")).toHaveLength(1);
    await issues[0].trigger("click");
    expect(wrapper.emitted("select-path").at(-1)).toEqual(["default_provider"]);
    await wrapper.setProps({ activePath: "default_provider" });
    expect(wrapper.findAll('.config-field [role="alert"]')).toHaveLength(1);
    expect(wrapper.get(".field-issue").text()).toContain("retired");
    const providerEditor = wrapper.getComponent({ name: "ConfigSectionEditor" });
    await wrapper.setProps({
      scope: CONFIG_DOCUMENT_SCOPE.USER,
      declarations: {},
      activePath: "tools/bindings/read_file",
    });
    expect(wrapper.get(".field-issue").text()).toContain("INVALID_TOOL_BINDING_CONFIG");
    expect(wrapper.findAll('.section-body [role="alert"]')).toHaveLength(1);
    expect(providerEditor.exists()).toBe(false);
    const binding = wrapper.getComponent({ name: "ConfigSectionEditor" }).props("container");
    binding.bindingName = "read_file";
    await nextTick();
    expect(wrapper.find(".field-issue").exists()).toBe(false);
    await wrapper.get(".issue-toggle").trigger("click");
    expect(wrapper.findAll(".config-issue")).toHaveLength(1);
    expect(wrapper.get(".config-issue").text()).toContain("retired");
    await wrapper.setProps({
      declarations: { providers: { retired: { model: "restored", used_for_conversation: true } } },
    });
    expect(wrapper.find(".issue-toggle").exists()).toBe(false);
    expect(document.default_provider).toBe("retired");
    expect(wrapper.find(".config-issue, .field-issue").exists()).toBe(false);
    expect(wrapper.find('[role="status"]').exists()).toBe(true);
    const draft = {};
    const activeSection = "multimodal/parsing/default_models";
    await wrapper.setProps({ document: draft, scope, activePath: activeSection });
    expect(draft).toEqual({});
    const editor = wrapper.getComponent({ name: "ConfigSectionEditor" });
    editor.props("container").audio = "chosen";
    expect(draft).toEqual({ multimodal: { parsing: { default_models: { audio: "chosen" } } } });
  });

  it("counts ancestors and preserves dotted IDs and scalar collection keys", () => {
    const tree = buildConfigNavTree(
      {
        scenarios: { definitions: { a: {}, "a.b": {} } },
        plugins: { harness: { stepModels: { "x.y": "missing" } } },
        tools: { bindings: { read_file: {} } },
      },
      CONFIG_DOCUMENT_SCOPE.GLOBAL,
    );
    const { counts, entries } = indexConfigIssues(
      tree,
      [
        ["scenarios", "definitions", "a.b", "model"],
        ["plugins", "harness", "stepModels", "x.y"],
        ["tools", "bindings", "read_file", "bindingName"],
        ["multimodal", "parsing", "default_models", "audio"],
        ["multimodal", "parsing", "default_models", "video"],
      ].map((segments) => ({ segments })),
    );
    expect(entries[0]).toMatchObject({ section: "scenarios/definitions/a.b", field: "model" });
    expect(entries[1]).toMatchObject({ section: "plugins/harness/stepModels", field: "x.y" });
    expect(entries[2]).toMatchObject({ section: "tools/bindings/read_file", field: "bindingName" });
    expect(counts.get("multimodal")).toBe(2);
    expect(counts.get("multimodal/parsing/default_models")).toBe(2);
    expect(counts.has("scenarios/definitions/a")).toBe(false);
  });

  it("only targets scalar rows present in the editable collection", () => {
    const stepModels = { active: "missing" };
    const document = { plugins: { harness: { stepModels } } };
    const issues = [{ segments: ["plugins", "harness", "stepModels", "active"] }];
    const locate = () =>
      indexConfigIssues(buildConfigNavTree(document, CONFIG_DOCUMENT_SCOPE.GLOBAL), issues)
        .entries[0];
    expect(locate().field).toBe("active");
    delete stepModels.active;
    expect(locate()).toMatchObject({ section: "plugins/harness/stepModels", field: null });
  });

  it("routes escaped binding IDs to their own draft and rechecks only remaining issues", () => {
    const bindings = { "a/b": { bindingName: "bad.name" }, "a~1b": {} };
    const document = { tools: { bindings } };
    const tree = buildConfigNavTree(document, CONFIG_DOCUMENT_SCOPE.GLOBAL);
    const { entries } = indexConfigIssues(tree, diagnoseConfigDocument(document));
    expect(entries.map(({ section }) => section)).toEqual([
      "tools/bindings/a~1b",
      "tools/bindings/a~01b",
    ]);
    const trail = findConfigNavTrail(tree, entries[0].section);
    const draft = resolveConfigNavContainer(document, trail);
    expect(draft).toBe(bindings["a/b"]);
    draft.bindingName = "valid_name";
    expect(diagnoseConfigDocument(document).map(({ segments }) => segments)).toEqual([
      ["tools", "bindings", "a~1b"],
    ]);
  });

  it("distinguishes a binding field from a tool ID with the same display path", () => {
    const bindings = { a: { bindingName: "bad.name" }, "a.bindingName": {} };
    const document = { tools: { bindings } };
    const tree = buildConfigNavTree(document, CONFIG_DOCUMENT_SCOPE.GLOBAL);
    const { entries } = indexConfigIssues(tree, diagnoseConfigDocument(document));
    expect(entries[0].path).toBe(entries[1].path);
    expect(entries[0].id).not.toBe(entries[1].id);
    expect(entries[0]).toMatchObject({ section: "tools/bindings/a", field: "bindingName" });
    expect(entries[1]).toMatchObject({ section: "tools/bindings/a.bindingName", field: null });
  });

  it("loads on activation and saves the complete global document with version and tool catalog", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockResolvedValueOnce(response({ ...snapshot, version: "v2", restartRequired: true }));
    await setup(fetcher, false);
    expect(fetcher).not.toHaveBeenCalled();
    await wrapper.setProps({ active: true });
    await flushPromises();
    const form = wrapper.findComponent(ConfigDocumentForm);
    expect(form.props("scope")).toBe(CONFIG_DOCUMENT_SCOPE.GLOBAL);
    expect(form.props("declarations")).toEqual(snapshot.declarations);
    expect(form.props("notice")).toBe("settings.systemConfigRestartHint");
    form.props("document").workspace_root = "/new-workspace";
    form.vm.$emit("save");
    await flushPromises();
    const input = JSON.parse(fetcher.mock.calls[1][1].body);
    expect(input).toEqual({
      document: { ...snapshot.document, workspace_root: "/new-workspace" },
      version: "v1",
    });
    expect(message.success).toHaveBeenCalledWith("settings.systemConfigSaved");
  });

  it("reports version conflicts without discarding edits", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockResolvedValueOnce(response({ ok: false, errorCode: "GLOBAL_CONFIG_CONFLICT" }, false));
    const form = await setup(fetcher);
    form.props("document").workspace_root = "/edited";
    form.vm.$emit("save");
    await flushPromises();
    expect(message.error).toHaveBeenCalledWith("settings.systemConfigConflict");
    expect(form.props("document").workspace_root).toBe("/edited");
  });

  it("offers an explicit reload after a conflict while retaining edits until reload", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockResolvedValueOnce(response({ ok: false, errorCode: "GLOBAL_CONFIG_CONFLICT" }, false))
      .mockResolvedValueOnce(response({ ...snapshot, version: "v3" }));
    const form = await setup(fetcher);
    form.props("document").workspace_root = "/edited";
    form.vm.$emit("save");
    await flushPromises();
    expect(form.props("document").workspace_root).toBe("/edited");
    expect(wrapper.find('[role="alert"]').exists()).toBe(true);
    wrapper.findComponent({ name: "ElButton" }).vm.$emit("click");
    await flushPromises();
    expect(form.props("document")).toEqual(snapshot.document);
    expect(wrapper.find('[role="alert"]').exists()).toBe(false);
  });

  it("loads invalid bindings for correction rather than making the editor inaccessible", async () => {
    const document = { tools: { bindings: { nb_read_file: { bindingName: "write_file" } } } };
    const form = await setup(vi.fn().mockResolvedValue(response({ ...snapshot, document })));
    expect(form.props("document")).toEqual(document);
    expect(form.props("disabled")).toBe(false);
    form.vm.$emit("save");
    await flushPromises();
    expect(message.error).toHaveBeenCalled();
  });

  it("ignores a load response after deactivation and refuses saving an unloaded document", async () => {
    let resolve;
    const fetcher = vi.fn().mockImplementation(
      () =>
        new Promise((done) => {
          resolve = done;
        }),
    );
    const form = await setup(fetcher);
    form.vm.$emit("save");
    expect(fetcher).toHaveBeenCalledOnce();
    await wrapper.setProps({ active: false });
    resolve(response(snapshot));
    await flushPromises();
    expect(form.props("document")).toEqual({});
    expect(form.props("disabled")).toBe(true);
  });

  it("retains a draft across tab changes and submits its original version", async () => {
    const fetcher = vi.fn().mockResolvedValue(response(snapshot));
    const form = await setup(fetcher);
    form.props("document").workspace_root = "/draft";
    await wrapper.setProps({ active: false });
    expect(form.props("disabled")).toBe(true);
    await wrapper.setProps({ active: true });
    await flushPromises();
    expect(fetcher).toHaveBeenCalledOnce();
    expect(form.props("document").workspace_root).toBe("/draft");
    form.vm.$emit("save");
    await flushPromises();
    expect(JSON.parse(fetcher.mock.calls[1][1].body).version).toBe("v1");
  });

  it("finishes a save across tab changes without starting a stale reload", async () => {
    let finishSave;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          }),
      );
    const form = await setup(fetcher);
    form.vm.$emit("save");
    await wrapper.setProps({ active: false });
    await wrapper.setProps({ active: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
    finishSave(response({ ...snapshot, version: "v2" }));
    await flushPromises();
    expect(form.props("saving")).toBe(false);
    expect(message.success).toHaveBeenCalledOnce();
  });

  it("isolates an in-flight save response after disconnecting and reloading", async () => {
    let finishSave;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          }),
      )
      .mockResolvedValueOnce(
        response({ ...snapshot, version: "v3", document: { workspace_root: "/latest" } }),
      );
    const form = await setup(fetcher);
    form.vm.$emit("save");
    await flushPromises();
    expect(form.props("saving")).toBe(true);
    form.vm.$emit("save");
    expect(fetcher).toHaveBeenCalledTimes(2);
    await wrapper.setProps({ connected: false });
    expect(form.props("document")).toEqual({});
    await wrapper.setProps({ connected: true });
    await flushPromises();
    finishSave(response({ ...snapshot, version: "v2" }));
    await flushPromises();
    expect(form.props("document")).toEqual({ workspace_root: "/latest" });
    expect(form.props("saving")).toBe(false);
    expect(message.success).not.toHaveBeenCalled();
  });

  it("ignores a save response after the panel is unmounted", async () => {
    let finishSave;
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishSave = resolve;
          }),
      );
    const form = await setup(fetcher);
    form.vm.$emit("save");
    await flushPromises();
    wrapper.unmount();
    finishSave(response({ ...snapshot, version: "v2", restartRequired: true }));
    await flushPromises();
    expect(message.success).not.toHaveBeenCalled();
    expect(message.error).not.toHaveBeenCalled();
  });

  it("retains edits and adds a localized summary to server validation errors", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce(response(snapshot))
      .mockResolvedValueOnce(
        response({ ok: false, error: "Invalid configuration value at attachments" }, false),
      );
    const form = await setup(fetcher);
    form.props("document").workspace_root = "/edited";
    form.vm.$emit("save");
    await flushPromises();
    expect(form.props("document").workspace_root).toBe("/edited");
    expect(message.error).toHaveBeenCalledWith(
      "settings.saveSystemConfigFailed: Invalid configuration value at attachments",
    );
  });

  it("does not replace malformed containers merely by navigating or saving", () => {
    const document = {
      security: { execution_isolation: { sandbox: { mounts: "original" } } },
      services: "original",
    };
    const baseline = structuredClone(document);
    for (const path of ["services", "security/execution_isolation/sandbox/mounts"]) {
      const trail = findConfigNavTrail(
        buildConfigNavTree(document, CONFIG_DOCUMENT_SCOPE.GLOBAL),
        path,
      );
      expect(ensureConfigNavContainer(document, trail)).toBe("original");
    }
    expect(() =>
      buildConfigDocumentForSave(document, baseline, {}, CONFIG_DOCUMENT_SCOPE.GLOBAL),
    ).toThrow("Invalid configuration value at security.execution_isolation.sandbox.mounts");
    expect(document).toEqual(baseline);
  });

  it("renders a load failure as an explicit retry state", async () => {
    const fetcher = vi.fn().mockResolvedValue(response({ ok: false, error: "read failed" }, false));
    await setup(fetcher);
    expect(wrapper.find('[role="alert"]').text()).toContain("read failed");
    expect(wrapper.findComponent(ConfigDocumentForm).exists()).toBe(false);
  });

  it("places the admin-only system config tab immediately after user config", async () => {
    wrapper = shallowMount(ConfigParamsPanel, {
      props: { fetcher: vi.fn(), isSuperAdmin: true },
      global: {
        stubs: {
          ElTabs: { template: "<div><slot /></div>" },
          ElTabPane: { props: ["name"], template: '<div :data-tab="name"><slot /></div>' },
          ElInput: true,
          ElButton: true,
        },
      },
    });
    const names = () => wrapper.findAll("[data-tab]").map((tab) => tab.attributes("data-tab"));
    expect(names().indexOf("global-config")).toBe(names().indexOf("config") + 1);
    await wrapper.setProps({ isSuperAdmin: false });
    expect(names()).not.toContain("global-config");
  });

  it("uses the protocol for scope access and edits sandbox mount objects through navigation", () => {
    expect(
      isConfigNodeEditable(CONFIG_STRUCTURE.fields.workspace_root, CONFIG_DOCUMENT_SCOPE.USER),
    ).toBe(false);
    expect(
      isConfigNodeEditable(CONFIG_STRUCTURE.fields.workspace_root, CONFIG_DOCUMENT_SCOPE.GLOBAL),
    ).toBe(true);
    const document = {
      security: { execution_isolation: { sandbox: { mounts: [{ source: "/a", target: "/b" }] } } },
    };
    const path = "security/execution_isolation/sandbox/mounts/0";
    const trail = findConfigNavTrail(
      buildConfigNavTree(document, CONFIG_DOCUMENT_SCOPE.GLOBAL),
      path,
    );
    expect(trail).toHaveLength(5);
    const container = ensureConfigNavContainer(document, trail);
    expect(container).toBe(resolveConfigNavContainer(document, trail));
    container.target = "/changed";
    expect(
      buildConfigDocumentForSave(document, document, {}, CONFIG_DOCUMENT_SCOPE.GLOBAL).security
        .execution_isolation.sandbox.mounts[0].target,
    ).toBe("/changed");
  });

  it("provides both languages for navigation, global configuration and restart status", () => {
    for (const locale of ["zh-CN", "en-US"]) {
      for (const key of [
        "systemConfig",
        "systemConfigSaved",
        "systemConfigRestartHint",
        "systemConfigConflict",
        "loadSystemConfigFailed",
        "saveSystemConfigFailed",
        "configInvalidSelection",
        "configInvalidContainer",
      ]) {
        const messageKey = `settings.${key}`;
        expect(translateMessageKey(locale, messageKey)).not.toBe(messageKey);
      }
    }
    expect(translateMessageKey("zh-CN", "common.userSettings")).toBe("用户管理");
    expect(translateMessageKey("zh-CN", "common.configParams")).toBe("配置管理");
    expect(translateMessageKey("en-US", "common.userSettings")).toBe("User Management");
    expect(translateMessageKey("en-US", "common.configParams")).toBe("Configuration Management");
  });
});
