/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import {
  MODEL_LIBRARY_VERSION,
  listModelLibraryOptions,
  resolveModelLibraryProvider,
  resolveModelRelease,
  supportsModelMultimodalGeneration,
} from "../src/index.js";

const additions = {
  gemini_helium: "gemini-helium",
  claude_opus_5_6: "claude-opus-5-6",
  claude_sonnet_5_6: "claude-sonnet-5-6",
  kimi_k3_2_flash: "kimi-k3.2-flash",
  qwen_image_3_5: "qwen-image-3.5",
  happywan: "happywan",
  happywan_prime: "happywan-prime",
  qwen4_35b_a3b: "qwen4-35b-a3b",
  minimax_m4: "MiniMax-M4",
  glm_5_4: "glm-5.4",
  gemini_nano_banana_3: "gemini-nano-banana-3",
  gpt_6_2_sol: "gpt-6.2-sol",
  gpt_6_3_astra: "gpt-6.3-astra",
  gpt_6_2_astra: "gpt-6.2-astra",
  claude_fable_5_2: "claude-fable-5-2",
  gemini_4_neon: "gemini-4-neon",
  gemini_4_hydrogen: "gemini-4-hydrogen",
  gemini_4_carbon: "gemini-4-carbon",
  qwen4_max: "qwen4-max",
  gpt_6_1_sol: "gpt-6.1-sol",
  gpt_6_1_terra: "gpt-6.1-terra",
  claude_opus_5_5: "claude-opus-5-5",
  claude_sonnet_5_5: "claude-sonnet-5-5",
  claude_haiku_5_5: "claude-haiku-5-5",
  kimi_k3_1_pro: "kimi-k3.1-pro",
  kimi_k3_1_pro_highspeed: "kimi-k3.1-pro-highspeed",
  minimax_m3_1_flash: "MiniMax-M3.1-Flash",
  gemini_3_8_flash: "gemini-3.8-flash",
  qwen3_7_flash: "qwen3.7-flash",
  qwen3_8_omni_flash: "qwen3.8-omni-flash",
  deepseek_flash: "deepseek-flash",
  grok_4_7: "grok-4.7",
  qwen3_8_max: "qwen3.8-max",
  qwen3_8_flash: "qwen3.8-flash",
  glm_5_3_flash: "glm-5.3-flash",
  glm_5_3_flashx: "glm-5.3-flashx",
  gpt_image_2_5_sunburst: "gpt-image-2.5-sunburst",
};

test("released catalog additions use exact API IDs and project to the global configuration", () => {
  const path = "../../service/config/global.config.example.json";
  const config = JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
  assert.equal(config.model_library_version, MODEL_LIBRARY_VERSION);
  assert.deepEqual(
    Object.keys(config.providers).sort(),
    listModelLibraryOptions()
      .map(({ key }) => key)
      .sort(),
  );
  for (const [alias, model] of Object.entries(additions)) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(provider.model, model);
    assert.deepEqual(config.providers[alias], provider, `${path}: ${alias}`);
  }
  assert.ok(config.providers[config.default_provider]);
  assert.equal(config.providers.gpt_5_4, undefined);
  assert.equal(config.providers.deepseek_v4_flash, undefined);
});

