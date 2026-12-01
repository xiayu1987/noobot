/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { AsyncLocalStorage } from "node:async_hooks";
import { constants as zlibConstants, deflateRawSync, inflateRawSync } from "node:zlib";
import { LENGTH_THRESHOLDS } from "@noobot/shared/length-thresholds";
import { QUANTITY_THRESHOLDS } from "@noobot/shared/quantity-thresholds";
import {
  partitionJournalError,
  requirePublishedEntityDirectoryPosition,
  requirePartitionEntityPublicationExtent,
} from "@noobot/session-protocol/partition-journal";
import {
  PARTITION_ENTITY_PAGE_CODEC,
  PARTITION_HISTORICAL_PAGE_CODEC,
  decodePartitionHistoricalDirectoryPage,
  encodePartitionHistoricalDirectoryPage,
  decodePartitionEntityDirectoryPage,
  encodePartitionEntityDirectoryPage,
  applyPartitionEntityPageDelta,
  decodePartitionEntityPageDelta,
  encodePartitionEntityPageDelta,
  partitionEntityPageBytes,
  requireEntityDirectoryNode,
  sealPartitionEntityDirectoryNode,
} from "@noobot/session-protocol/partition-entity-directory";
import { withJournalCatalogFile, withJournalRecordReader } from "./journal-record.js";
import {
  createPageCachePool,
  createPageRuntime,
  collectReachablePages,
} from "@noobot/storage-engine/page-runtime";
import {
  CommittedJournalDamage,
  clampJournalTail,
  journalCatalogDirectory,
  openCommittedJournalFile,
  readJournalBytes,
  restoreDurableTail,
} from "./journal-io.js";
import {
  finishPartitionCommitPhase,
  partitionEntityPageWrite,
  startPartitionCommitPhase,
} from "./partition-commit-observation.js";

const getPageCache = createPageCachePool(
  () => LENGTH_THRESHOLDS.sessionStorage.partitionDirectoryCacheBytes,
);
const pageRuntime = createPageRuntime({
  openCommittedFile: openCommittedJournalFile,
  clampTail: clampJournalTail,
  restoreDurableTail,
});
const publicationPages = new AsyncLocalStorage();
const pageDeltas = new WeakMap();

export function withEntityDirectoryPublicationPages(journal, operation) {
  return publicationPages.run(journal, operation);
}

function cacheEntry(position, node) {
  return { node, bytes: position.bytes };
}

function countPageBytes(byLevel, level, bytes) {
  byLevel[level] = (byLevel[level] ?? 0) + bytes;
}

export function entityDirectoryPath(root, segment) {
  return path.join(journalCatalogDirectory(root), `${segment}.pages`);
}

export async function readEntityDirectoryNode(journal, snapshot, position, readBudget) {
  return readDirectoryPage(journal, snapshot, { position, readBudget, baseOnly: false });
}

export function* entityDirectoryPageDependencies(node) {
  const delta = pageDeltas.get(node);
  if (delta) yield delta.position;
  if (node.level !== 0) for (const [, child] of node.entries) yield child;
}

function requireMaterializedBase(node) {
  if (node.historical || pageDeltas.has(node))
    throw new CommittedJournalDamage("Entity page delta requires a materialized base");
  return node;
}

function readDirectoryPage(journal, snapshot, options) {
  return withJournalRecordReader(journal.root, snapshot, () =>
    readDirectoryPageInScope(journal, snapshot, options),
  );
}

async function readDirectoryPageInScope(journal, snapshot, { position, readBudget, baseOnly }) {
  const publishing = publicationPages.getStore() === journal;
  const started = publishing ? startPartitionCommitPhase() : undefined;
  requirePublishedEntityDirectoryPosition(position, snapshot.entityDirectory, snapshot.limits);
  const key = JSON.stringify(position);

  const cache = getPageCache(journal);
  const cached = cache.nodes.get(key);
  if (cached) {
    const node = requireEntityDirectoryNode(cached.node, snapshot);
    finishPartitionCommitPhase("entityDirectoryPage:cached", started);
    return baseOnly ? requireMaterializedBase(node) : node;
  }
  const pendingKey = `${baseOnly}:${key}`;
  try {
    return await cache.readPending(snapshot, pendingKey, () =>
      readColdDirectoryPage(journal, snapshot, { position, readBudget, baseOnly }, { cache, key }),
    );
  } finally {
    finishPartitionCommitPhase("entityDirectoryPage:cold", started);
  }
}

