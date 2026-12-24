/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile, mkdir, rename, rm, writeFile, lstat } from "node:fs/promises";
import { join } from "node:path";
import { WORKSPACE_LAYOUT } from "@noobot/workspace-protocol";
import { writeFileAtomicCreatingParents } from "@noobot/platform-compatibility/atomic-file-write";
import { SECURITY_RISK_LEVELS } from "@noobot/security-assessment-protocol";
import { isPluginQuickSettingsSelection } from "@noobot/plugin-protocol";
import {
  emptyPreferences,
  mergePreferences,
  validPreferenceSnapshot,
  validPreferenceUpdate,
} from "@noobot/shared/chat-preferences";

const validators = { levels: SECURITY_RISK_LEVELS, quickSelection: isPluginQuickSettingsSelection };
const invalid = () => Object.assign(new Error("invalid_chat_preferences"), { statusCode: 400 });

async function assertPreferencePath(file) {
  try {
    if ((await lstat(file)).isSymbolicLink()) throw new Error("invalid_preference_path");
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export function createUserPreferencesService(getWorkspacePath) {
  const writes = new Map();
  async function target(userId) {
    let file = getWorkspacePath(userId);
    for (const segment of [WORKSPACE_LAYOUT.RUNTIME_DIR, "preferences", "chat.json"]) {
      file = join(file, segment);
      await assertPreferencePath(file);
    }
    return file;
  }
  async function read(file) {
    let data;
    try {
      data = JSON.parse(await readFile(file, "utf8"));
    } catch (error) {
      if (error.code === "ENOENT") return emptyPreferences();
      throw error;
    }
    if (!validPreferenceSnapshot(data, validators) || data.revision === 0)
      throw new Error("invalid_saved_preferences");
    return data;
  }
  async function save(userId, input) {
    if (!validPreferenceUpdate(input, validators)) throw invalid();
    const filePath = await target(userId);
    const current = await read(filePath);
    if (current.revision !== input.revision) return { ok: false, preferences: current };
    const values = mergePreferences(current.values, input.changes);
    const preferences = { version: current.version, revision: current.revision + 1, values };
    if (!validPreferenceSnapshot(preferences, validators)) throw invalid();
    await writeFileAtomicCreatingParents({
      filePath,
      content: JSON.stringify(preferences) + "\n",
      mkdir,
      writeFile,
      rename,
      remove: rm,
    });
    return { ok: true, preferences };
  }
  return {
    async load(userId) {
      await writes.get(userId);
      return read(await target(userId));
    },
    async update(userId, input) {
      const previous = writes.get(userId) ?? Promise.resolve();
      const operation = previous.then(() => save(userId, input));
      const barrier = operation.then(
        () => undefined,
        () => undefined,
      );
      writes.set(userId, barrier);
      try {
        return await operation;
      } finally {
        if (writes.get(userId) === barrier) writes.delete(userId);
      }
    },
  };
}
