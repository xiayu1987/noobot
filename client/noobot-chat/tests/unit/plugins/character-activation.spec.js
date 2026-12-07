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
import { externalFrontendPluginEntries } from "../../../src/plugins/generated/external-entries.js";

it.each(["character", "workflow"])(
  "%s frontend activation matches its manifest projection",
  async (pluginId) => {
    const { manifest, loadModule } = externalFrontendPluginEntries.find(
      (entry) => entry.manifest.id === pluginId,
    );
    const { activate } = await loadModule();
    const receipt = [];
    const host = {
      extensionPoints: EXTENSION_POINTS,
      services: { authenticatedRequest: { request: vi.fn() } },
      contributeExtension(point, contribution) {
        receipt.push({ type: "extension", point, contributionId: contribution.id });
      },
    };
    const { id, name, version } = manifest;
    const result = await activate(host, {}, Object.freeze({ id, name, version }));

    expect(result.pluginId).toBe(pluginId);
    expect(result.surface).toBe(PLUGIN_SURFACE.FRONTEND);
    expect(() =>
      validatePluginContributionReceipt(manifest, result.surface, receipt),
    ).not.toThrow();
  },
);
