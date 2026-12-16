/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { decodeBatch } from "./bitmap.js";
import { parseBitmapUpdate } from "./bitmap-update.js";
import { Framebuffer as PixelBuffer } from "@noobot/desktop-core";
export class Framebuffer extends PixelBuffer {
  applyBitmapUpdate(packet) {
    this.assertOpen();
    return this.applyBitmaps(parseBitmapUpdate(packet));
  }

  applyBitmaps(rectangles) {
    this.assertOpen();
    const batch = decodeBatch(rectangles, this.width, this.height);
    return this.applyPixels(batch);
  }
}
