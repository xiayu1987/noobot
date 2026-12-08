/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  CONFIG_DOCUMENT_SCOPE,
  CONFIG_ERROR_CODE,
  requireConfigEditDocument,
  requireConfigStructureValues,
  resolveConfigTemplates,
} from "../src/index.js";

test("editing preserves string templates while runtime validation checks resolved values", () => {
  const document = { preferences: { language: "${LANGUAGE}" } };
  assert.equal(requireConfigEditDocument(document), document);
  assert.throws(() => requireConfigStructureValues(document), {
    code: CONFIG_ERROR_CODE.VALIDATION_FAILED,
  });
  const resolved = resolveConfigTemplates(document, { lookup: () => "en-US" });
  assert.equal(requireConfigStructureValues(resolved), resolved);
  for (const value of ["${VALUE}", null, {}, "true"]) {
    assert.throws(() =>
      requireConfigEditDocument(
        {
          security: { execution_isolation: { sandbox: { mounts: value } } },
        },
        { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL },
      ),
    );
  }
});

test("editor and runtime share collection key, required field and type rules", () => {
  for (const validate of [requireConfigEditDocument, requireConfigStructureValues]) {
    assert.throws(() => validate({ providers: { "bad key": { model: "m" } } }), {
      code: CONFIG_ERROR_CODE.INVALID_ENTRY_KEY,
      details: { path: "providers.bad key" },
    });
    assert.throws(() => validate({ providers: { custom: {} } }), {
      code: CONFIG_ERROR_CODE.MISSING_FIELD,
      details: { path: "providers.custom.model" },
    });
    assert.throws(() => validate({ scenarios: { default: " " } }), {
      code: CONFIG_ERROR_CODE.EMPTY_FIELD,
      details: { path: "scenarios.default" },
    });
    assert.throws(() => validate({ providers: { custom: { model: 123 } } }), {
      code: CONFIG_ERROR_CODE.VALIDATION_FAILED,
    });
    const document = { providers: { "custom-model.v1": { model: "m", api_key: "${KEY}" } } };
    assert.equal(validate(document), document);
  }
});

test("sandbox mounts accept a boolean read_only flag in global config", () => {
  for (const validate of [requireConfigEditDocument, requireConfigStructureValues]) {
    const document = {
      security: {
        execution_isolation: {
          sandbox: { mounts: [{ source: "/a", target: "/data", read_only: true }] },
        },
      },
    };
    assert.equal(validate(document, { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL }), document);
    document.security.execution_isolation.sandbox.mounts[0].read_only = "true";
    assert.throws(() => validate(document, { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL }), {
      code: CONFIG_ERROR_CODE.VALIDATION_FAILED,
      details: { path: "security.execution_isolation.sandbox.mounts.0.read_only" },
    });
  }
});

test("fixed configuration objects reject unknown fields in both editing and runtime validation", () => {
  for (const validate of [requireConfigEditDocument, requireConfigStructureValues]) {
    for (const [document, path] of [
      [{ attachments: { max_file_cout: 2 } }, "attachments.max_file_cout"],
      [{ tools: { write_file: { enabled: true, enabeld: false } } }, "tools.write_file.enabeld"],
      [
        {
          security: {
            execution_isolation: {
              sandbox: { mounts: [{ source: "/a", target: "/b", targte: "/c" }] },
            },
          },
        },
        "security.execution_isolation.sandbox.mounts.0.targte",
      ],
    ]) {
      assert.throws(() => validate(document, { scope: CONFIG_DOCUMENT_SCOPE.GLOBAL }), {
        code: CONFIG_ERROR_CODE.VALIDATION_FAILED,
        details: { path },
      });
    }
  }
});

test("delegated provider and extension fields retain their owning contract", () => {
  const document = {
    providers: { custom: { model: "m", extra_body: { max_tool_loop_turns: 4 } } },
    plugins: { example: { workspace_root: "plugin-owned" } },
  };
  assert.equal(requireConfigStructureValues(document), document);
  assert.equal(document.providers.custom.extra_body.max_tool_loop_turns, 4);
  assert.throws(() =>
    requireConfigStructureValues({
      tools: { write_file: { enabled: "true" } },
    }),
  );
});
