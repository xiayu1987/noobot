/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const captured = vi.hoisted(() => ({
  contexts: [],
  identities: [],
  activate: null,
  list: vi.fn(() => []),
  diagnostics: vi.fn(),
  publish: vi.fn(() => []),
  replacePlugin: vi.fn(() => []),
  component: Object.freeze({ name: "SecurityBoundaryCard" }),
  manifest: Object.freeze({
    protocolVersion: 2,
    id: "security-boundary-test",
    name: "security-boundary-test",
    version: "1.0.0",
    entries: { frontend: "frontend.js" },
    contributes: {
      frontend: {
        extensions: [
          {
            id: "security-boundary-card",
            point: "message.card.pre",
            component: { module: "./SecurityBoundaryCard.vue", export: "default" },
          },
        ],
      },
    },
    requires: {
      ports: ["frontend.contribute", "authenticated_request"],
      permissions: ["http.authenticated"],
      authenticatedRoutes: [{ method: "GET", path: "/api/internal/test/:id" }],
    },
    enabledByDefault: true,
  }),
}));

vi.mock("../../../src/plugins/generated/external-entries.js", () => ({
  externalFrontendPluginEntries: [
    {
      manifest: captured.manifest,
      componentLoaders: {
        "security-boundary-card": async () => ({ default: captured.component }),
      },
      loadModule: async () => ({
        activate(context, config, identity) {
          captured.contexts.push(context);
          captured.identities.push(identity);
          context.contributeExtension("message.card.pre", { id: "security-boundary-card" });
          if (typeof captured.activate === "function") return captured.activate(context, config);
          return { protocolVersion: 2, pluginId: captured.manifest.id, surface: "frontend" };
        },
      }),
    },
  ],
}));

vi.mock("../../../src/extensions/extension-registry.js", () => ({
  listExtensionContributions: captured.list,
  createExtensionRegistryGeneration: vi.fn(() => {
    const generation = {
      replacePlugin: captured.replacePlugin,
      removePlugin: vi.fn(),
      createGeneration: vi.fn(),
    };
    generation.createGeneration.mockImplementation(() => generation);
    return generation;
  }),
  publishExtensionRegistryGeneration: captured.publish,
}));

vi.mock("../../../src/infrastructure/http/authenticatedHttpService.js", () => ({
  createScopedAuthenticatedHttpService: vi.fn(() => Object.freeze({ request: vi.fn() })),
}));

vi.mock("../../../src/modules/debug/loggers/pluginRuntimeDiagnosticsLogger.js", () => ({
  logPluginRuntimeDiagnostics: captured.diagnostics,
}));

describe("external frontend plugin service boundary", () => {
  let registerExternalFrontendPlugins;

  beforeEach(async () => {
    vi.resetModules();
    await import("@noobot/shared/testing/runtime-params");
    ({ registerExternalFrontendPlugins } = await import("../../../src/plugins/auto-register.js"));
    captured.contexts.length = 0;
    captured.identities.length = 0;
    captured.activate = null;
    captured.list.mockReset();
    captured.list.mockReturnValue([]);
    captured.diagnostics.mockReset();
    captured.publish.mockReset();
    captured.publish.mockReturnValue([]);
    captured.replacePlugin.mockReset();
    captured.replacePlugin.mockReturnValue([]);
  });

  it("exposes only the declared browser host ports", async () => {
    await registerExternalFrontendPlugins();
    expect(captured.contexts).toHaveLength(1);
    const services = captured.contexts[0].services;
    expect(Object.keys(services)).toEqual(["authenticatedRequest"]);
    expect(services.attachments).toBeUndefined();
    expect(Object.isFrozen(services)).toBe(true);
    expect(captured.contexts[0]).not.toHaveProperty("pluginMeta");
    expect(captured.identities).toEqual([
      {
        id: captured.manifest.id,
        name: captured.manifest.name,
        version: captured.manifest.version,
      },
    ]);
    expect(Object.isFrozen(captured.identities[0])).toBe(true);
  });

  it("projects registration diagnostics from one registry snapshot without mixing plugin owners", async () => {
    captured.list.mockReturnValue([
      { id: "card", pluginId: captured.manifest.id, point: "message.card.pre" },
      { id: "stream", pluginId: captured.manifest.id, point: "runtime.stream.route" },
      { id: "other", pluginId: "another-plugin", point: "runtime.stream.route" },
    ]);

    await registerExternalFrontendPlugins();

    expect(captured.list).toHaveBeenCalledExactlyOnceWith();
    expect(captured.diagnostics).toHaveBeenCalledWith("frontend.pluginRuntime.pluginRegistered", {
      pluginId: captured.manifest.id,
      protocolVersion: 2,
      contributionIds: ["card", "stream"],
      runtimeContributionIds: ["stream"],
    });
  });

  it("materializes manifest component modules as async Vue components", async () => {
    await registerExternalFrontendPlugins();
    const staged = captured.replacePlugin.mock.calls[0][1];
    const asyncComponent = staged[0].contribution.component;
    expect(typeof asyncComponent.__asyncLoader).toBe("function");
    expect(await asyncComponent.__asyncLoader()).toBe(captured.component);
  });

  it("rejects duplicate contributions before commit and disposes the activation", async () => {
    const dispose = vi.fn();
    captured.activate = (context) => {
      context.contributeExtension("message.card.pre", { id: "security-boundary-card" });
      return { protocolVersion: 2, pluginId: captured.manifest.id, surface: "frontend", dispose };
    };

    await expect(registerExternalFrontendPlugins()).rejects.toThrow(/duplicate contributions/);
    expect(captured.replacePlugin).not.toHaveBeenCalled();
    expect(captured.publish).not.toHaveBeenCalled();
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("disposes a candidate scope when registry publication fails", async () => {
    const dispose = vi.fn();
    captured.activate = () => ({
      protocolVersion: 2,
      pluginId: captured.manifest.id,
      surface: "frontend",
      dispose,
    });
    captured.publish.mockImplementationOnce(() => {
      throw new Error("publication failed");
    });

    await expect(registerExternalFrontendPlugins()).rejects.toThrow("publication failed");
    expect(dispose).toHaveBeenCalledTimes(1);
  });

  it("serializes frontend activation generations", async () => {
    let releaseFirst;
    let activations = 0;
    captured.activate = () => {
      activations += 1;
      if (activations === 1) {
        return new Promise((resolve) => {
          releaseFirst = () =>
            resolve({
              protocolVersion: 2,
              pluginId: captured.manifest.id,
              surface: "frontend",
            });
        });
      }
      return {
        protocolVersion: 2,
        pluginId: captured.manifest.id,
        surface: "frontend",
      };
    };

    const first = registerExternalFrontendPlugins();
    const second = registerExternalFrontendPlugins();
    await vi.waitFor(() => expect(activations).toBe(1));
    releaseFirst();
    await first;
    await second;
    expect(activations).toBe(2);
  });
});
