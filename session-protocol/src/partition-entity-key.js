/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { requirePartitionCollection } from "./partition-collection-names.js";
import { requirePartitionEntityPageKey } from "./partition-entity-page-budget.js";

export function partitionEntityKey(collection, key) {
  requirePartitionCollection(collection);
  if (typeof key !== "string" || !key) throw new TypeError("Entity key is required");
  const identity = JSON.stringify([collection, key]);
  requirePartitionEntityPageKey(identity);
  return identity;
}
