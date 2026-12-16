/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { connectDesktop } from "../src/index.js";

test(
  "LibVNCServer acknowledges exactly one click and key via framebuffer",
  {
    skip: process.env.NOOBOT_VNC_FIXTURE !== "1" && "requires fixtures/loopback.c",
    timeout: 10000,
  },
  async (t) => {
    const session = await connectDesktop({
      host: "127.0.0.1",
      port: 25989,
      transportMode: "local-tunnel",
      password: process.env.NOOBOT_VNC_PASSWORD,
      signal: t.signal,
    });
    t.after(() => session.disconnect());
    assert.deepEqual([session.width, session.height], [64, 48]);
    const region = { x: 0, y: 0, width: 1, height: 1 };
    async function verify(action, counters) {
      const afterRevision = session.revision;
      await action();
      const { png } = await session.capture({ region, afterRevision, signal: t.signal });
      assert.deepEqual(
        [...inflateSync(png.subarray(41, 41 + png.readUInt32BE(33)))],
        [0, ...counters, 42],
      );
    }
    await verify(() => session.click({ x: 12, y: 7 }), [1, 0]);
    await verify(() => session.type("a"), [1, 1]);
  },
);
