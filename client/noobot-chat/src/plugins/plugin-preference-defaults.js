/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { externalFrontendPluginEntries } from "./generated/external-entries.js";

export function resolvePluginPreferenceDefaults() {
  return Object.freeze(
    Object.fromEntries(
      externalFrontendPluginEntries.flatMap(({ manifest }) => {
        const preferences = manifest.configuration?.preferences;
        return preferences ? [[manifest.id, preferences]] : [];
      }),
    ),
  );
}
