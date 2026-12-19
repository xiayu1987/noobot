/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createDefaultRuntimeParamsDocument } from "@noobot/shared/runtime-params";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";
import { WORKSPACE_LAYOUT, WORKSPACE_ROOT_LAYOUT } from "@noobot/workspace-protocol/layout";
import {
  appId,
  installedArtifact,
  invoke,
  open,
  polling,
  probeRuntime,
  reportDirectory,
  runAdb,
  saveReport,
  shell,
} from "./device-tools.mjs";

assert.match(appId, /^dev\.noobot\.mobile\.upgrade[a-z0-9]+$/u);
const { digest } = await installedArtifact();
const root = "files/workspace";
const params = `${root}/${WORKSPACE_ROOT_LAYOUT.RUNTIME_PARAMS_FILE}`;
const fixture = `${root}/probe-${randomUUID()}`;
const config = `${fixture}/${WORKSPACE_LAYOUT.CONFIG_FILE}`;
const current = createDefaultRuntimeParamsDocument();
const previous = JSON.stringify({ schemaVersion: 4, revision: 0, overrides: {}, history: [] });
const stop = () => invoke("shell", "am", "force-stop", appId);
const checksum = (file) => shell("sha256sum", file).split(" ")[0];
const wait = polling(timing.pollMs);
const report = [];

function stage(file, value) {
  runAdb(["shell", "-T", "run-as", appId, "sh", "-c", `'cat > ${file}'`], value);
}

async function launch(phase) {
  open();
  await wait(() => shell("test", "-s", "files/ready") === "" && probeRuntime(), timing.startupMs);
  const stored = shell("cat", params);
  report.push({ phase, schemaVersion: JSON.parse(stored).schemaVersion });
  return stored;
}

await probeRuntime();
stop();
assert.deepEqual(JSON.parse(shell("cat", params)), current);
shell("mkdir", fixture);
stage(config, "{");
stage(`${fixture}/previous`, previous);
shell("mv", `${fixture}/previous`, params);
const original = checksum(params);
for (const phase of ["blocked", "retry-blocked"]) {
  assert.equal(await launch(phase), previous);
  assert.equal(checksum(params), original);
  assert.equal(shell("cat", config), "{");
  stop();
}
shell("rm", config);
shell("rmdir", fixture);
assert.deepEqual(JSON.parse(await launch("repaired")), current);
const committed = shell("stat", "-c", "%i:%y", params);
stop();
assert.deepEqual(JSON.parse(await launch("restart")), current);
assert.equal(shell("stat", "-c", "%i:%y", params), committed);
await saveReport(await reportDirectory("upgrade"), { appId, digest, report });
