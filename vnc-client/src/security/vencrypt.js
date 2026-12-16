/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export async function negotiateX509({ read, send, upgrade }) {
  const version = await read(2);
  if (version.readUInt16BE() !== 2) throw Error("VeNCrypt 0.2 required");
  await send(version);
  if ((await read(1))[0] !== 0) throw Error("VeNCrypt version rejected");
  const count = (await read(1))[0],
    types = await read(count * 4);
  const subtype = Buffer.alloc(4);
  subtype.writeUInt32BE(261);
  let offset = 0;
  while (offset < types.length && types.readUInt32BE(offset) !== subtype.readUInt32BE())
    offset += 4;
  if (offset === types.length) throw Error("X509Vnc required");
  await send(subtype);
  if ((await read(1))[0] !== 1) throw Error("X509Vnc rejected");
  await upgrade();
}
