/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { encodePng } from "./capture.js";
import { addAbortListener, setMaxListeners } from "node:events";

import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
export function checkDimensions(width, height) {
  const maxPixels = QUANTITY_THRESHOLDS.desktop.maxFramebufferPixels;
  if (
    ![width, height].every((n) => Number.isInteger(n) && n > 0 && n <= 16384) ||
    width * height > maxPixels
  ) {
    throw new RangeError("Invalid bitmap dimensions");
  }
}

const MAX_ACTIVE_CROPS = 2;
const MAX_PENDING_READS = 64;

function copyForReader(png) {
  const copy = Buffer.allocUnsafeSlow(png.length);
  png.copy(copy);
  return copy;
}

export class Framebuffer {
  #rgb;
  #revision = 0;
  #cache;
  #encoding;
  #queued;
  #region;
  #activeCrops = new Set();
  #waiting = new Set();
  #pendingReads = 0;
  #lifetime = new AbortController();
  #coverage;
  #missing;

  constructor(width, height) {
    checkDimensions(width, height);
    this.width = width;
    this.height = height;
    setMaxListeners(MAX_PENDING_READS, this.#lifetime.signal);
    Object.freeze(this);
  }

  get revision() {
    return this.#revision;
  }

  assertOpen() {
    if (!this.#waiting) throw new Error("Framebuffer closed");
  }

  close() {
    if (!this.#waiting) return;
    this.#waiting.clear();
    this.#waiting = this.#rgb = this.#coverage = this.#cache = this.#region = undefined;
    this.#lifetime.abort(new Error("Framebuffer closed"));
  }

  async waitForChange(afterRevision, { signal } = {}) {
    this.assertOpen();
    if (
      !Number.isSafeInteger(afterRevision) ||
      afterRevision < 0 ||
      afterRevision > this.#revision
    ) {
      throw new RangeError("Invalid framebuffer revision");
    }
    signal?.throwIfAborted();
    if (!this.#rgb || this.#coverage || afterRevision === this.#revision) {
      const waiting = this.#waiting;
      const next = Promise.withResolvers();
      try {
        await this.#read(() => {
          waiting.add(next);
          return next.promise;
        }, signal);
      } finally {
        waiting.delete(next);
      }
      this.assertOpen();
      signal?.throwIfAborted();
    }
    return this.#revision;
  }

  async captureAfter(afterRevision, { signal, region } = {}) {
    const area = region === undefined ? undefined : this.#validateRegion(region);
    await this.waitForChange(afterRevision, { signal });
    signal?.throwIfAborted();
    this.assertOpen();
    return area ? this.captureRegion(area, { signal }) : this.capture({ signal });
  }

  async #read(start, signal) {
    if (this.#pendingReads >= MAX_PENDING_READS) {
      throw Object.assign(new Error("Desktop reader busy"), { code: "ERR_DESKTOP_BUSY" });
    }

    const lifetime = this.#lifetime.signal;
    const stop = signal ? AbortSignal.any([signal, lifetime]) : lifetime;
    const cancelled = Promise.withResolvers();
    const listener = addAbortListener(stop, () => cancelled.reject(stop.reason));
    this.#pendingReads++;
    try {
      const image = await Promise.race([start(), cancelled.promise]);
      stop.throwIfAborted();
      return image;
    } finally {
      listener[Symbol.dispose]();
      this.#pendingReads--;
    }
  }

