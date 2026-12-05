/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomInt } from "node:crypto";
import { once } from "node:events";

// Bind within the high dynamic range so Fetch never rejects an OS-assigned low port.
const FIRST_DYNAMIC_PORT = 49152;
const PORT_LIMIT = 65536;
const MAX_BIND_ATTEMPTS = 16;

export async function listenHttpTestServer(server, selectPort = randomInt) {
  for (let attempt = 1; attempt <= MAX_BIND_ATTEMPTS; attempt++) {
    const listening = once(server, "listening");
    server.listen(selectPort(FIRST_DYNAMIC_PORT, PORT_LIMIT), "127.0.0.1");
    try {
      await listening;
      return server;
    } catch (error) {
      if (error.code !== "EADDRINUSE" || attempt === MAX_BIND_ATTEMPTS) throw error;
    }
  }
}
