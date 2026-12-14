/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { inflateSync } from "node:zlib";
import { createGraphicsSession } from "@noobot/rdp-client";

const desktop = Buffer.from(
  "01000100000000000100010002000200180000001000" + "ff0000ffffff0000" + "0000ff00ff000000",
  "hex",
);
const yellow = Buffer.from("0100010001000000010000000100010018000000040000ffff00", "hex");

function rows({ png }) {
  const chunks = [];
  for (let i = 8; i < png.length;) {
    const n = png.readUInt32BE(i);
    if (png.toString("ascii", i + 4, i + 8) === "IDAT") chunks.push(png.subarray(i + 8, i + 8 + n));
    i += n + 12;
  }
  return [...inflateSync(Buffer.concat(chunks))];
}

test("desktop snapshots preserve RGB and revision across an in-flight partial update", async (t) => {
  const session = createGraphicsSession({ width: 2, height: 2 });
  t.after(() => session.close());
  const reader = session.desktop;
  session.applyBitmapUpdate(desktop);
  const first = reader.capture();
  const region = reader.captureAfter(1, { region: { x: 1, y: 0, width: 1, height: 2 } });
  session.applyBitmapUpdate(yellow);
  const [before, column, after] = await Promise.all([first, region, reader.capture()]);
  assert.deepEqual([before.revision, column.revision, after.revision], [1, 2, 2]);

  const bottom = [0, 0, 0, 255, 255, 255, 255];
  assert.deepEqual(rows(before), [0, 255, 0, 0, 0, 255, 0, ...bottom]);
  assert.deepEqual(rows(column), [0, 255, 255, 0, 0, 255, 255, 255]);
  assert.deepEqual(rows(after), [0, 255, 0, 0, 255, 255, 0, ...bottom]);
});

test("closing a session rejects in-flight and queued snapshots", async () => {
  const session = createGraphicsSession({ width: 2, height: 2 });
  session.applyBitmapUpdate(desktop);
  const first = session.desktop.capture();
  session.applyBitmapUpdate(yellow);
  const queued = session.desktop.capture();
  session.close();
  await Promise.all(
    [first, queued, session.desktop.capture()].map((p) => assert.rejects(p, /closed/)),
  );
});