  get complete() {
    return Boolean(this.#rgb && !this.#coverage);
  }
  #validatePixels(rect) {
    this.#validateRegion(rect);
    if (rect.rgb !== undefined) {
      if (!Buffer.isBuffer(rect.rgb) || rect.rgb.length !== rect.width * rect.height * 3)
        throw new RangeError("Invalid pixels");
      return;
    }
    if (!this.complete) throw new Error("Copy requires complete frame");
    this.#validateRegion({ ...rect, x: rect.srcX, y: rect.srcY });
  }
  applyPixels(batch) {
    this.assertOpen();
    if (!batch.length || batch.length > 4096) throw new RangeError("Invalid rectangle count");
    for (const rect of batch) this.#validatePixels(rect);
    if (!this.#rgb) {
      const first = batch[0];
      if (first.width !== this.width || first.height !== this.height) {
        this.#missing = this.width * this.height;
        this.#coverage = Buffer.alloc(Math.ceil(this.#missing / 8));
        this.#rgb = Buffer.alloc(this.#missing * 3);
      } else this.#rgb = Buffer.from(batch[0].rgb);
      if (!this.#coverage) batch = batch.slice(1);
    }
    for (const rectangle of batch) this.#copyRectangle(rectangle);
    this.#cache = this.#region = undefined;
    this.#revision++;
    if (!this.#coverage) {
      for (const next of this.#waiting) next.resolve();
      this.#waiting.clear();
    }
    return this.#revision;
  }
  #copyRectangle({ x, y, width, height, rgb, srcX, srcY }) {
    if (!rgb) {
      const step = y > srcY ? -1 : 1;
      for (let i = step === 1 ? 0 : height - 1; i >= 0 && i < height; i += step) {
        const start = ((srcY + i) * this.width + srcX) * 3;
        this.#rgb.copy(this.#rgb, ((y + i) * this.width + x) * 3, start, start + width * 3);
      }
      return;
    }
    const stride = width * 3;
    for (let row = 0; row < height; row++) {
      const start = (y + row) * this.width + x;
      rgb.copy(this.#rgb, start * 3, row * stride, (row + 1) * stride);
      if (this.#coverage) this.#cover(start, start + width);
    }
  }

  #cover(start, end) {
    for (let p = start; p < end;) {
      const index = p >>> 3;
      const offset = p & 7;
      const count = Math.min(8 - offset, end - p);
      const mask = ((1 << count) - 1) << offset;
      const previous = this.#coverage[index];
      let added = count;
      if (previous) added = countNewBits(mask & ~previous);
      this.#missing -= added;
      this.#coverage[index] = previous | mask;
      p += count;
    }
    if (!this.#missing) this.#coverage = undefined;
    function countNewBits(bits) {
      let n = 0;
      for (; bits; bits &= bits - 1) n++;
      return n;
    }
  }

  async #encodeLatest() {
    const revision = this.#revision;
    const capturedAt = new Date().toISOString();
    try {
      const png = await encodePng(this.#rgb, this.width, {
        x: 0,
        y: 0,
        width: this.width,
        height: this.height,
      });
      this.assertOpen();
      const snapshot = { revision, capturedAt, png };
      if (revision === this.#revision) this.#cache = snapshot;
      return snapshot;
    } finally {
      this.#encoding = undefined;
    }
  }

  #snapshot() {
    this.assertOpen();
    if (this.#cache) return this.#cache;
    if (!this.#encoding) {
      const revision = this.#revision;
      const result = this.#encodeLatest();
      this.#encoding = { revision, result };
    }
    if (this.#encoding.revision === this.#revision) return this.#encoding.result;

    this.#queued ??= this.#encoding.result
      .finally(() => {
        this.#queued = undefined;
      })
      .then(() => this.#snapshot());
    return this.#queued;
  }

  #assertComplete() {
    this.assertOpen();
    if (!this.#rgb || this.#coverage) throw new Error("No complete frame");
  }

  #validateRegion({ x, y, width, height }) {
    checkDimensions(width, height);
    if (
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      x < 0 ||
      y < 0 ||
      x + width > this.width ||
      y + height > this.height
    ) {
      throw new RangeError("Rectangle exceeds bounds");
    }
    return { x, y, width, height };
  }

  async captureRegion(region, { signal } = {}) {
    this.#assertComplete();
    signal?.throwIfAborted();
    const area = this.#validateRegion(region);
    return this.#read(() => this.#captureRegion(area), signal);
  }

  async #captureRegion({ x, y, width, height }) {
    this.#assertComplete();
    if (width === this.width && height === this.height) {
      const snapshot = await this.#snapshot();
      this.assertOpen();
      return { x, y, width, height, ...snapshot, png: copyForReader(snapshot.png) };
    }
    const matches = (crop) =>
      crop.revision === this.#revision &&
      crop.x === x &&
      crop.y === y &&
      crop.width === width &&
      crop.height === height;
    let region = this.#region && matches(this.#region) ? this.#region : undefined;
    if (!region) region = this.#activeCrops.values().find(matches);
    if (!region) {
      if (this.#activeCrops.size >= MAX_ACTIVE_CROPS) {
        throw Object.assign(new Error("Region encoder busy"), { code: "ERR_CAPTURE_BUSY" });
      }
      region = {
        x,
        y,
        width,
        height,
        revision: this.#revision,
        capturedAt: new Date().toISOString(),
      };
      this.#activeCrops.add(region);
      region.result = encodePng(this.#rgb, this.width, region).finally(() =>
        this.#activeCrops.delete(region),
      );
    }
    this.#region = region;
    let png;
    try {
      png = await region.result;
    } catch (error) {
      if (this.#region === region) this.#region = undefined;
      throw error;
    }
    this.assertOpen();
    return {
      x,
      y,
      width,
      height,
      revision: region.revision,
      capturedAt: region.capturedAt,
      png: copyForReader(png),
    };
  }

  async capture({ signal } = {}) {
    this.#assertComplete();
    signal?.throwIfAborted();
    const { revision, capturedAt, png } = await this.#read(() => this.#snapshot(), signal);
    this.assertOpen();
    return {
      width: this.width,
      height: this.height,
      revision,
      capturedAt,
      png: copyForReader(png),
    };
  }
}
