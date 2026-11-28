/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

async function closeFiles(files) {
  await files.ready;
  const results = await Promise.allSettled([files.body?.close(), files.index?.close()]);
  const failures = results
    .filter(({ status }) => status === "rejected")
    .map(({ reason }) => reason);
  if (failures.length === 1) throw failures[0];
  if (failures.length > 1)
    throw new AggregateError(failures, "Journal partition reader close failed");
}

export class JournalPartitionReaders {
  constructor(limit) {
    this.limit = limit;
    this.partitions = new Map();
    this.pending = new Set();
    this.changed = Promise.withResolvers();
  }

  async acquire(partition) {
    for (;;) {
      let files = this.partitions.get(partition);
      if (files) {
        files.users += 1;
        this.partitions.delete(partition);
        this.partitions.set(partition, files);
        return files;
      }
      const idle = [...this.partitions].find(([, entry]) => entry.users === 0);
      if (this.partitions.size === this.limit && !idle) {
        await this.changed.promise;
        continue;
      }
      let ready = Promise.resolve();
      if (this.partitions.size === this.limit) {
        this.partitions.delete(idle[0]);
        ready = closeFiles(idle[1]);
      }
      files = { body: null, index: null, users: 1, ready };
      this.partitions.set(partition, files);
      return files;
    }
  }

  async read(partition, operation) {
    const pending = this.use(partition, operation);
    this.pending.add(pending);
    try {
      return await pending;
    } finally {
      this.pending.delete(pending);
    }
  }

  async use(partition, operation) {
    const files = await this.acquire(partition);
    try {
      await files.ready;
      return await operation(files);
    } finally {
      files.users -= 1;
      const changed = this.changed;
      this.changed = Promise.withResolvers();
      changed.resolve();
    }
  }

  async close() {
    await Promise.allSettled(this.pending);
    const results = await Promise.allSettled([...this.partitions.values()].map(closeFiles));
    const failures = results
      .filter(({ status }) => status === "rejected")
      .map(({ reason }) => reason);
    if (failures.length === 1) throw failures[0];
    if (failures.length > 1)
      throw new AggregateError(failures, "Journal record reader close failed");
  }
}
