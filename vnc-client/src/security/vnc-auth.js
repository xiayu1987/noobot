/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createCipheriv } from "node:crypto";
export function vncDesResponse(password, challenge) {
  const key = Buffer.alloc(8);
  key.write(password, "ascii");
  for (let i = 0; i < 8; i++)
    key[i] = parseInt(key[i].toString(2).padStart(8, "0").split("").reverse().join(""), 2);
  const cipher = createCipheriv("des-ede3", Buffer.concat([key, key, key]), null);
  cipher.setAutoPadding(false);
  return Buffer.concat([cipher.update(challenge), cipher.final()]);
}
