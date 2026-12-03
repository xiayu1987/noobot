/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  projectUserVisibleConfigDeclarations,
  resolveConfigReferenceDocument,
} from "../src/index.js";

test("reference declarations own system capabilities while editable values and catalogs survive", () => {
  const document = {
    providers: {
      image: {
        api_key: "secret",
        multimodal_generation: { support_generation: { enabled: false, support_scope: ["video"] } },
      },
      custom: { model: "custom" },
    },
    services: { local: { endpoints: { current: {} } } },
  };
  const declarations = projectUserVisibleConfigDeclarations({
    providers: {
      image: {
        api_key: "system-secret",
        multimodal_generation: { support_generation: { enabled: true, support_scope: ["image"] } },
      },
    },
    services: { local: { endpoints: { shared: {} } } },
  });
  const before = structuredClone({ document, declarations });
  const result = resolveConfigReferenceDocument(document, declarations);
  assert.deepEqual(result.providers.image.multimodal_generation.support_generation, {
    enabled: true,
    support_scope: ["image"],
  });
  assert.equal(result.providers.image.api_key, "secret");
  assert.equal(result.providers.custom.model, "custom");
  assert.deepEqual(Object.keys(result.services.local.endpoints).sort(), ["current", "shared"]);
  assert.deepEqual({ document, declarations }, before);
});