async function readColdDirectoryPage(
  journal,
  snapshot,
  { position, readBudget, baseOnly },
  { cache, key },
) {
  const bytes = await withJournalCatalogFile(
    {
      root: journal.root,
      head: snapshot,
      file: entityDirectoryPath(journal.root, position.segment),
    },
    (handle) =>
      readJournalBytes(handle, {
        length: position.bytes,
        offset: position.offset,
        work: journal.work,
        readBudget,
      }),
  );
  const decoding =
    publicationPages.getStore() === journal ? startPartitionCommitPhase() : undefined;
  const decoded = decodeCommittedPage(bytes, snapshot, position, baseOnly);
  const node =
    bytes[0] === PARTITION_ENTITY_PAGE_CODEC.delta
      ? await materializePageDelta(journal, snapshot, readBudget, decoded)
      : decoded;
  finishPartitionCommitPhase("entityDirectoryPage:decode", decoding);
  countPageBytes(journal.work.entityDirectoryReadBytesByLevel, node.level, bytes.length);
  cache.nodes.set(key, cacheEntry(position, node), position.bytes);
  return node;
}

function decodeCommittedPage(bytes, snapshot, position, baseOnly) {
  try {
    if (bytes[0] !== PARTITION_ENTITY_PAGE_CODEC.delta) {
      const node = decodePage(bytes, snapshot);
      return baseOnly ? requireMaterializedBase(node) : node;
    }
    if (baseOnly) throw new TypeError("Entity page deltas must not chain");
    const delta = decodePartitionEntityPageDelta(
      bytes.subarray(1).toString("utf8"),
      snapshot,
      position,
    );
    requirePublishedEntityDirectoryPosition(delta.base, snapshot.entityDirectory, snapshot.limits);
    return delta;
  } catch (cause) {
    throw new CommittedJournalDamage("Invalid entity directory page", { cause });
  }
}

async function materializePageDelta(journal, snapshot, readBudget, delta) {
  const base = await readDirectoryPage(journal, snapshot, {
    position: delta.base,
    readBudget,
    baseOnly: true,
  });
  try {
    const node = applyPartitionEntityPageDelta(base, delta, snapshot);
    pageDeltas.set(node, { position: delta.base, node: base });
    return node;
  } catch (cause) {
    throw new CommittedJournalDamage("Invalid materialized entity page", { cause });
  }
}

function decodePage(bytes, snapshot) {
  const codec = bytes[0];
  const payload = bytes.subarray(1);
  if (codec === PARTITION_HISTORICAL_PAGE_CODEC)
    return decodePartitionHistoricalDirectoryPage(payload, snapshot);
  if (codec === PARTITION_ENTITY_PAGE_CODEC.literal)
    return decodePartitionEntityDirectoryPage(payload.toString("utf8"), snapshot);
  if (codec === PARTITION_ENTITY_PAGE_CODEC.deflateRaw)
    return decodePartitionEntityDirectoryPage(
      inflateRawSync(payload, {
        maxOutputLength: partitionEntityPageBytes(snapshot.limits) - 1,
      }).toString("utf8"),
      snapshot,
    );
  throw new TypeError("Unknown entity directory page encoding");
}

function encodePage(node, limits) {
  if (node.historical === true) {
    const payload = encodePartitionHistoricalDirectoryPage(node);
    if (payload.length + 1 > partitionEntityPageBytes(limits)) return null;
    return Buffer.concat([Buffer.from([PARTITION_HISTORICAL_PAGE_CODEC]), payload]);
  }
  const serialized = Buffer.from(encodePartitionEntityDirectoryPage(node));
  if (serialized.length + 1 > partitionEntityPageBytes(limits)) return null;
  const compressed = deflateRawSync(serialized, { level: zlibConstants.Z_BEST_SPEED });
  return compressed.length < serialized.length
    ? Buffer.concat([Buffer.from([PARTITION_ENTITY_PAGE_CODEC.deflateRaw]), compressed])
    : Buffer.concat([Buffer.from([PARTITION_ENTITY_PAGE_CODEC.literal]), serialized]);
}

