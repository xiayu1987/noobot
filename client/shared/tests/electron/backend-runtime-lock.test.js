/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createBackendRuntimeLock } from "../../scripts/backend-runtime-lock.js";
import { resolveDesktopBackendRuntimeWorkspaces } from "../../scripts/backend-runtime-workspaces.js";
import { clientFilePath as path } from "../../path-resolver.js";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

async function rootInputs() {
  const [rootPackage, rootLock] = await Promise.all(
    ["package.json", "package-lock.json"].map(async (name) =>
      JSON.parse(await readFile(path.join(repoRoot, name), "utf8")),
    ),
  );
  const runtimePackage = {
    name: "noobot-backend-runtime",
    version: rootPackage.version,
    workspaces: await resolveDesktopBackendRuntimeWorkspaces({ repoRoot }),
    overrides: rootPackage.overrides,
  };
  return { rootPackage, rootLock, runtimePackage };
}

test("backend lock preserves root resolutions and integrity without frontend workspace links", async () => {
  const inputs = await rootInputs();
  const before = JSON.stringify(inputs.rootLock);
  const lock = createBackendRuntimeLock(inputs);
  assert.equal(JSON.stringify(inputs.rootLock), before);
  assert.equal(lock.name, inputs.runtimePackage.name);
  assert.deepEqual(lock.packages[""].workspaces, inputs.runtimePackage.workspaces);
  for (const [location, entry] of Object.entries(lock.packages)) {
    if (location === "") continue;
    assert.deepEqual(entry, inputs.rootLock.packages[location], location);
    if (entry.link) assert.ok(inputs.runtimePackage.workspaces.includes(entry.resolved));
  }
  for (const workspace of ["client/windows", "client/mac", "client/noobot-chat", "client/shared"]) {
    assert.equal(lock.packages[workspace], undefined, workspace);
  }
  assert.ok(lock.packages["node_modules/langsmith"].integrity);
  assert.deepEqual(
    lock.packages["node_modules/langsmith"],
    inputs.rootLock.packages["node_modules/langsmith"],
  );
});

test("backend lock rejects unsupported or stale locks and missing runtime workspaces", async () => {
  const inputs = await rootInputs();
  for (const rootLock of [
    { ...inputs.rootLock, lockfileVersion: 2 },
    { ...inputs.rootLock, version: "0.0.0" },
  ]) {
    assert.throws(() => createBackendRuntimeLock({ ...inputs, rootLock }), /root npm v3 lockfile/);
  }
  const rootLock = structuredClone(inputs.rootLock);
  delete rootLock.packages.agent;
  assert.throws(
    () => createBackendRuntimeLock({ ...inputs, rootLock }),
    /missing from root lockfile: agent/,
  );
});

test("backend lock removes excluded workspace-local dependencies and keeps selected ones", async () => {
  const inputs = await rootInputs();
  inputs.rootLock.packages["client/windows/node_modules/example"] = { version: "1.0.0" };
  inputs.rootLock.packages["agent/node_modules/example"] = { version: "2.0.0" };
  const lock = createBackendRuntimeLock(inputs);
  assert.equal(lock.packages["client/windows/node_modules/example"], undefined);
  assert.deepEqual(lock.packages["agent/node_modules/example"], { version: "2.0.0" });
});