test("retirement and generation cleanup preserves independent active product lines", () => {
  for (const [alias, id] of [
    ["gemini_3_7_flash", "gemini-3.7-flash"],
    ["gemini_4_argon", "gemini-4-argon"],
    ["gpt_6_sol", "gpt-6-sol"],
    ["gpt_6_astra", "gpt-6-astra"],
    ["gpt_6_luna", "gpt-6-luna"],
    ["gpt_5_6_terra", "gpt-5.6-terra"],
    ["gpt_5_6_luna", "gpt-5.6-luna"],
    ["gemini_3_1_pro_preview", "gemini-3.1-pro-preview"],
    ["gemini_3_5_flash_lite", "gemini-3.5-flash-lite"],
    ["gemini_3_1_flash_lite", "gemini-3.1-flash-lite"],
    ["qwen3_6_flash", "qwen3.6-flash"],
  ]) {
    assert.equal(resolveModelLibraryProvider(alias), null);
    assert.equal(resolveModelRelease(id), null);
  }
  assert.equal(resolveModelLibraryProvider("gpt_5_4"), null);
  assert.equal(resolveModelLibraryProvider("gpt_5_5"), null);
  assert.equal(resolveModelLibraryProvider("deepseek_v4_flash"), null);
  assert.equal(resolveModelLibraryProvider("gpt_5_6_sol"), null);
  assert.equal(resolveModelLibraryProvider("gemini_3_6_flash"), null);
  assert.equal(resolveModelRelease("gpt-5.6-sol"), null);
  assert.equal(resolveModelRelease("gemini-3.6-flash"), null);
  for (const alias of ["claude_haiku_4_5", "glm_5_2"]) {
    assert.ok(resolveModelLibraryProvider(alias), alias);
  }
});

