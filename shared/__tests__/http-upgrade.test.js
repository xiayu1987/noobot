/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import test from "node:test";
import { writeHttpUpgradeResponse } from "../http-upgrade.js";

test("upgrade forwarding preserves repeated header lines and buffered protocol bytes", (t) => {
  const socket = { write: t.mock.fn() };
  const head = Buffer.from([0x81, 0x01, 0xff]);
  writeHttpUpgradeResponse(
    socket,
    {
      statusCode: 101,
      statusMessage: "Switching Protocols",
      rawHeaders: ["Upgrade", "websocket", "Set-Cookie", "a=1", "Set-Cookie", "b=2"],
    },
    head,
  );
  assert.deepEqual(
    socket.write.mock.calls.map(({ arguments: args }) => args),
    [
      [
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nSet-Cookie: a=1\r\nSet-Cookie: b=2\r\n\r\n",
        "latin1",
      ],
      [head],
    ],
  );
});
