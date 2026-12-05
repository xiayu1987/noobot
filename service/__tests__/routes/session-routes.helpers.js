/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import express from "express";
import { createServer } from "node:http";
import { listenHttpTestServer } from "@noobot/shared/testing/http-test-server";
export { express };
export default express;

import { registerSessionRoutes as registerSessionRoutesImpl } from "../../routes/session-routes.js";

export const TEST_MESSAGE_TS = "2026-01-01T00:00:00.000Z";

const testPluginHost = Object.freeze({
  getPluginDiagnostics: async () => ({
    protocolVersion: 2,
    surface: "service",
    discoveredCount: 0,
    loadedCount: 0,
    skippedCount: 0,
    pluginIds: [],
    loaded: [],
    skipped: [],
    errors: [],
  }),
  listSessionDeletionHandlers: () => [],
  emitAfterSessionDelete: async () => {},
});

export function registerSessionRoutes(app, options = {}) {
  return registerSessionRoutesImpl(app, {
    runBotOperation: (operation) => operation(),
    ...options,
    pluginHost: options?.pluginHost || testPluginHost,
  });
}

export async function withTestServer(app, run) {
  const server = await listenHttpTestServer(createServer(app));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  }
}

export function createSessionApp(options = {}) {
  const app = express();
  if (options.json) app.use(express.json());
  registerSessionRoutes(app, {
    bot: {
      session: {
        readServerNow: () => TEST_MESSAGE_TS,
        getSessionDisplayData: async () => ({}),
        getRootSessionId: async () => "",
        deleteSessionBranch: async () => ({ deletedSessionIds: [] }),
        listSessionIds: async () => [],
        ...(options.session || {}),
      },
      openAttachmentStream: async () => null,
      ...(options.bot || {}),
    },
    handleChat: (_req, res) => res.json({ ok: true }),
    translateText: options.translateText || (() => ""),
    ...options.routeOptions,
  });
  return app;
}
