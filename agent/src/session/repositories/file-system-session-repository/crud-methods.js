/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fsLstat, fsMkdir, fsRename, fsRm } from "@noobot/storage-engine/fs-adapter";
import { syncStorageDirectory, withStorageCleanup } from "@noobot/storage-engine/durable-file";
import { filePath as path } from "@noobot/path-resolver";
import { normalizeSessionEntity } from "../../entities/session-entity.js";
import { assertSessionScopeIdentity, createEmptyTurnLifecycle } from "@noobot/session-protocol";
import { requireSessionCaller } from "@noobot/shared/session-caller";
import { partitionJournalError } from "@noobot/session-protocol/partition-journal";
import { sessionDeletionStagingName } from "@noobot/workspace-protocol/session-tombstone";
import { withSessionEventRetirement } from "@noobot/runtime-events";
import { resolveSessionArtifactMutationLock } from "../../session-artifact-files.js";
import { removeJournalRemovalLock } from "../../partition-storage/journal-publication-lock.js";
import { withWorkspaceExecutionLocations } from "../../partition-storage/workspace-execution-location-store.js";
import { retireSessionExecutionLocations } from "../../partition-storage/partition-execution-location-index.js";

async function sessionDirectoryExists(directory) {
  try {
    if (!(await fsLstat(directory)).isDirectory())
      throw partitionJournalError("SESSION_STORAGE_CORRUPT", "Session path is not a directory");
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

async function removeSessionArtifactMutationLock(sessionDir) {
  const lock = resolveSessionArtifactMutationLock(sessionDir);
  try {
    if ((await fsLstat(lock)).isFile()) await fsRm(lock);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

class SessionCrudMethods {
  async listSessionIds(userId) {
    const { liveNodes } = await this._readSessionTreeListing(userId);
    return liveNodes.map(({ sessionId }) => sessionId);
  }

  async _readSessionTreeListing(userId) {
    const sessionTree = await this.sessionTreeRepository.getTree(userId);
    const deletedSessions = await this._readDeletedSessions(userId);
    const liveNodes = Object.values(sessionTree.nodes).filter(
      ({ sessionId }) => !Object.hasOwn(deletedSessions.sessions, sessionId),
    );
    return { sessionTree, liveNodes };
  }

  async ensureSession({ userId, sessionId, parentSessionId, caller, persistenceContext }) {
    return this.withSessionPlacementMutation(
      userId,
      { sessionId, parentSessionId },
      async (scope) => {
        await using recovered = await this.recoverSessionPlacement(userId, sessionId, {
          scope,
          persistenceContext,
        });
        if (recovered) return true;
        await fsMkdir(scope.sessionDir, { recursive: true });
        const payload = this.createInitialSession({
          sessionId,
          parentSessionId: scope.resolvedParentSessionId,
          caller,
        });
        await this.createStoredSession(userId, payload, {
          sessionId,
          scope,
          persistenceContext,
        });
        return true;
      },
      { persistenceContext },
    );
  }

  async recoverSessionPlacement(userId, sessionId, { scope, persistenceContext }) {
    const reader = await this.sessionReaderAccess.recover({
      userId,
      sessionDir: scope.sessionDir,
      sessionFile: scope.sessionFile,
      sessionId,
      parentSessionId: scope.resolvedParentSessionId,
    });
    if (reader === null) return null;
    try {
      if (!scope.registered) {
        const metadata = await reader.readMetadata();
        await this.commitSessionPlacement(userId, metadata, persistenceContext);
      }
      return reader;
    } catch (error) {
      return withStorageCleanup(async () => {
        throw error;
      }, reader[Symbol.asyncDispose]);
    }
  }

  async createStoredSession(
    userId,
    session,
    { sessionId, scope, persistenceContext, initialTurn = null, scopedMetadata = null },
  ) {
    assertSessionScopeIdentity({
      session,
      sessionId,
      parentSessionId: scope.resolvedParentSessionId,
    });
    const committed = await this.sessionReaderAccess.create(
      {
        sessionDir: scope.sessionDir,
        sessionFile: scope.sessionFile,
        sessionId,
        parentSessionId: scope.resolvedParentSessionId,
      },
      {
        session,
        operationId: "create-session-v1",
        initialTurn,
        scopedMetadata,
      },
    );
    if (!committed.aborted)
      await this.commitSessionPlacement(userId, committed.result.metadata, persistenceContext);
    return committed;
  }

  createInitialSession({ sessionId, parentSessionId, caller }) {
    const createdAt = this.now();
    return normalizeSessionEntity({
      sessionId,
      parentSessionId,
      aggregateVersion: 0,
      caller: requireSessionCaller(caller),
      modelAlias: "",
      messages: [],
      sessionArtifactEvents: [],
      backgroundTasks: [],
      dialogOrder: [],
      turnTimings: [],
      turnLifecycle: createEmptyTurnLifecycle(),
      selectedConnectorIds: [],
      createdAt,
      updatedAt: createdAt,
    });
  }

  async findById(userId, sessionId, { persistenceContext } = {}) {
    await using reader = await this.findSessionReader(userId, sessionId, { persistenceContext });
    return reader ? await reader.exportSession() : null;
  }

  async requireById(userId, sessionId, { persistenceContext }) {
    await using reader = await this.requireSessionReader(userId, sessionId, { persistenceContext });
    return await reader.exportSession();
  }

  async readSelectedConnectorIds(
    userId,
    sessionId,
    { persistenceContext, skipMissingDirectory } = {},
  ) {
    return this.withSessionMutation(
      userId,
      sessionId,
      async (scope) => {
        if (skipMissingDirectory && !(await sessionDirectoryExists(scope.sessionDir))) return [];
        return this._readSessionScope(userId, sessionId, scope, async ({ reader }) =>
          this.normalizeSelectedConnectorIds((await reader.readMetadata()).selectedConnectorIds),
        );
      },
      { persistenceContext },
    );
  }

  async removeDeletedSessionDirectory(userId, directory) {
    const workspacePath = this._basePath(userId);
    await withWorkspaceExecutionLocations(workspacePath, (store) =>
      retireSessionExecutionLocations(store, directory.join("/")),
    );
    const sessionDir = path.join(workspacePath, ...directory);
    const parent = path.dirname(sessionDir);
    if (!(await sessionDirectoryExists(parent))) return;
    const staged = path.join(parent, sessionDeletionStagingName(directory.at(-1)));
    if (await sessionDirectoryExists(sessionDir)) {
      if (await sessionDirectoryExists(staged))
        throw partitionJournalError(
          "SESSION_STORAGE_CORRUPT",
          "Deletion has both live and staged directories",
        );
      await withSessionEventRetirement(workspacePath, () =>
        this.sessionReaderAccess.withRemoval({ sessionDir }, () => fsRename(sessionDir, staged)),
      );
    }
    if (await sessionDirectoryExists(staged)) {
      await syncStorageDirectory(parent);
      await fsRm(staged, { recursive: true });
    }
    await removeJournalRemovalLock(sessionDir);
    await removeSessionArtifactMutationLock(sessionDir);
    await syncStorageDirectory(parent);
  }

  async resolveSessionDeletionTarget(userId, sessionId, persistenceContext) {
    const scope = await this.requireSessionScope(userId, sessionId, persistenceContext);
    return {
      sessionId,
      directory: path.relative(this._basePath(userId), scope.sessionDir).split(path.sep),
    };
  }
}

export const sessionCrudMethods = SessionCrudMethods.prototype;
