/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

function readLogonError(result, bytes, offset, size) {
  if (size !== 8) throw new RangeError("Invalid logon error field");
  result.notificationType = bytes.readUInt32LE(offset);
  if (result.notificationType < 0xfffffff8 || result.notificationType === 0xffffffff) {
    result.notificationData = bytes.readUInt32LE(offset + 4);
  }
}

export function decodeLogonNotification(bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length < 4)
    throw new RangeError("Truncated logon notification");
  const infoType = bytes.readUInt32LE();
  if (infoType > 3) throw new RangeError("Unknown logon notification");
  if (infoType !== 3) return { infoType };
  if (bytes.length < 10) throw new RangeError("Truncated extended logon notification");
  const length = bytes.readUInt16LE(4);
  const fields = bytes.readUInt32LE(6);
  if (length < 6 || length > bytes.length - 4 || fields & ~3)
    throw new RangeError("Invalid extended logon notification");
  let offset = 10;
  const result = { infoType };
  for (const flag of [1, 2]) {
    if (!(fields & flag)) continue;
    if (offset + 4 > bytes.length) throw new RangeError("Truncated logon field");
    const size = bytes.readUInt32LE(offset);
    offset += 4;
    if (size > bytes.length - offset) throw new RangeError("Truncated logon field data");
    if (flag === 2) readLogonError(result, bytes, offset, size);
    offset += size;
  }
  if (bytes.length - offset !== 570) throw new RangeError("Invalid extended logon padding");
  return result;
}
