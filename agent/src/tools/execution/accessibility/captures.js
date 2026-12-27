/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { accessibilityError } from "@noobot/execution-isolation-protocol/android-accessibility-script";

export function createAccessibilityCaptures() {
  const artifacts = [];
  function stage(result) {
    const { jpegBase64, ...metadata } = result;
    if (
      typeof jpegBase64 !== "string" ||
      !jpegBase64.length ||
      Buffer.from(jpegBase64, "base64").toString("base64") !== jpegBase64
    ) {
      throw accessibilityError("INVALID_NATIVE_SCREENSHOT");
    }
    const name = `android-window-${artifacts.length + 1}.jpg`;
    artifacts.push({ name, mimeType: "image/jpeg", contentBase64: jpegBase64 });
    return { ...metadata, artifactName: name, mimeType: "image/jpeg" };
  }
  return { stage, take: () => artifacts.splice(0) };
}
