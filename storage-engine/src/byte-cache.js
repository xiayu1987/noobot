/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
class RecencyQueue {
  first = null;
  last = null;

  append(entry) {
    entry.queue = this;
    entry.previous = this.last;
    entry.next = null;
    if (this.last) this.last.next = entry;
    else this.first = entry;
    this.last = entry;
  }

  remove(entry) {
    if (entry.previous) entry.previous.next = entry.next;
    else this.first = entry.next;
    if (entry.next) entry.next.previous = entry.previous;
    else this.last = entry.previous;
    entry.previous = null;
    entry.next = null;
  }
}

export class ByteCache {
  #entries = new Map();
  #probation = new RecencyQueue();
  #protected = new RecencyQueue();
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
    return this.#entries.has(key);
  }

  get(key) {
    const entry = this.#entries.get(key);
    if (entry === undefined) return undefined;
    if (entry.queue !== this.#protected) this.#protectedBytes += entry.bytes;
    entry.queue.remove(entry);
    this.#protected.append(entry);
    this.#balance();
    return entry.value;
  }

  delete(key) {
    const entry = this.#entries.get(key);
    if (entry === undefined) return false;
    this.#remove(entry);
    return true;
  }

  #remove(entry) {
    if (entry.queue === this.#protected) this.#protectedBytes -= entry.bytes;
    entry.queue.remove(entry);
    this.#entries.delete(entry.key);
    this.#bytes -= entry.bytes;
  }

  set(key, value, bytes) {
    this.replace(key, key, value, bytes);
  }

  replace(previousKey, key, value, bytes) {
    if (!Number.isSafeInteger(bytes) || bytes < 0)
      throw new TypeError("Cache entry bytes must be a nonnegative integer");
    const previous = this.#entries.get(previousKey);
    const target = previousKey === key ? previous : this.#entries.get(key);
    const retained = previous?.queue === this.#protected || target?.queue === this.#protected;
    if (previous) this.#remove(previous);
    if (target && target !== previous) this.#remove(target);
    if (bytes > this.#limit) return;
    const entry = { key, value, bytes };
    this.#entries.set(key, entry);
    if (retained) {
      this.#protected.append(entry);
      this.#protectedBytes += bytes;
    } else this.#probation.append(entry);
    this.#bytes += bytes;
    this.#balance();
    while (this.#bytes > this.#limit) this.#remove(this.#probation.first);
  }

  #balance() {
    while (this.#protectedBytes > Math.floor(this.#limit / 2)) {
      const entry = this.#protected.first;
      this.#protected.remove(entry);
      this.#protectedBytes -= entry.bytes;
      this.#probation.append(entry);
    }
  }
}