test("recent catalog entries declare the released transport and reasoning controls", () => {
  for (const [alias, releaseDate] of [
    ["qwen_image_3_5", "2026-12-30"],
    ["happywan", "2026-12-07"],
    ["happywan_prime", "2026-12-07"],
  ]) {
    assert.equal(resolveModelRelease(additions[alias]).date, releaseDate);
  }
  for (const alias of ["claude_opus_5_6", "claude_sonnet_5_6", "kimi_k3_2_flash"]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(resolveModelRelease(provider.model).date, "2026-12-21");
    assert.deepEqual(provider.reasoning_effort_options, ["low", "medium", "high", "xhigh", "max"]);
  }
  for (const [alias, releaseDate] of [
    ["gpt_6_3_astra", "2026-12-11"],
    ["gpt_6_2_sol", "2026-11-17"],
    ["gpt_6_2_astra", "2026-11-17"],
  ]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(resolveModelRelease(provider.model).date, releaseDate);
    assert.equal(provider.use_responses_api, true);
    assert.deepEqual(provider.reasoning_effort_options, ["low", "medium", "high", "xhigh", "max"]);
    assert.deepEqual(provider.prompt_cache_fields, ["prompt_cache_key", "prompt_cache_options"]);
    assert.deepEqual(provider.multimodal_parsing.input_modalities, ["image", "document"]);
  }

  const fable = resolveModelLibraryProvider("claude_fable_5_2");
  assert.equal(resolveModelRelease(fable.model).date, "2026-11-09");
  assert.deepEqual(fable.reasoning_effort_options, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(fable.prompt_cache_fields, ["cache_control"]);

  const qwen = resolveModelLibraryProvider("qwen4_max");
  assert.equal(resolveModelRelease(qwen.model).date, "2026-11-16");
  assert.equal(qwen.reasoning_effort_parameter, "reasoning_effort");
  assert.deepEqual(qwen.reasoning_effort_options, ["low", "high", "xhigh"]);
  assert.deepEqual(qwen.prompt_cache_fields, ["cache_control"]);
});

test("October catalog additions preserve reasoning, transport and credential boundaries", () => {
  const terra = resolveModelLibraryProvider("gpt_6_1_terra");
  assert.equal(terra.use_responses_api, true);
  assert.deepEqual(terra.reasoning_effort_options, [
    "none",
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(terra.prompt_cache_fields, ["prompt_cache_key", "prompt_cache_options"]);
  for (const alias of ["claude_sonnet_5_5", "claude_haiku_5_5", "minimax_m3_1_flash"]) {
    assert.deepEqual(resolveModelLibraryProvider(alias).reasoning_effort_options, [
      "low",
      "medium",
      "high",
      "xhigh",
      "max",
    ]);
  }
  assert.equal(resolveModelLibraryProvider("claude_sonnet_5_5").reasoning_effort, "high");
  assert.equal(resolveModelLibraryProvider("claude_haiku_5_5").reasoning_effort, "medium");
  for (const alias of ["kimi_k3_1_pro", "kimi_k3_1_pro_highspeed"]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(provider.reasoning_effort, "max");
    assert.deepEqual(provider.reasoning_effort_options, ["low", "high", "max"]);
    assert.deepEqual(provider.prompt_cache_fields, ["prompt_cache_key", "prompt_cache_options"]);
  }
  const minimax = resolveModelLibraryProvider("minimax_m3_1_flash");
  assert.equal(minimax.api_key, "${MINIMAX_API_KEY}");
  assert.equal(minimax.base_url, "${MINIMAX_API_ADDRESS}");
  assert.equal(minimax.reasoning_effort, "max");
  assert.deepEqual(minimax.prompt_cache_fields, []);
  assert.deepEqual(minimax.multimodal_parsing.input_modalities, ["image", "video"]);
});

test("Gemini catalog covers flagship and Flash with compatible effort controls", () => {
  for (const alias of [
    "gemini_helium",
    "gemini_4_neon",
    "gemini_4_hydrogen",
    "gemini_4_carbon",
    "gemini_3_8_flash",
  ]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(provider.reasoning_effort_parameter, "reasoning_effort");
    assert.equal(provider.reasoning_effort_options.includes("none"), false);
    assert.deepEqual(provider.multimodal_parsing.input_modalities, [
      "image",
      "document",
      "audio",
      "video",
    ]);
    assert.deepEqual(provider.prompt_cache_fields, []);
  }
  for (const [alias, date, options] of [
    ["gemini_helium", "2026-12-18", ["minimal", "low", "medium", "high", "xhigh"]],
    ["gemini_4_neon", "2026-11-18", ["low", "medium", "high", "xhigh"]],
    ["gemini_4_hydrogen", "2026-11-12", ["low", "medium", "high", "xhigh"]],
    ["gemini_4_carbon", "2026-11-10", ["low", "medium", "high"]],
  ]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.equal(resolveModelRelease(provider.model).date, date);
    assert.deepEqual(provider.reasoning_effort_options, options);
  }
  const omni = resolveModelLibraryProvider("qwen3_8_omni_flash");
  assert.equal(omni.reasoning_effort_parameter, "reasoning_effort");
  assert.equal(omni.reasoning_effort, "xhigh");
  assert.deepEqual(omni.reasoning_effort_options, ["none", "low", "medium", "xhigh"]);
  assert.deepEqual(omni.multimodal_parsing.input_modalities, ["image", "audio", "video"]);
  assert.deepEqual(omni.prompt_cache_fields, []);
});

test("new models declare supported reasoning levels and modality boundaries", () => {
  const gpt61Sol = resolveModelLibraryProvider("gpt_6_1_sol");
  assert.equal(gpt61Sol.use_responses_api, true);
  assert.equal(gpt61Sol.reasoning_effort, "medium");
  assert.deepEqual(gpt61Sol.reasoning_effort_options, ["low", "medium", "high", "xhigh", "max"]);
  assert.deepEqual(gpt61Sol.prompt_cache_fields, ["prompt_cache_key", "prompt_cache_options"]);
  assert.deepEqual(gpt61Sol.multimodal_parsing.input_modalities, ["image"]);
  assert.deepEqual(resolveModelLibraryProvider("claude_opus_5_5").reasoning_effort_options, [
    "low",
    "medium",
    "high",
    "xhigh",
    "max",
  ]);
  assert.deepEqual(resolveModelLibraryProvider("gemini_3_8_flash").reasoning_effort_options, [
    "low",
    "medium",
    "high",
  ]);
  assert.deepEqual(resolveModelLibraryProvider("grok_4_7").reasoning_effort_options, [
    "low",
    "medium",
    "high",
    "xhigh",
  ]);
  assert.deepEqual(
    resolveModelLibraryProvider("deepseek_flash").multimodal_parsing.input_modalities,
    ["image"],
  );
  assert.notEqual(resolveModelLibraryProvider("deepseek_flash").capabilities?.web_search, true);
  for (const alias of ["glm_5_3_flash", "glm_5_3_flashx"]) {
    const provider = resolveModelLibraryProvider(alias);
    assert.deepEqual(provider.reasoning_effort_options, ["low", "high", "max"]);
    assert.equal(provider.reasoning_effort_options.includes("none"), false);
    assert.deepEqual(provider.multimodal_parsing.input_modalities, ["image", "document", "video"]);
  }
  const image = resolveModelLibraryProvider("gpt_image_2_5_sunburst");
  assert.equal(image.used_for_conversation, false);
  assert.deepEqual(image.multimodal_generation.support_generation.support_scope, ["image"]);
});

test("native generation catalog declares executable APIs while excluding chat selections", () => {
  const config = JSON.parse(
    readFileSync(new URL("../../service/config/global.config.example.json", import.meta.url)),
  );
  const groups = {
    image: [
      "gpt_image_2_6_sunburst",
      "gpt_image_2_6_flare",
      "gemini_nano_banana_3",
      "gemini_nano_banana_2_1",
      "gemini_3_1_flash_lite_image",
      "gemini_3_pro_image",
      "grok_imagine_image_2_0",
      "qwen_image_3_5",
      "qwen_image_3_0_pro",
      "wan2_7_image_pro",
      "wan2_7_image",
    ],
    video: [
      "gemini_omni_1_2_flash",
      "grok_imagine_video_1_5",
      "grok_imagine_video_1_5_lite",
      "happywan",
      "happywan_prime",
      "wan3_0_video",
      "wan3_0_video_prime",
      "happyhorse_1_1_t2v",
      "happyhorse_1_1_i2v",
      "happyhorse_1_1_r2v",
      "minimax_h3",
    ],
  };
  for (const [modality, aliases] of Object.entries(groups)) {
    for (const alias of aliases) {
      const provider = resolveModelLibraryProvider(alias);
      assert.deepEqual(config.providers[alias], provider, alias);
      assert.equal(provider.enabled, true, alias);
      assert.equal(provider.used_for_conversation, false, alias);
      assert.deepEqual(provider.multimodal_generation.support_generation.support_scope, [modality]);
      assert.equal(supportsModelMultimodalGeneration(provider, [modality]), true, alias);
      assert.deepEqual(provider.reasoning_effort_options, ["none"]);
    }
  }
  assert.equal(resolveModelLibraryProvider("sora_2"), null);
  assert.equal(resolveModelLibraryProvider("veo_3_1_generate_preview"), null);
});

test("the global template defaults image generation to an available native image model", () => {
  const config = JSON.parse(
    readFileSync(new URL("../../service/config/global.config.example.json", import.meta.url)),
  );
  const alias = config.multimodal.generation.default_models.image;
  const provider = config.providers[alias];
  assert.ok(["gpt-image-2.6-flare", "gpt-image-2.6-sunburst"].includes(provider.model));
  assert.deepEqual(provider, resolveModelLibraryProvider(alias));
  assert.equal(provider.enabled, true);
  assert.equal(supportsModelMultimodalGeneration(provider, ["image"]), true);
});

test("every built-in provider keeps credentials and addresses in configuration parameters", () => {
  const config = JSON.parse(
    readFileSync(new URL("../../service/config/global.config.example.json", import.meta.url)),
  );
  for (const [alias, provider] of Object.entries(config.providers)) {
    assert.match(provider.base_url, /^\$\{[A-Z0-9_]+\}$/, alias);
    assert.match(provider.api_key, /^\$\{[A-Z0-9_]+\}$/, alias);
  }
});
