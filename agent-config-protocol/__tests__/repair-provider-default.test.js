/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFIG_DOCUMENT_SCOPE,
  CONFIG_REPAIR_ACTION,
  requireConfigDocumentValues,
} from "../src/index.js";
import { resolveModelLibraryProvider } from "@noobot/model-protocol";
import { repairConfigDocument } from "../src/pipeline/repair.js";

test("config repair fills unknown provider structure from generic provider", () => {
  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.GLOBAL,
    baseValues: { providers: {} },
    target: {
      providers: {
        GLM_5_1: {
          enabled: true,
          used_for_conversation: true,
          api_key: "${DASHSCOPE_API_KEY}",
          base_url: "${DASHSCOPE_API_ADDRESS}",
          model: "ZHIPU/GLM-5.1",
        },
      },
    },
  });

  const provider = repaired.document.providers.GLM_5_1;
  assert.equal(provider.model, "ZHIPU/GLM-5.1");
  assert.equal("format" in provider, false);
  assert.equal(provider.api_key, "${DASHSCOPE_API_KEY}");
  assert.equal(provider.base_url, "${DASHSCOPE_API_ADDRESS}");
  assert.deepEqual(provider.reasoning_effort_options, ["low", "medium", "high"]);
  assert.equal(provider.reasoning_effort, "medium");
  assert.equal(provider.tool_reasoning_effort, "medium");
  assert.equal(provider.description, "Generic OpenAI-compatible fallback model");
  assert.deepEqual(provider.multimodal_parsing, { enabled: false, input_modalities: [] });
});

test("provider repair uses declared generation defaults and preserves valid custom settings", () => {
  const builtin = resolveModelLibraryProvider("gpt_image_2_5_flare");
  const custom = {
    ...builtin,
    is_custom: true,
    model: "private",
    temperature: 10,
    reasoning_effort_options: ["custom"],
    reasoning_effort: "custom",
    multimodal_generation: {
      support_generation: { enabled: true, support_scope: ["image"], api_type: "xai_images" },
    },
  };
  builtin.multimodal_generation.support_generation.api_type = "images_async";
  const target = { providers: { gpt_image_2_5_flare: builtin, custom } };
  const { document, report } = repairConfigDocument({ target });
  requireConfigDocumentValues(document);
  assert.equal(
    document.providers.gpt_image_2_5_flare.multimodal_generation.support_generation.api_type,
    "openai_images",
  );
  assert.deepEqual(document.providers.custom.multimodal_generation, custom.multimodal_generation);
  assert.equal(document.providers.custom.reasoning_effort, "custom");
  assert.equal(document.providers.custom.temperature, undefined);
  assert.ok(
    report.changes.some(
      ({ path, action }) =>
        path === "providers.custom.temperature" &&
        action === CONFIG_REPAIR_ACTION.REMOVE_INVALID_OPTIONAL,
    ),
  );
  assert.equal(repairConfigDocument({ target: document }).report.changed, false);
  const user = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: document,
    target: { providers: { custom: { model: "private", reasoning_effort: "custom" } } },
  });
  assert.equal(user.document.providers.custom.reasoning_effort, "custom");
});

test("config repair adds the character plugin to legacy configuration", () => {
  const repaired = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: {
      plugins: {
        character: {
          enabled: true,
          mode: "off",
          selectedCharacterAssetIds: [],
        },
      },
    },
    target: { plugins: {} },
  });

  assert.deepEqual(repaired.document.plugins.character, {
    enabled: true,
    mode: "off",
    selectedCharacterAssetIds: [],
  });
  assert.equal(repaired.report.changed, true);

  const customized = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: {
      plugins: {
        character: {
          enabled: true,
          mode: "off",
          selectedCharacterAssetIds: [],
        },
      },
    },
    target: {
      plugins: {
        character: {
          enabled: true,
          mode: false,
          characterAssets: [{ assetId: "owned.asset" }],
          selectedCharacterAssetIds: ["owned.asset"],
        },
      },
    },
  });
  assert.equal(customized.document.plugins.character.mode, "off");
  assert.deepEqual(customized.document.plugins.character.selectedCharacterAssetIds, [
    "owned.asset",
  ]);
  assert.equal(customized.document.plugins.character.characterAssets, undefined);
  assert.ok(
    customized.report.changes.some(
      (change) =>
        change.path === "plugins.character.characterAssets" && change.reason === "unsupported_node",
    ),
  );

  const unsupportedPlugin = repairConfigDocument({
    scope: CONFIG_DOCUMENT_SCOPE.USER,
    baseValues: {
      plugins: {
        character: { enabled: true, mode: "off" },
      },
    },
    target: {
      plugins: {
        character: { enabled: true, mode: "off" },
        retired_plugin: { enabled: true, custom: "legacy" },
      },
    },
  });
  assert.equal(unsupportedPlugin.document.plugins.retired_plugin, undefined);
});
