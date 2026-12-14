/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { encodeDer, encodeDerInteger } from "./der.js";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export function encodePasswordCredentials({ domain = "", username, password }) {
  const values = [domain, username, password];
  if (values.some((value) => typeof value !== "string" || !value.isWellFormed())) {
    throw new TypeError("CredSSP credentials require Unicode strings");
  }
  if (!username.length) throw new TypeError("CredSSP username required");
  if (
    values.reduce((total, value) => total + value.length * 2, 0) >
    LENGTH_THRESHOLDS.rdp.maxCredentialBytes
  ) {
    throw new RangeError("CredSSP credentials exceed limit");
  }
  const sensitive = [];
  try {
    const fields = values.map((value, index) => {
      const text = Buffer.from(value, "utf16le");
      sensitive.push(text);
      const octets = encodeDer(4, text);
      sensitive.push(octets);
      const field = encodeDer(160 + index, octets);
      sensitive.push(field);
      return field;
    });
    const passwordCreds = encodeDer(48, ...fields);
    sensitive.push(passwordCreds);
    const octets = encodeDer(4, passwordCreds);
    sensitive.push(octets);
    const credentials = encodeDer(161, octets);
    sensitive.push(credentials);
    return encodeDer(48, encodeDer(160, encodeDerInteger(1)), credentials);
  } finally {
    for (const bytes of sensitive) bytes.fill(0);
  }
}
