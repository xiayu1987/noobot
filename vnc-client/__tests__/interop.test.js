/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { connectDesktop } from "../src/index.js";

const env = process.env;
test(
  "real VNC: complete frame, region and disposal",
  {
    skip: env.NOOBOT_VNC_INTEROP !== "1" && "requires an isolated test desktop",
    timeout: 30000,
  },
  async (t) => {
    const session = await connectDesktop({
      host: env.NOOBOT_VNC_HOST,
      port: Number(env.NOOBOT_VNC_PORT ?? 5900),
      transportMode: env.NOOBOT_VNC_MODE ?? "direct-tls",
      serverName: env.NOOBOT_VNC_SERVER_NAME,
      password: env.NOOBOT_VNC_PASSWORD,
      viewOnly: true,
      shared: true,
      signal: t.signal,
    });
    try {
      assert.equal(session.state, "ready");
      const snapshot = await session.capture({ signal: t.signal });
      assert.equal(snapshot.png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
      assert.equal(snapshot.png.readUInt32BE(16), session.width);
      assert.equal(snapshot.png.readUInt32BE(20), session.height);
      const crop = await session.capture({
        region: { x: 0, y: 0, width: 1, height: 1 },
        signal: t.signal,
      });
      assert.equal(crop.png.readUInt32BE(16), 1);
      assert.equal(crop.png.readUInt32BE(20), 1);
      assert.ok(crop.revision >= snapshot.revision);
    } finally {
      await session.disconnect();
    }
    assert.equal(session.state, "closed");
    assert.ok(session.signal.aborted);
  },
);
