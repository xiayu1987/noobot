/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  ATTACHMENT_CATALOG,
  ATTACHMENT_CATALOG_ERROR,
  AttachmentProtocolError,
  requireAttachmentCatalogRecord,
  requireAttachmentCatalogOwner,
  attachmentCatalogRecordKeys,
  attachmentPublicationWorkKey,
  attachmentPublicationWorkId,
  requireAttachmentPublicationWork,
} from "@noobot/attachment-protocol";
import { fromPersistedAttachmentRecord } from "./service/persisted-record-adapter.js";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";
import { withRecordStore } from "@noobot/storage-engine/record-store";

function invalidCatalog(file) {
  return new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file });
}

function insertRecord(record) {
  const id = record.identity.attachmentId;
  return [
    { type: "insert", collection: "records", key: id, value: record },
    ...attachmentCatalogRecordKeys(record).map(([collection, key]) => ({
      type: "insert",
      collection,
      key,
      value: id,
    })),
  ];
}

async function initializeCatalog(store, scope, initialize) {
  const owner = requireAttachmentCatalogOwner(
    {
      version: ATTACHMENT_CATALOG.version,
      sessionId: scope.sessionId,
      attachmentSource: scope.attachmentSource,
      migrationDigest: initialize.migrationDigest,
    },
    scope,
  );
  await store.commit([
    { type: "insert", collection: "owner", key: "catalog", value: owner },
    ...initialize.records.flatMap((raw) =>
      insertRecord(requireAttachmentCatalogRecord(raw, scope)),
    ),
    ...initialize.pendingBodies.map(({ storageRef, attachmentId }) => ({
      type: "insert",
      collection: "pending",
      key: storageRef,
      value: attachmentId,
    })),
  ]);
}

async function verifyRecordIndexes(store, record, file) {
  for (const [collection, key] of attachmentCatalogRecordKeys(record)) {
    if ((await store.get(collection, key)) !== record.identity.attachmentId)
      throw invalidCatalog(file);
  }
}

async function publishCatalogRecords(store, { file, scope }, records, publicationWork) {
  if (records.length === 0) return;
  const work =
    publicationWork === undefined ? undefined : requireAttachmentPublicationWork(publicationWork);
  const mutations = [];
  for (const raw of records) {
    const record = requireAttachmentCatalogRecord(raw, scope);
    const { attachmentId } = record.identity;
    const key = record.storageRef.ref;
    if ((await store.get("pending", key)) !== attachmentId) throw invalidCatalog(file);
    mutations.push(...insertRecord(record), { type: "delete", collection: "pending", key });
    if (work !== undefined)
      mutations.push({
        type: "insert",
        collection: "pending",
        key: attachmentPublicationWorkKey(attachmentId),
        value: work,
      });
  }
  await store.commit(mutations);
}

export async function withAttachmentCatalog(file, { basePath, scope, writable, initialize }, run) {
  const lock = {
    timeoutMs: TIME_THRESHOLDS.fileMutation.lockTimeoutMs,
    pollMs: TIME_THRESHOLDS.fileMutation.lockPollIntervalMs,
    missingError: (cause) =>
      new AttachmentProtocolError(ATTACHMENT_CATALOG_ERROR.INVALID, { file }, { cause }),
    identityError: () => invalidCatalog(file),
    busyError: () =>
      Object.assign(new Error("Attachment catalog is busy"), { code: "ATTACHMENT_CATALOG_BUSY" }),
  };
  return withRecordStore(
    file,
    {
      lock,
      writable,
      initialize: initialize === undefined ? undefined : ATTACHMENT_CATALOG.collections,
    },
    async (store) => {
      if (initialize !== undefined) await initializeCatalog(store, scope, initialize);
      const owner = requireAttachmentCatalogOwner(await store.get("owner", "catalog"), scope);
      const rawRecord = async (id) => {
        try {
          const raw = await store.get("records", id);
          if (raw === null) return null;
          const record = requireAttachmentCatalogRecord(raw, scope);
          if (record.identity.attachmentId !== id) throw invalidCatalog(file);
          return record;
        } catch (cause) {
          throw new AttachmentProtocolError(
            ATTACHMENT_CATALOG_ERROR.INVALID,
            { file, attachmentId: id },
            { cause },
          );
        }
      };
      const read = async (id) => {
        const record = await rawRecord(id);
        return record === null ? null : fromPersistedAttachmentRecord(basePath, record);
      };
      return run({
        read,
        async readClient(key) {
          const id = await store.get("clients", key);
          if (id === null) return null;
          const record = await rawRecord(id);
          if (record === null || record.descriptor.clientAttachmentId !== key)
            throw invalidCatalog(file);
          return fromPersistedAttachmentRecord(basePath, record);
        },
        async list() {
          const entries = await store.entries("records");
          const records = [];
          for (const [id, raw] of entries) {
            const record = requireAttachmentCatalogRecord(raw, scope);
            if (record.identity.attachmentId !== id) throw invalidCatalog(file);
            await verifyRecordIndexes(store, record, file);
            records.push(fromPersistedAttachmentRecord(basePath, record));
          }
          return records;
        },
        migrationDigest: owner.migrationDigest,
        async pendingBodies() {
          const pending = (await store.entries("pending")).filter(
            ([key]) => attachmentPublicationWorkId(key) === null,
          );
          return Promise.all(
            pending.map(async ([storageRef, attachmentId]) => {
              if (
                typeof attachmentId !== "string" ||
                (await store.get("storage", storageRef)) !== null
              )
                throw invalidCatalog(file);
              return { storageRef, attachmentId };
            }),
          );
        },
        async stageBodies(records) {
          const mutations = [];
          const ids = new Set();
          for (const raw of records) {
            const record = requireAttachmentCatalogRecord(raw, scope);
            const id = record.identity.attachmentId;
            if (
              ids.has(id) ||
              (await store.get("storage", record.storageRef.ref)) !== null ||
              (await store.get("records", id)) !== null
            )
              throw invalidCatalog(file);
            ids.add(id);
            mutations.push({
              type: "insert",
              collection: "pending",
              key: record.storageRef.ref,
              value: id,
            });
          }
          if (mutations.length) await store.commit(mutations);
        },
        publish(records, publicationWork) {
          return publishCatalogRecords(store, { file, scope }, records, publicationWork);
        },
        async clearStagedBodies(bodies) {
          await store.commit(
            bodies.map(({ storageRef: key }) => ({ type: "delete", collection: "pending", key })),
          );
        },
        async pendingPublications() {
          const work = [];
          for (const [key, value] of await store.entries("pending")) {
            const id = attachmentPublicationWorkId(key);
            if (id === null) continue;
            const record = await rawRecord(id);
            if (record === null) throw invalidCatalog(file);
            work.push({ attachment: record.identity, ...requireAttachmentPublicationWork(value) });
          }
          return work;
        },
        async acknowledgePublication(attachmentId) {
          const key = attachmentPublicationWorkKey(attachmentId);
          if ((await store.get("pending", key)) !== null)
            await store.commit([{ type: "delete", collection: "pending", key }]);
        },
        async replace(raw) {
          const record = requireAttachmentCatalogRecord(raw, scope);
          const before = await rawRecord(record.identity.attachmentId);
          if (
            before === null ||
            JSON.stringify(attachmentCatalogRecordKeys(before)) !==
              JSON.stringify(attachmentCatalogRecordKeys(record))
          )
            throw invalidCatalog(file);
          await store.commit([
            {
              type: "replace",
              collection: "records",
              key: record.identity.attachmentId,
              value: record,
            },
          ]);
        },
      });
    },
  );
}
