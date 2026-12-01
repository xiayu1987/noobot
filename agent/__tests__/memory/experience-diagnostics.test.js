/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { ExperienceManager } from "../../src/memory/experience/index.js";

for (const stage of ["daily", "weekly", "monthly", "yearly"]) {
  test(`${stage} parsing awaits diagnostic persistence and propagates write failures`, async () => {
    const writeError = new Error("diagnostic write failed");
    const writeStarted = Promise.withResolvers();
    const writeFinished = Promise.withResolvers();
    const experience = new ExperienceManager({
      experienceDir: (basePath) => basePath,
      async ensureDir() {},
      appendText() {
        writeStarted.resolve();
        return writeFinished.promise;
      },
    });
    let settled = false;
    const parsing = (
      stage === "daily"
        ? experience.parseDaily("invalid patch", { basePath: "memory" })
        : experience.normalizeDomainSummary(stage, "invalid patch", "domain", {
            basePath: "memory",
          })
    ).finally(() => {
      settled = true;
    });
    const rejection = assert.rejects(parsing, (error) => error === writeError);
    await writeStarted.promise;
    assert.equal(settled, false);
    writeFinished.reject(writeError);
    await rejection;
  });
}
