/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { vncDesResponse } from "../security/vnc-auth.js";
import { negotiateX509 } from "../security/vencrypt.js";
import { encodings } from "../encodings/registry.js";
export async function negotiate(transport, password, shared, mode) {
  const { read, send } = transport;
  const selected = mode === "auto" ? await transport.selectSecureMode() : mode;
  const banner = (await read(12)).toString("latin1");
  const apple = banner === "RFB 003.889\n";
  const version = apple ? "RFB 003.008\n" : banner;
  if (!/^RFB 003[.]00[378]\n$/.test(version)) throw Error("Unsupported RFB version");
  await send(Buffer.from(version));
  const secure = selected === "vencrypt",
    kind = secure ? 19 : 2;
  if (version === "RFB 003.003\n") {
    if (secure || (await read(4)).readUInt32BE() !== 2) throw Error("VNC authentication required");
  } else {
    const count = (await read(1))[0];
    if (!count) throw Error("RFB server rejected the connection before authentication");
    const types = await read(count);
    if (!secure && !types.includes(kind) && (apple || types.includes(30)))
      throw Error("Enable VNC password access in macOS Screen Sharing; ARD login is not supported");
    if (!types.includes(kind))
      throw Error(
        "Required VNC security type unavailable; use local-tunnel over SSH for classic VNC",
      );
    await send(Buffer.from([kind]));
    if (secure) await negotiateX509(transport);
  }
  await send(vncDesResponse(password, await read(16)));
  if ((await read(4)).readUInt32BE()) throw new Error("VNC authentication failed");
  await send(Buffer.from([Number(shared)]));
  const init = await read(24);
  const length = init.readUInt32BE(20);
  if (length > 65536) throw new RangeError("Desktop name too long");
  await read(length);

  const list = Buffer.alloc(4 + encodings.length * 4);
  list[0] = 2;
  list.writeUInt16BE(encodings.length, 2);
  encodings.forEach((value, i) => list.writeInt32BE(value, 4 + i * 4));
  const rgbxLittleEndian = Buffer.from("000000002018000100ff00ff00ff000810000000", "hex");
  await send(Buffer.concat([rgbxLittleEndian, list]));
  return [init.readUInt16BE(), init.readUInt16BE(2)];
}
