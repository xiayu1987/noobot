/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

async function closeFiles(files) {
  await files.ready;
  const handle = await files.opened?.catch(() => null);
  if (handle) await handle.close();
}

export class FileReaders {
  constructor(limit) {
    if (!Number.isSafeInteger(limit) || limit <= 0)
      throw new TypeError("File reader limit must be a positive integer");
    this.limit = limit;
    this.files = new Map();
    this.pending = new Set();
    this.changed = Promise.withResolvers();
  }

  async acquire(file) {
    for (;;) {
      let files = this.files.get(file);
      if (files) {
        files.users += 1;
        this.files.delete(file);
        this.files.set(file, files);
        return files;
      }
      const full = this.files.size === this.limit;
      const idle = full ? this.files.entries().find(([, entry]) => entry.users === 0) : null;
      if (full && !idle) {
        await this.changed.promise;
        continue;
      }
      let ready = Promise.resolve();
      if (full) {
        this.files.delete(idle[0]);
        ready = closeFiles(idle[1]);
      }
      files = { opened: null, users: 1, ready };
      this.files.set(file, files);
      return files;
    }
  }

  async read(file, open, operation) {
    const pending = this.use(file, open, operation);
    this.pending.add(pending);
    try {
      return await pending;
    } finally {
      this.pending.delete(pending);
    }
  }

  async use(file, open, operation) {
    const files = await this.acquire(file);
    try {
      await files.ready;
      files.opened ??= Promise.resolve().then(open);
      return await operation(await files.opened);
    } finally {
      files.users -= 1;
      const changed = this.changed;
      this.changed = Promise.withResolvers();
      changed.resolve();
    }
  }

  async close() {
    await Promise.allSettled(this.pending);
    const results = await Promise.allSettled([...this.files.values()].map(closeFiles));
    const failures = results
      .filter(({ status }) => status === "rejected")
      .map(({ reason }) => reason);
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1) throw new AggregateError(failures, "Storage file reader close failed");
  }
}
