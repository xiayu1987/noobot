/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { defineComponent, h, nextTick, ref } from "vue";
import { mount } from "@vue/test-utils";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatComposer from "../../../../src/modules/composer/components/ChatComposer.vue";
import ComposerInputActions from "../../../../src/modules/composer/components/ComposerInputActions.vue";
import ComposerAttachmentToolbar from "../../../../src/modules/composer/components/ComposerAttachmentToolbar.vue";
import { useComposerMediaCapture } from "../../../../src/modules/composer/composables/useComposerMediaCapture.js";
import { createComposerMountOptions } from "./composerElementPlusStubs.js";
import BaseModelPicker from "../../../../src/shared/ui/BaseModelPicker.vue";

vi.mock("../../../../src/shared/composables/useMobileViewport.js", () => ({
  useMobileViewport: () => ({ drawerSize: "72%" }),
}));

const messageMock = vi.hoisted(() => ({
  error: vi.fn(),
  info: vi.fn(),
  warning: vi.fn(),
}));

vi.mock("element-plus", () => ({
  ElMessage: messageMock,
}));

vi.mock("../../../../src/shared/i18n/useLocale", () => ({
  useLocale: () => ({
    locale: ref("zh-CN"),
    translate: (key, params = {}) => {
      const labels = {
        "common.moreActions": "更多操作",
        "common.cancel": "取消",
        "composer.attachments": "附件",
        "composer.botScenario": "场景",
        "composer.cameraDialogTitle": "拍照",
        "composer.capturePhoto": "拍照",
        "composer.clear": "清空",
        "composer.dropFilesToAttach": "释放以添加附件",
        "composer.inputPlaceholder": "输入消息",
        "composer.recordAudioHold": "按住录音",
        "composer.recordingReleaseToSend": `松开发送 ${params.seconds ?? 0}`,
        "composer.recordingWillCancel": "松开取消",
        "composer.send": "发送",
        "composer.interject": "插话",
        "composer.sending": "发送中",
        "composer.requesting": "请求中",
        "composer.completing": "完成中",
        "composer.stopping": "停止中",
        "composer.stop": "停止",
      };
      return labels[key] || key;
    },
  }),
}));

async function flushPromises() {
  await Promise.resolve();
  await nextTick();
}

const ElUploadStub = defineComponent({
  name: "ElUpload",
  props: {
    onChange: { type: Function, default: null },
  },
  setup(props, { expose, slots }) {
    const clearFiles = vi.fn();
    expose({
      clearFiles,
      emitChange(file, fileList) {
        props.onChange?.(file, fileList);
      },
    });
    return () => h("div", { class: "el-upload-stub" }, slots.default?.());
  },
});

const ElDialogStub = defineComponent({
  name: "ElDialog",
  props: {
    modelValue: { type: Boolean, default: false },
    title: { type: String, default: "" },
  },
  template:
    '<section v-if="modelValue" class="el-dialog-stub" :data-title="title"><slot /><footer><slot name="footer" /></footer></section>',
});

const globalMountOptions = createComposerMountOptions({
  ElUpload: ElUploadStub,
  "el-upload": ElUploadStub,
  ElDialog: ElDialogStub,
  "el-dialog": ElDialogStub,
  ElCollapseTransition: defineComponent({
    name: "ElCollapseTransition",
    template: "<div><slot /></div>",
  }),
  "el-collapse-transition": defineComponent({
    name: "ElCollapseTransition",
    template: "<div><slot /></div>",
  }),
  ConnectorSelectorPanel: defineComponent({
    name: "ConnectorSelectorPanel",
    template: "<div class='connector-selector-stub'></div>",
  }),
});

function mountComposer(props = {}) {
  return mount(ChatComposer, {
    props: {
      modelValue: "",
      uploadFiles: [],
      sending: false,
      connected: true,
      streamOutput: true,
      sessionReady: true,
      connectorPanelState: null,
      ...props,
    },
    global: globalMountOptions,
    attachTo: document.body,
  });
}

function inputActions(wrapper) {
  return wrapper.findComponent(ComposerInputActions);
}

function mockMediaRecorder() {
  const instances = [];
  class MediaRecorderMock {
    static isTypeSupported = vi.fn(() => true);

    constructor(stream, options = {}) {
      this.stream = stream;
      this.mimeType = options.mimeType || "audio/webm";
      this.state = "inactive";
      this.ondataavailable = null;
      this.onstop = null;
      instances.push(this);
    }

    start() {
      this.state = "recording";
    }

    stop() {
      this.state = "inactive";
      this.onstop?.();
    }

    pushChunk(blob = new Blob(["voice"], { type: this.mimeType || "audio/webm" })) {
      this.ondataavailable?.({ data: blob });
    }
  }
  vi.stubGlobal("MediaRecorder", MediaRecorderMock);
  return instances;
}

