/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  EMPTY_STORAGE_COUNTED_MEMBERSHIP_ROOT,
  requireStorageCount,
  requireStorageCountedMembershipRoot,
} from "@noobot/storage-protocol";

export function bindStorageCountedMembership({ get, set, corrupt }, index) {
  const key = JSON.stringify(index);
  const address = (member) => JSON.stringify([...index, member]);
  async function state() {
    const stored = await get(key);
    if (stored === null) throw corrupt("Missing counted membership root");
    try {
      return requireStorageCountedMembershipRoot(stored);
    } catch (cause) {
      throw corrupt(cause.message);
    }
  }
  async function readMember(current, member) {
    const inline = current.first === null || current.first[0] === member;
    const stored = inline ? current.first?.slice(1) : await get(address(member));
    const [refs, ordinal] = stored ?? [0, 0];
    return { inline, refs: requireStorageCount(refs), ordinal: requireStorageCount(ordinal) };
  }
  function write({ count, referenced, floor, tail, first }) {
    set(key, [count, referenced, floor, tail, first]);
  }
  return {
    async initialize() {
      if ((await get(key)) === null) set(key, EMPTY_STORAGE_COUNTED_MEMBERSHIP_ROOT);
    },
    async count() {
      return (await state()).count;
    },
    async hasReferences(member) {
      return (await readMember(await state(), member)).refs > 0;
    },
    async update(member, { delta = 0, ordinal = 0 }) {
      const current = await state();
      const {
        inline,
        refs: previousRefs,
        ordinal: previousOrdinal,
      } = await readMember(current, member);
      const refs = requireStorageCount(previousRefs + delta);
      const position = Math.max(previousOrdinal, requireStorageCount(ordinal));
      if (refs === previousRefs && position === previousOrdinal) return;
      const present = (references, order) => Number(references > 0 || order > current.floor);
      const count = requireStorageCount(
        current.count + present(refs, position) - present(previousRefs, previousOrdinal),
      );
      const referenced = requireStorageCount(
        current.referenced + Number(refs > 0) - Number(previousRefs > 0),
      );
      const tail = Math.max(current.tail, position);
      if (!inline) set(address(member), [refs, position]);
      if (
        inline ||
        count !== current.count ||
        referenced !== current.referenced ||
        tail !== current.tail
      )
        write({
          ...current,
          count,
          referenced,
          tail,
          first: inline ? [member, refs, position] : current.first,
        });
    },
    async retireThrough(floor) {
      const current = await state();
      if (requireStorageCount(floor) < Math.max(current.floor, current.tail))
        throw new TypeError("Retirement must cover the full ordinal source");
      if (floor !== current.floor) write({ ...current, count: current.referenced, floor });
    },
  };
}