export class EntityDirectoryAppend {
  constructor(journal, snapshot) {
    this.journal = journal;
    this.snapshot = snapshot;
    this.directory = structuredClone(snapshot.entityDirectory);
    this.pages = new Map();
    this.replacedPages = new Set();
    this.sealedCollections = new Map();
  }

  fork() {
    const next = new EntityDirectoryAppend(this.journal, this.snapshot);
    next.directory = structuredClone(this.directory);
    next.pages = new Map(this.pages);
    next.replacedPages = new Set(this.replacedPages);
    next.sealedCollections = new Map(this.sealedCollections);
    return next;
  }

  async read(position) {
    const staged = this.pages.get(`${position.segment}:${position.offset}`);
    if (staged) return staged.node;
    return readEntityDirectoryNode(this.journal, this.snapshot, position);
  }

  append(node) {
    const position = this.appendIfFits(node);
    if (position === null)
      throw partitionJournalError(
        "SESSION_STORAGE_CORRUPT",
        "Entity directory page exceeds protocol budget",
      );
    return position;
  }

  appendIfFits(node) {
    if (pageDeltas.has(node)) node = { ...node };
    const bytes = encodePage(node, this.snapshot.limits);
    return bytes === null ? null : this.#appendEncoded(node, bytes);
  }

  appendReplacementIfFits(node, previous, prior) {
    const base =
      previous === null ? null : (pageDeltas.get(prior) ?? { position: previous, node: prior });
    const position = this.#appendWithBaseIfFits(node, base);
    if (position !== null) {
      if (previous !== null) {
        const priorPage = this.pages.get(`${previous.segment}:${previous.offset}`);
        this.pages.get(`${position.segment}:${position.offset}`).replaces =
          priorPage?.replaces ?? JSON.stringify(previous);
      }
      this.retirePage(previous);
    }
    return position;
  }

  retirePage(position) {
    if (position !== null && position !== undefined)
      this.replacedPages.add(JSON.stringify(position));
  }

