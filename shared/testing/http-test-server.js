/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomInt } from "node:crypto";
import { once } from "node:events";
import { DEVELOPMENT_THRESHOLDS } from "../../scripts/lib/development-thresholds.mjs";

const FIRST_FETCH_SAFE_DYNAMIC_PORT = 49152;
const LAST_FETCH_SAFE_DYNAMIC_PORT = 65535;

export async function listenHttpTestServer(server, selectPort = randomInt) {
  const { httpServerBindAttempts } = DEVELOPMENT_THRESHOLDS.testing;
  for (let attempt = 1; attempt <= httpServerBindAttempts; attempt++) {
    const listening = once(server, "listening");
    const port = selectPort(FIRST_FETCH_SAFE_DYNAMIC_PORT, LAST_FETCH_SAFE_DYNAMIC_PORT + 1);
    server.listen(port, "127.0.0.1");
    try {
      await listening;
      return server;
    } catch (error) {
      const candidatePortUnavailable = error.code === "EADDRINUSE" || error.code === "EACCES";
      if (!candidatePortUnavailable || attempt === httpServerBindAttempts) throw error;
    }
  }
}