function mockMediaDevices(stream) {
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: {
      getUserMedia: vi.fn(async () => stream),
    },
  });
  return navigator.mediaDevices.getUserMedia;
}

async function dispatchDragEvent(element, type, dataTransfer) {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, "dataTransfer", {
    configurable: true,
    value: dataTransfer,
  });
  const preventDefaultSpy = vi.spyOn(event, "preventDefault");
  element.dispatchEvent(event);
  await nextTick();
  return { event, preventDefaultSpy };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-06-15T00:00:00.000Z"));
  messageMock.error.mockClear();
  messageMock.info.mockClear();
  messageMock.warning.mockClear();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete window.noobotDesktop;
  document.body.innerHTML = "";
});

describe("ChatComposer interactions", () => {
  it("keeps attachment actions beside the camera and outside the routed drawer", async () => {
    const wrapper = mountComposer({
      uploadFiles: [{ clientAttachmentId: "brief", name: "brief.pdf" }],
    });
    const toolbar = wrapper.getComponent(ComposerAttachmentToolbar);
    expect(toolbar.element.closest(".composer-row")).not.toBeNull();
    expect(toolbar.element.nextElementSibling.getAttribute("title")).toBe("拍照");
    expect(wrapper.get(".composer-more-drawer").find(".toolbar").exists()).toBe(false);
    expect(wrapper.get(".composer-more-drawer").isVisible()).toBe(false);
    const file = new File(["brief"], "brief.pdf");
    const input = toolbar.get("input[type='file']");
    Object.defineProperty(input.element, "files", { configurable: true, value: [file] });
    await input.trigger("change");
    expect(wrapper.emitted("append-uploads")).toEqual([[[file]]]);
    await toolbar.get(".attachment-remove-btn").trigger("click");
    expect(wrapper.emitted("remove-upload")).toEqual([["brief"]]);
    await toolbar.get(".clear-files-btn").trigger("click");
    expect(wrapper.emitted("clear-uploads")).toHaveLength(1);
    await wrapper.setProps({ composerActionState: { canInterject: true } });
    expect(toolbar.get(".attachment-trigger").attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });

  it("forwards drawer close through the controlled visibility used by pseudo routes", async () => {
    const wrapper = mountComposer({ morePanelVisible: true });
    await wrapper.get(".composer-more-drawer > .drawer-close").trigger("click");
    expect(wrapper.emitted("update:morePanelVisible")).toEqual([[false]]);
    await wrapper.setProps({ morePanelVisible: false });
    expect(wrapper.get(".composer-more-drawer").isVisible()).toBe(false);
    wrapper.unmount();
  });

  it("keeps More expanded and its scroll position after selecting or dismissing the nested model drawer", async () => {
    vi.useRealTimers();
    const wrapper = mountComposer({ modelOptions: [{ alias: "test", model: "gpt-test" }] });
    await inputActions(wrapper).vm.$emit("toggle-more-panel");
    await nextTick();
    const panel = wrapper.get(".composer-more-drawer");
    const content = panel.get(".el-drawer__body").element;
    content.scrollTop = 120;
    const picker = wrapper.findComponent(BaseModelPicker);
    await picker.get(".model-picker-trigger").trigger("click");
    expect(panel.isVisible()).toBe(true);
    let popped = new Promise((resolve) =>
      window.addEventListener("popstate", resolve, { once: true }),
    );
    await picker.get(".model-picker-option").trigger("click");
    await popped;
    expect(wrapper.emitted("update:selectedModel")).toEqual([["test"]]);
    expect(panel.isVisible()).toBe(true);
    expect(content.scrollTop).toBe(120);
    await picker.get(".model-picker-trigger").trigger("click");
    popped = new Promise((resolve) => window.addEventListener("popstate", resolve, { once: true }));
    history.back();
    await popped;
    expect(panel.isVisible()).toBe(true);
    expect(content.scrollTop).toBe(120);
    wrapper.unmount();
  });
  it("keeps send disabled until the active session is loaded", async () => {
    const wrapper = mountComposer({ modelValue: "hello", sessionReady: false });
    expect(inputActions(wrapper).props("sendDisabled")).toBe(true);

    await wrapper.setProps({ sessionReady: true });
    expect(inputActions(wrapper).props("sendDisabled")).toBe(false);
  });

  it("keeps send button disabled until connected input or attachments are available", async () => {
    const wrapper = mountComposer({ connected: false });
    expect(inputActions(wrapper).props("sendDisabled")).toBe(true);

    await wrapper.setProps({ connected: true });
    expect(inputActions(wrapper).props("sendDisabled")).toBe(true);

    await wrapper.setProps({ modelValue: "hello" });
    inputActions(wrapper).vm.$emit("send");
    await nextTick();
    expect(wrapper.emitted("send")).toHaveLength(1);

    await wrapper.setProps({ modelValue: "", uploadFiles: [{ name: "a.txt" }] });
    inputActions(wrapper).vm.$emit("send");
    await nextTick();
    expect(wrapper.emitted("send")).toHaveLength(2);

    await wrapper.setProps({ sending: true, interactionActive: true });
    inputActions(wrapper).vm.$emit("send");
    await nextTick();
    expect(wrapper.emitted("send")).toHaveLength(2);
    expect(inputActions(wrapper).props("sending")).toBe(true);
  });

  it("uses the last-message display state for send and stop request controls", async () => {
    const wrapper = mountComposer({
      modelValue: "hello",
      sending: false,
      canStop: true,
      composerActionState: {
        displayState: "requesting",
        actionLabelKey: "composer.requesting",
        sendRequesting: true,
        stopRequesting: true,
        sendBlocked: true,
      },
    });

    expect(inputActions(wrapper).props("sendRequesting")).toBe(true);
    expect(inputActions(wrapper).props("stopRequesting")).toBe(true);
    expect(inputActions(wrapper).props("sendDisabled")).toBe(true);
    expect(inputActions(wrapper).props("sendButtonText")).toBe("请求中");

    inputActions(wrapper).vm.$emit("send");
    inputActions(wrapper).vm.$emit("stop");
    await nextTick();

    expect(wrapper.emitted("send")).toHaveLength(1);
    expect(wrapper.emitted("stop")).toHaveLength(1);

    const backendSendingWrapper = mountComposer({
      modelValue: "hello",
      sending: true,
      canStop: true,
      composerActionState: {
        displayState: "sending",
        sendRequesting: false,
        stopRequesting: false,
        canInterject: true,
      },
    });

    expect(inputActions(backendSendingWrapper).props("sendRequesting")).toBe(false);
    expect(inputActions(backendSendingWrapper).props("stopRequesting")).toBe(false);
    expect(inputActions(backendSendingWrapper).props("sendDisabled")).toBe(false);
    expect(inputActions(backendSendingWrapper).props("sendButtonText")).toBe("插话");
    expect(inputActions(backendSendingWrapper).props("sending")).toBe(true);
    expect(inputActions(backendSendingWrapper).props("canStop")).toBe(true);
  });

  it("emits upload changes and clears attachment selection through the owner flow", async () => {
    const file = new File(["hello"], "hello.txt", { type: "text/plain" });
    const ownerClearUploads = vi.fn();
    const OwnerHarness = defineComponent({
      components: { ChatComposer },
      setup() {
        const composerRef = ref(null);
        const uploadFiles = ref([]);
        function onAppendUploads(files) {
          uploadFiles.value = [...uploadFiles.value, ...files];
        }
        function onClearUploads() {
          ownerClearUploads();
          uploadFiles.value = [];
          composerRef.value.clearUploadSelection();
        }
        return { composerRef, uploadFiles, onAppendUploads, onClearUploads };
      },
      template:
        '<ChatComposer ref="composerRef" :connected="true" :stream-output="true" :session-ready="true" :connector-panel-state="null" :upload-files="uploadFiles" @append-uploads="onAppendUploads" @clear-uploads="onClearUploads" />',
    });

    const wrapper = mount(OwnerHarness, {
      global: globalMountOptions,
      attachTo: document.body,
    });
    const composer = wrapper.findComponent(ChatComposer);
    await wrapper.find("[title='更多操作']").trigger("click");

    const toolbar = wrapper.findComponent(ComposerAttachmentToolbar);
    toolbar.vm.$emit("append-uploads", [file]);
    await nextTick();
    expect(composer.emitted("append-uploads")?.[0]).toEqual([[file]]);

    expect(wrapper.vm.uploadFiles).toEqual([file]);

    toolbar.vm.$emit("clear-uploads");
    await nextTick();
    expect(ownerClearUploads).toHaveBeenCalledTimes(1);
    expect(wrapper.vm.uploadFiles).toEqual([]);
  });

  it("uses only the current native file selection after an attachment is removed", async () => {
    const firstFile = new File(["first"], "first.txt", { type: "text/plain" });
    const secondFile = new File(["second"], "second.txt", { type: "text/plain" });
    const wrapper = mount(ComposerAttachmentToolbar, {
      props: { uploadFiles: [] },
      global: globalMountOptions,
    });
    const input = wrapper.find("input[type='file']");

    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [firstFile],
    });
    await input.trigger("change");
    expect(wrapper.emitted("append-uploads")?.[0]).toEqual([[firstFile]]);

    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [secondFile],
    });
    await input.trigger("change");
    expect(wrapper.emitted("append-uploads")?.[1]).toEqual([[secondFile]]);
  });

  it("appends camera input photos as attachments", async () => {
    const wrapper = mountComposer();
    const photo = new File(["jpg"], "camera.jpg", { type: "image/jpeg" });
    const input = wrapper.find("input.hidden-camera-input");

    Object.defineProperty(input.element, "files", {
      configurable: true,
      value: [photo],
    });
    await input.trigger("change");

    expect(wrapper.emitted("append-uploads")?.[0]).toEqual([[photo]]);
    expect(input.element.value).toBe("");
  });

  it("opens the camera file picker directly in the desktop client", async () => {
    Object.defineProperty(window, "noobotDesktop", {
      configurable: true,
      value: { saveDownload: vi.fn() },
    });
    const getUserMedia = mockMediaDevices({ getTracks: () => [] });
    const clickSpy = vi.fn();
    const Harness = defineComponent({
      setup() {
        const capture = useComposerMediaCapture({ sending: false }, vi.fn(), (key) => key);
        capture.cameraInputRef.value = { click: clickSpy };
        return capture;
      },
      template: '<button type="button" @click="openCameraCapture">camera</button>',
    });
    const wrapper = mount(Harness);

    await wrapper.find("button").trigger("click");
    await nextTick();

    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(messageMock.error).not.toHaveBeenCalled();
  });

  it("appends dropped files as attachments", async () => {
    const wrapper = mountComposer();
    const droppedFile = new File(["hello"], "drop.txt", { type: "text/plain" });
    const dataTransfer = {
      types: ["Files"],
      files: [droppedFile],
      dropEffect: "none",
    };

    const dragResult = await dispatchDragEvent(
      wrapper.find(".composer-wrapper").element,
      "dragenter",
      dataTransfer,
    );
    expect(dragResult.preventDefaultSpy).toHaveBeenCalledTimes(1);

    const dropResult = await dispatchDragEvent(
      wrapper.find(".composer-wrapper").element,
      "drop",
      dataTransfer,
    );

    expect(dropResult.preventDefaultSpy).toHaveBeenCalledTimes(1);
    expect(dataTransfer.dropEffect).toBe("copy");
    expect(wrapper.emitted("append-uploads")?.[0]).toEqual([[droppedFile]]);
  });

  it("ignores non-file drags", async () => {
    const wrapper = mountComposer();
    const dataTransfer = {
      types: ["text/plain"],
      files: [],
      dropEffect: "none",
    };

    const dragResult = await dispatchDragEvent(
      wrapper.find(".composer-wrapper").element,
      "dragenter",
      dataTransfer,
    );
    await dispatchDragEvent(wrapper.find(".composer-wrapper").element, "drop", dataTransfer);

    expect(dragResult.preventDefaultSpy).not.toHaveBeenCalled();
    expect(dataTransfer.dropEffect).toBe("none");
    expect(wrapper.emitted("append-uploads")).toBeUndefined();
  });

  it("does not append dropped files while sending", async () => {
    const wrapper = mountComposer({ sending: true });
    const droppedFile = new File(["hello"], "drop.txt", { type: "text/plain" });
    const dataTransfer = {
      types: ["Files"],
      files: [droppedFile],
      dropEffect: "none",
    };

    await dispatchDragEvent(wrapper.find(".composer-wrapper").element, "dragenter", dataTransfer);
    const dropResult = await dispatchDragEvent(
      wrapper.find(".composer-wrapper").element,
      "drop",
      dataTransfer,
    );

    expect(dropResult.preventDefaultSpy).toHaveBeenCalledTimes(1);
    expect(dataTransfer.dropEffect).toBe("copy");
    expect(wrapper.emitted("append-uploads")).toBeUndefined();
  });

  it("appends microphone recordings as attachments on pointer release", async () => {
    const audioTrack = { stop: vi.fn() };
    const getUserMedia = mockMediaDevices({ getTracks: () => [audioTrack] });
    const recorderInstances = mockMediaRecorder();
    const wrapper = mountComposer();

    inputActions(wrapper).vm.$emit("mic-pointer-down", {
      clientY: 100,
      pointerId: 1,
      preventDefault: vi.fn(),
      currentTarget: { setPointerCapture: vi.fn() },
    });
    await flushPromises();

    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(recorderInstances).toHaveLength(1);
    recorderInstances[0].pushChunk();

    inputActions(wrapper).vm.$emit("mic-pointer-up-or-cancel", {
      clientY: 100,
      pointerId: 1,
      preventDefault: vi.fn(),
      currentTarget: { releasePointerCapture: vi.fn() },
    });
    await nextTick();

    const appendedFile = wrapper.emitted("append-uploads")?.[0]?.[0]?.[0];
    expect(appendedFile).toBeInstanceOf(File);
    expect(appendedFile.name).toMatch(/^voice-.*\.webm$/);
    expect(appendedFile.type).toBe("audio/webm");
    expect(audioTrack.stop).toHaveBeenCalledTimes(1);
  });

  it("cancels active capture when sending starts", async () => {
    const audioTrack = { stop: vi.fn() };
    mockMediaDevices({ getTracks: () => [audioTrack] });
    const recorderInstances = mockMediaRecorder();
    const wrapper = mountComposer();

    inputActions(wrapper).vm.$emit("mic-pointer-down", {
      clientY: 100,
      pointerId: 1,
      preventDefault: vi.fn(),
      currentTarget: { setPointerCapture: vi.fn() },
    });
    await flushPromises();
    await flushPromises();
    expect(recorderInstances).toHaveLength(1);
    expect(recorderInstances[0].state).toBe("recording");
    recorderInstances[0].pushChunk();
    await nextTick();

    await wrapper.setProps({ sending: true });
    await flushPromises();

    expect(wrapper.emitted("append-uploads")).toBeUndefined();
    expect(audioTrack.stop).toHaveBeenCalledTimes(1);
  });

  it("shows selected scenario, connectors, plugins, and attachments at the top", () => {
    const wrapper = mountComposer({
      botScenario: "programming",
      scenarioOptions: [
        {
          key: "programming",
          localizations: {
            "zh-CN": { name: "编程", description: "编程场景" },
            "en-US": { name: "Programming", description: "Programming scenario" },
          },
        },
      ],
      uploadFiles: [{ name: "brief.pdf" }, { name: "screenshot.png" }],
      connectorPanelState: {
        selectedConnectorIds: ["con_db", "con_shell", "con_mail"],
        connectors: [
          { connectorId: "con_db", name: "prod-db" },
          { connectorId: "con_shell", name: "ops-shell" },
          { connectorId: "con_mail", name: "alerts-mail" },
        ],
      },
      availablePlugins: [
        { key: "workflow", enabled: true },
        { key: "harness", enabled: true },
      ],
      selectedPlugins: ["workflow"],
    });

    const tagText = wrapper.find(".selected-connectors-row").text();
    expect(tagText).toContain("场景: 编程");
    expect(tagText).toContain("prod-db");
    expect(tagText).toContain("ops-shell");
    expect(tagText).toContain("alerts-mail");
    expect(tagText).toContain("workflow");
    expect(tagText).not.toContain("harness");
    expect(tagText).toContain("brief.pdf");
    expect(tagText).toContain("screenshot.png");
  });

  it("renders the connector panel only when a connector panel state exists", () => {
    const empty = mountComposer({ connectorPanelState: null });
    expect(empty.find(".connector-selector-stub").exists()).toBe(false);
    const wrapper = mountComposer({
      connectorPanelState: { selectedConnectorIds: [], connectors: [] },
    });
    expect(wrapper.find(".connector-selector-stub").exists()).toBe(true);
  });

  it("forwards the connector panel selection unchanged", () => {
    const wrapper = mountComposer({
      connectorPanelState: { selectedConnectorIds: [], connectors: [] },
    });
    const panel = wrapper.findComponent({ name: "ConnectorSelectorPanel" });
    panel.vm.$emit("selection-change", ["con_db"]);
    expect(wrapper.emitted("connector-selected")).toEqual([[["con_db"]]]);
  });
});