  #appendWithBaseIfFits(node, base) {
    const bytes = encodePage(node, this.snapshot.limits);
    if (bytes === null) return null;
    if (base === null || this.pages.has(`${base.position.segment}:${base.position.offset}`))
      return this.#appendEncoded(node, bytes);
    const delta = encodePartitionEntityPageDelta(base.position, base.node, node);
    if (delta === null) return this.#appendEncoded(node, bytes);
    const encoded = Buffer.from(String.fromCharCode(PARTITION_ENTITY_PAGE_CODEC.delta) + delta);
    if (encoded.length >= bytes.length) return this.#appendEncoded(node, bytes);
    pageDeltas.set(node, base);
    return this.#appendEncoded(node, encoded);
  }

  #appendEncoded(node, bytes) {
    const directory = this.directory;
    if (directory.offset + bytes.length > this.snapshot.limits.partitionBytes) {
      directory.segment += 1;
      directory.offset = 0;
    }
    const position = { segment: directory.segment, offset: directory.offset, bytes: bytes.length };
    directory.offset += bytes.length;
    directory.bytes += bytes.length;
    this.pages.set(`${position.segment}:${position.offset}`, { position, node, bytes });
    return position;
  }

  #relocateChildren(node, relocated) {
    if (node.level === 0) return null;
    let entries = null;
    for (const [index, [bound, child, sequence]] of node.entries.entries()) {
      const next = relocated.get(`${child.segment}:${child.offset}`);
      if (
        next === undefined ||
        (next.segment === child.segment &&
          next.offset === child.offset &&
          next.bytes === child.bytes)
      )
        continue;
      entries ??= node.entries.slice();
      entries[index] = [bound, next, sequence];
    }
    return entries;
  }

  #stagedPageRoots() {
    const roots = new Map();
    for (const name of ["identities", "historicalOperations", "latestUpdates", "activeCollection"])
      if (this.directory[name]) roots.set(name, this.directory[name].position);
    const sealedRoots = [];
    for (const { collectionRoot } of this.sealedCollections.values())
      if (collectionRoot) sealedRoots.push(["sealedCollection", collectionRoot.position]);
    return collectReachablePages(
      this.pages,
      [...roots, ...sealedRoots],
      entityDirectoryPageDependencies,
    );
  }

  retainPublishedPages() {
    const staged = this.pages;
    const { identities, historicalOperations, latestUpdates, activeCollection } = this.directory;
    const pageKey = ({ segment, offset }) => `${segment}:${offset}`;
    const reachable = this.#stagedPageRoots();
    if (reachable.size === staged.size) return;

    this.pages = new Map();
    const start = this.snapshot.entityDirectory;
    Object.assign(this.directory, {
      segment: start.segment,
      offset: start.offset,
      bytes: start.bytes,
    });
    const relocated = new Map();
    let gap = false;
    for (const [key, page] of staged) {
      if (!reachable.has(key)) {
        gap = true;
        continue;
      }
      if (!gap) {
        const { segment, offset, bytes } = page.position;
        Object.assign(this.directory, { segment, offset: offset + bytes });
        this.directory.bytes += bytes;
        this.pages.set(key, page);
        continue;
      }
      const entries = this.#relocateChildren(page.node, relocated);
      const next =
        entries === null
          ? this.#appendEncoded(page.node, page.bytes)
          : this.#appendWithBaseIfFits(
              { ...page.node, entries },
              pageDeltas.get(page.node) ?? null,
            );
      if (next === null)
        throw partitionJournalError(
          "SESSION_STORAGE_CORRUPT",
          "Relocated entity directory page exceeds protocol budget",
        );
      this.pages.get(`${next.segment}:${next.offset}`).replaces = page.replaces;
      relocated.set(key, next);
    }
    const retainRoot = (root) => {
      if (root === null) return null;
      const position = relocated.get(pageKey(root.position));
      return position === undefined ? root : { ...root, position };
    };
    for (const [partition, extent] of this.sealedCollections)
      this.sealedCollections.set(partition, {
        ...extent,
        collectionRoot: retainRoot(extent.collectionRoot),
      });
    this.directory.identities = retainRoot(identities);
    this.directory.historicalOperations = retainRoot(historicalOperations);
    this.directory.latestUpdates = retainRoot(latestUpdates);
    this.directory.activeCollection = retainRoot(activeCollection);
  }

  plan(head) {
    this.retainPublishedPages();
    requirePartitionEntityPublicationExtent(this.snapshot, this.directory);
    head.entityDirectory = { ...this.directory };
  }

  async persistSegment(pages, roots) {
    const { segment, offset } = pages[0].position;
    const extending = segment === this.snapshot.entityDirectory.segment && offset > 0;
    const file = entityDirectoryPath(this.journal.root, segment);
    await pageRuntime.persistSegment({
      file,
      pages,
      extending,
      committedBytes: this.snapshot.entityDirectory.offset,
      vectorLimit: QUANTITY_THRESHOLDS.partitionStorage.entityPageWriteVectorLimit,
      work: this.journal.work,
      observe: (page) => {
        if (roots) {
          const { segment, offset } = page.position;
          partitionEntityPageWrite.publish({
            root: roots.get(`${segment}:${offset}`),
            level: page.node.level,
            bytes: page.bytes.length,
          });
        }
        countPageBytes(
          this.journal.work.entityDirectoryWriteBytesByLevel,
          page.node.level,
          page.bytes.length,
        );
      },
    });
  }

  cachePublishedPages(snapshot) {
    const cache = getPageCache(this.journal);
    for (const { position, node, replaces } of this.pages.values()) {
      const sealed = sealPartitionEntityDirectoryNode(node, snapshot);
      const delta = pageDeltas.get(node);
      if (delta) pageDeltas.set(sealed, delta);
      const key = JSON.stringify(position);
      cache.nodes.replace(replaces ?? key, key, cacheEntry(position, sealed), position.bytes);
    }
    for (const key of this.replacedPages) cache.nodes.delete(key);
  }

  async persist() {
    if (!this.pages.size) return;
    const roots = partitionEntityPageWrite.hasSubscribers ? this.#stagedPageRoots() : null;
    const directory = journalCatalogDirectory(this.journal.root);
    await pageRuntime.persistSegments({
      root: this.journal.root,
      directory,
      committed: this.snapshot.entityDirectory,
      pages: this.pages,
      filePath: (segment) => entityDirectoryPath(this.journal.root, segment),
      persist: (pages) => this.persistSegment(pages, roots),
    });
  }
}
