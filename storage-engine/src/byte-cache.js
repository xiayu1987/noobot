/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
export class ByteCache {
  #probation = new Map();
  #protected = new Map();
  #protectedBytes = 0;
  #bytes = 0;
  #limit;

  constructor(limit) {
    if (!Number.isSafeInteger(limit) || limit < 0)
      throw new TypeError("Byte cache limit must be a nonnegative integer");
    this.#limit = limit;
  }

  get bytes() {
    return this.#bytes;
  }

  has(key) {
    return this.#protected.has(key) || this.#probation.has(key);
  }

  get(key) {
    const entry = this.#protected.get(key) ?? this.#probation.get(key);
    if (entry === undefined) return undefined;
    this.delete(key);
    this.#protected.set(key, entry);
    this.#protectedBytes += entry.bytes;
    this.#bytes += entry.bytes;
    this.#balance();
    return entry.value;
  }

  delete(key) {
    const protectedEntry = this.#protected.get(key);
    const entry = protectedEntry ?? this.#probation.get(key);
    if (entry === undefined) return false;
    if (protectedEntry) {
      this.#protected.delete(key);
      this.#protectedBytes -= entry.bytes;
    } else this.#probation.delete(key);
    this.#bytes -= entry.bytes;
    return true;
  }

  set(key, value, bytes) {
    this.replace(key, key, value, bytes);
  }

  replace(previousKey, key, value, bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0)
      throw new TypeError("Cache entry bytes must be a nonnegative integer");
    const retained = this.#protected.has(previousKey) || this.#protected.has(key);
    this.delete(previousKey);
    this.delete(key);
    if (bytes > this.#limit) return;
    const entry = { value, bytes };
    if (retained) {
      this.#protected.set(key, entry);
      this.#protectedBytes += bytes;
    } else this.#probation.set(key, entry);
    this.#bytes += bytes;
    this.#balance();
    while (this.#bytes > this.#limit) this.delete(this.#probation.keys().next().value);
  }

  #balance() {
    while (this.#protectedBytes > Math.floor(this.#limit / 2)) {
      const key = this.#protected.keys().next().value;
      const entry = this.#protected.get(key);
      this.#protected.delete(key);
      this.#protectedBytes -= entry.bytes;
      this.#probation.set(key, entry);
    }
  }
}
