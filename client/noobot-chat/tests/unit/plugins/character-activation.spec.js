/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect, it, vi } from "vitest";
import {
  EXTENSION_POINTS,
  PLUGIN_SURFACE,
  validatePluginContributionReceipt,
} from "@noobot/plugin-protocol";
import manifest from "../../../../../plugin/noobot-plugin-character/manifest.json";
import { activate } from "../../../../../plugin/noobot-plugin-character/frontend/index.js";

it("character frontend activation matches every manifest contribution", async () => {
  const receipt = [];
  const result = await activate({
    pluginMeta: { pluginId: manifest.id },
    extensionPoints: EXTENSION_POINTS,
    services: { authenticatedRequest: { request: vi.fn() } },
    contributeExtension(point, contribution) {
      receipt.push({ type: "extension", point, contributionId: contribution.id });
    },
  });

  expect(result.pluginId).toBe(manifest.id);
  expect(result.surface).toBe(PLUGIN_SURFACE.FRONTEND);
  expect(() => validatePluginContributionReceipt(manifest, result.surface, receipt)).not.toThrow();
});
