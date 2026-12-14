/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";

export function fileLimits() {
  const maxBytes = LENGTH_THRESHOLDS.rdp.maxSftpFileBytes;
  const maxNameChars = LENGTH_THRESHOLDS.rdp.maxSftpNameChars;
  return {
    maxBytes,
    maxBase64Length: 4 * Math.ceil(maxBytes / 3),
    maxNameChars,
  };
}
