/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createDefaultRuntimeParamsDocument } from "../runtime-params.js";

export function createTestRuntimeParamsDocument() {
  const document = createDefaultRuntimeParamsDocument();
  const encoded = process.env.NOOBOT_TEST_RUNTIME_OVERRIDES;
  if (encoded !== undefined) document.overrides = JSON.parse(encoded);
  return document;
}
