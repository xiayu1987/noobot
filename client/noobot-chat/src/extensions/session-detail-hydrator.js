/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { provideExtensionValues } from "./extension-registry.js";
import { EXTENSION_POINTS } from "@noobot/plugin-protocol/frontend";

export function hydrateSessionDetailExtensions(payload = {}, context = {}) {
  const hydrators = provideExtensionValues(EXTENSION_POINTS.SESSION_DETAIL_HYDRATOR, {
    payload,
    context,
  });
  return hydrators.reduce((count, hydrate) => {
    if (typeof hydrate !== "function") return count;
    return count + Number(hydrate(payload, context));
  }, 0);
}
