/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { renderDefaultExperienceModelText } from "@noobot/memory-protocol/experience/default-model";
import { ExperienceManager } from "../../src/memory/experience/index.js";
import { StorageManager } from "../../src/memory/storage/index.js";

test("experience summary batches use one snapshot and merge concurrent model writes on failure", async (t) => {
  const basePath = await mkdtemp(path.join(tmpdir(), "noobot-experience-batch-"));
  t.after(() => rm(basePath, { recursive: true, force: true }));
  const storage = new StorageManager();
  await storage.ensureDir(storage.experienceDir(basePath));
  await storage.writeText(
    storage.experienceModelPath(basePath),
    renderDefaultExperienceModelText(),
  );
  const experience = new ExperienceManager(storage);
  const concurrent = new ExperienceManager(storage);
  const read = t.mock.method(experience, "readExperienceModel");
  t.mock.method(experience, "listDateDirs", async () =>
    Array.from({ length: 7 }, (_, index) => `2026-12-0${index + 1}`),
  );
  t.mock.method(
    experience,
    "mergeStageDocuments",
    async () =>
      new Map([
        ["first", "first note"],
        ["engineering", "second note"],
      ]),
  );
  const removeDir = t.mock.method(storage, "removeDir", async () => {});
  const failure = new Error("second summary failed");
  const { SYSTEM_PROMPT_FORMATTER_I18N } =
    await import("../../../i18n/src/agent/locales/en-US/system-prompt.js");
  await assert.rejects(
    experience.runWeeklySummaryIfNeeded({
      basePath,
      abortSignal: new AbortController().signal,
      locale: "en-US",
      promptI18n: SYSTEM_PROMPT_FORMATTER_I18N.memoryPrompt,
      invokeModel: async ({ prompt }) => {
        if (prompt.includes("first note")) {
          await concurrent.upsertExperienceModelEntries(basePath, [
            { domain: "engineering", category: "concurrent-category" },
          ]);
          return { text: 'ADD W[1] category="batch-category" experiences="note"' };
        }
        assert.match(prompt, /second note/);
        assert.doesNotMatch(prompt, /concurrent-category/);
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(read.mock.callCount(), 1);
  assert.equal(removeDir.mock.callCount(), 0);
  const { first, engineering } = await concurrent.readExperienceModel(basePath);
  assert.ok(Object.hasOwn(first, "batch-category"));
  assert.ok(Object.hasOwn(engineering, "concurrent-category"));
});
