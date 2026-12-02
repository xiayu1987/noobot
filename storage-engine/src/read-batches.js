/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requireStorageReadBatches } from "@noobot/storage-protocol";

export async function readStorageBatches(contract) {
  const { entries, concurrency, read, accept } = requireStorageReadBatches(contract);
  for (let start = 0; start < entries.length; start += concurrency) {
    const settled = await Promise.allSettled(
      entries.slice(start, start + concurrency).map(async (entry) => read(entry)),
    );
    const values = settled.map((result) => {
      if (result.status === "rejected") throw result.reason;
      return result.value;
    });
    await accept(values);
  }
}
