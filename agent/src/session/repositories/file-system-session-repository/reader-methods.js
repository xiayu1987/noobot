/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { createSessionDeletedError, createSessionNotFoundError } from "@noobot/session-protocol";

function readerScope(userId, sessionId, scope) {
  return {
    userId,
    sessionDir: scope.sessionDir,
    sessionId,
    parentSessionId: scope.resolvedParentSessionId,
  };
}

class SessionReaderMethods {
  _withLocatedSessionScope(userId, sessionId, { locateScope, required }, run) {
    return this._withSessionLifecycleLock(userId, sessionId, async () => {
      if (await this.isSessionDeleted(userId, sessionId)) {
        if (required) throw createSessionDeletedError({ userId, sessionId });
        return null;
      }
      const scope = await locateScope();
      if (!scope) {
        if (required) throw createSessionNotFoundError({ userId, sessionId });
        return null;
      }
      return run(readerScope(userId, sessionId, scope));
    });
  }

  _openSessionReader(userId, sessionId, options) {
    return this._withLocatedSessionScope(userId, sessionId, options, (scope) =>
      this.sessionReaderAccess.open(scope),
    );
  }

  async _withSessionReaderScope(userId, sessionId, { persistenceContext, required }, run) {
    await this.sessionTreeRepository.assertWorkspaceInitialized(userId);
    return this._withLocatedSessionScope(
      userId,
      sessionId,
      {
        locateScope: () => this.locateSessionScope(userId, sessionId, persistenceContext),
        required,
      },
      run,
    );
  }

  findSessionReader(userId, sessionId, { persistenceContext } = {}) {
    return this._withSessionReaderScope(
      userId,
      sessionId,
      { persistenceContext, required: false },
      (scope) => this.sessionReaderAccess.open(scope),
    );
  }

  requireSessionReader(userId, sessionId, { persistenceContext } = {}) {
    return this._withSessionReaderScope(
      userId,
      sessionId,
      { persistenceContext, required: true },
      (scope) => this.sessionReaderAccess.open(scope),
    );
  }

  withSessionCommit(userId, sessionId, run, { persistenceContext } = {}) {
    return this.withSessionMutation(
      userId,
      sessionId,
      (scope) =>
        this.sessionReaderAccess.withCommit(readerScope(userId, sessionId, scope), (operations) =>
          run({ ...operations, scope }),
        ),
      { persistenceContext },
    );
  }

  withPlannedSessionMutation(userId, sessionId, plan, { persistenceContext } = {}) {
    return this.withSessionMutation(
      userId,
      sessionId,
      (scope) =>
        this.sessionReaderAccess.withPlannedMutation(
          readerScope(userId, sessionId, scope),
          (reader) => plan(reader, scope),
        ),
      { persistenceContext },
    );
  }

  withSessionRead(userId, sessionId, run, { persistenceContext } = {}) {
    return this.withSessionMutation(
      userId,
      sessionId,
      (scope) => this._readSessionScope(userId, sessionId, scope, run),
      { persistenceContext },
    );
  }

  withSessionExecutionRead(userId, sessionId, run, { persistenceContext } = {}) {
    return this.withSessionExecutionMutation(
      userId,
      sessionId,
      (scope) => this._readSessionScope(userId, sessionId, scope, run),
      { persistenceContext },
    );
  }

  _readSessionScope(userId, sessionId, scope, run) {
    return this.sessionReaderAccess.withRead(readerScope(userId, sessionId, scope), (reader) =>
      run({ reader, scope }),
    );
  }

  async withSessionReader(userId, sessionId, run, { persistenceContext } = {}) {
    return this.withSessionMutation(
      userId,
      sessionId,
      (scope) =>
        this.sessionReaderAccess.withMutation(
          readerScope(userId, sessionId, scope),
          (reader, commitChanges, readCurrent) =>
            run({ reader, scope, commitChanges, readCurrent }),
        ),
      { persistenceContext },
    );
  }
}

export const sessionReaderMethods = SessionReaderMethods.prototype;
