/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const path = require("node:path");

const definitions = {
  service: { name: "noobot-service", directory: "service", script: "app.js" },
  agentProxy: { name: "noobot-agent-proxy", directory: "agent-proxy", script: "agent-proxy.js" },
  modelProxy: { name: "noobot-model-proxy", directory: "model-proxy", script: "src/index.js" },
  client: { name: "noobot-client", directory: "client/noobot-chat", script: "deploy/run-caddy.sh" },
};

function resolvePm2Apps(root) {
  return Object.fromEntries(
    Object.entries(definitions).map(([key, { name, directory, script }]) => [
      key,
      { name, cwd: path.resolve(root, directory), script },
    ]),
  );
}

module.exports = { resolvePm2Apps };
