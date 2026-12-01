/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import definitions from "../src/normalization/builtin-config-params.json" with { type: "json" };
import { listModelLibraryOptions, resolveModelLibraryProvider } from "@noobot/model-protocol";
import {
  collectConfigTemplateKeys,
  createConfigValueLookup,
  listBuiltinConfigParams,
  resolveConfigTemplates,
} from "../src/index.js";

test("model parameter names are explicitly declared in the built-in catalog", () => {
  const declaredKeys = Object.values(definitions.model.suppliers).flatMap(
    ({ apiKey, addresses }) => {
      assert.equal(typeof apiKey, "string");
      assert.ok(apiKey.endsWith("_API_KEY"));
      return [apiKey, ...Object.keys(addresses)];
    },
  );
  assert.equal(new Set(declaredKeys).size, declaredKeys.length);
  assert.deepEqual(
    listBuiltinConfigParams()
      .filter((item) => item.group === "model")
      .map((item) => item.key),
    declaredKeys,
  );
});

test("all library credentials and addresses have built-in metadata and address defaults", () => {
  const params = new Map(listBuiltinConfigParams().map((item) => [item.key, item]));
  for (const { key: alias } of listModelLibraryOptions()) {
    const provider = resolveModelLibraryProvider(alias);
    for (const field of ["api_key", "base_url"]) {
      for (const key of collectConfigTemplateKeys(provider[field])) {
        const param = params.get(key);
        assert.equal(param.builtin, true, `${key} must be a system built-in parameter`);
        assert.equal(param.group, "model", `${key} must be grouped with model parameters`);
        assert.equal(param.supplier, provider.supplier, `${alias}.${field}`);
        assert.equal(param.modelField, field);
        assert.ok(param.descriptions["zh-CN"]);
        assert.ok(param.descriptions["en-US"]);
        if (field === "base_url") assert.equal(new URL(param.defaultValue).protocol, "https:");
        if (field === "api_key") assert.equal(param.defaultValue, "");
      }
    }
  }
});

test("missing and blank addresses use defaults after explicit parameter and environment layers", () => {
  for (const param of listBuiltinConfigParams().filter((item) => item.modelField === "base_url")) {
    const template = `\u0024{${param.key}}`;
    for (const values of [{}, { [param.key]: "" }]) {
      assert.equal(
        resolveConfigTemplates(template, { lookup: createConfigValueLookup(values) }),
        param.defaultValue,
      );
    }
    assert.equal(
      createConfigValueLookup(
        { [param.key]: "https://custom.example/v1" },
        { [param.key]: "https://env.example" },
      )(param.key),
      "https://custom.example/v1",
    );
    assert.equal(
      createConfigValueLookup(
        { [param.key]: "" },
        { [param.key]: "https://env.example" },
      )(param.key),
      "https://env.example",
    );
  }
  assert.equal(createConfigValueLookup()("OPENAI_API_KEY"), undefined);
  assert.equal(createConfigValueLookup()("CUSTOM_ADDRESS"), undefined);
});

test("only explicitly declared full names belong to the two built-in groups", () => {
  assert.deepEqual(Object.keys(definitions), ["model", "general"]);
  const params = listBuiltinConfigParams();
  assert.deepEqual(
    params.filter((item) => item.group === "general").map((item) => item.key),
    Object.keys(definitions.general),
  );
  for (const key of ["WEB_SEARCH_ENGINE_SEARCH_ADDRESS1", "OPENAI_API_KEY1", "CUSTOM_API_KEY"]) {
    assert.equal(
      params.some((item) => item.key === key),
      false,
    );
  }
});

test("built-in metadata is not writable through returned catalog objects", () => {
  const first = listBuiltinConfigParams();
  first[0].descriptions["en-US"] = "changed";
  assert.notEqual(listBuiltinConfigParams()[0].descriptions["en-US"], "changed");
});
