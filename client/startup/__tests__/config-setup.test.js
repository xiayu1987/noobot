/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { parse, compileScript } from "@vue/compiler-sfc";
import { createRenderer, nextTick, reactive } from "vue";
import { startupMessages } from "../src/locales/messages.js";

test("setup selects the missing default-model supplier, filters models and localizes descriptions", async () => {
  const source = await readFile(
    new URL("../src/components/ConfigSetupForm.vue", import.meta.url),
    "utf8",
  );
  const { descriptor } = parse(source);
  const compiled = compileScript(descriptor, { id: "config-setup" })
    .content.replaceAll('from "vue"', `from "${import.meta.resolve("vue")}"`)
    .replace(
      'import { ElTabs, ElTabPane } from "element-plus";',
      "const ElTabs = {}, ElTabPane = {};",
    )
    .replace(/import "element-plus\/es\/components\/[^\"]+";/g, "")
    .replace(
      'import SupplierBrand from "@noobot/client-shared/ui/supplier-brand";',
      "const SupplierBrand = {};",
    )
    .replace(
      'import ConfigParamField from "./ConfigParamField.vue";',
      "const ConfigParamField = {};",
    );
  const { default: component } = await import(
    `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
  );
  component.render = () => null;
  const params = [
    {
      key: "OPENAI_API_KEY",
      builtin: true,
      group: "model",
      supplier: "OpenAI",
      modelField: "api_key",
    },
    {
      key: "GEMINI_API_KEY",
      builtin: true,
      group: "model",
      supplier: "Google",
      modelField: "api_key",
      selected: true,
      descriptions: { "zh-CN": "中文说明", "en-US": "English help" },
    },
    {
      key: "GEMINI_API_ADDRESS",
      builtin: true,
      group: "model",
      supplier: "Google",
      modelField: "base_url",
    },
    { key: "SEARCH", builtin: true, group: "general" },
    { key: "CUSTOM", description: "Custom help" },
    { key: "WEB_SEARCH_ENGINE_SEARCH_ADDRESS1", builtin: false, group: "custom" },
  ];
  const props = reactive({
    requiredParams: params,
    values: {},
    messages: startupMessages["zh-CN"],
  });
  const renderer = createRenderer({ createComment: () => ({}), insert() {}, remove() {} });
  const app = renderer.createApp(component, props);
  app.mount({});
  try {
    const state = app._instance.setupState;
    assert.equal(state.activeTab, "builtin");
    assert.equal(state.supplier, "Google");
    assert.deepEqual(
      state.modelParams.map((item) => item.key),
      ["GEMINI_API_KEY", "GEMINI_API_ADDRESS"],
    );
    assert.deepEqual(
      state.generalParams.map((item) => item.key),
      ["SEARCH"],
    );
    assert.deepEqual(
      state.customParams.map((item) => item.key),
      ["CUSTOM", "WEB_SEARCH_ENGINE_SEARCH_ADDRESS1"],
    );
    assert.equal(state.localizedItem(params[1]).description, "中文说明");
    app._instance.props.messages = startupMessages["en-US"];
    await nextTick();
    assert.equal(state.localizedItem(params[1]).description, "English help");
    state.supplier = "OpenAI";
    assert.deepEqual(
      state.modelParams.map((item) => item.key),
      ["OPENAI_API_KEY"],
    );
    assert.equal(state.localizedItem(params[4]).description, "Custom help");
  } finally {
    app.unmount();
  }
});

test("setup uses category and built-in tabs and shared supplier monograms instead of a select", async () => {
  const source = await readFile(
    new URL("../src/components/ConfigSetupForm.vue", import.meta.url),
    "utf8",
  );
  const { descriptor } = parse(source);
  assert.equal((descriptor.template.content.match(/<el-tab-pane\b/g) || []).length, 4);
  assert.match(source, /messages.config.modelParams/);
  assert.match(source, /messages.config.otherParams/);
  assert.doesNotMatch(source, /<el-select|supplierMonogram/);
  assert.match(source, /<SupplierBrand :supplier="name"/);
  const brand = await readFile(
    new URL("../../shared/ui/SupplierBrand.vue", import.meta.url),
    "utf8",
  );
  assert.match(brand, /aria-hidden="true"/);
  assert.match(brand, /\{\{ initial \}\}/);
  assert.match(brand, /\{\{ supplier \}\}/);
  assert.doesNotMatch(brand, /<img|\.svg|supplierIcons/);
});
