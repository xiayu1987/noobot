/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { parseArgs } from "node:util";
import { resolveServiceRuntimeParamsTarget } from "../service/bootstrap/initialize-runtime-params.js";
import { migrateServiceRuntimeParams } from "../service/runtime-params-migration.js";

const { values } = parseArgs({
  options: {
    "service-dir": { type: "string" },
    "startup-context": { type: "string" },
    config: { type: "string", multiple: true },
    write: { type: "boolean" },
    startup: { type: "boolean" },
  },
});
if (!values["service-dir"])
  throw new Error("Specify --service-dir; pass external run-config exports with --config");
const { target } = await resolveServiceRuntimeParamsTarget({
  argv:
    values["startup-context"] === undefined ? [] : ["--startup-context", values["startup-context"]],
  cwd: path.resolve(values["service-dir"]),
  env: process.env,
});
const report = await migrateServiceRuntimeParams({
  ...target,
  externalConfigs: (values.config ?? []).map((file) => path.resolve(file)),
  write: values.write,
  startup: values.startup,
});
if (report) {
  const manualMode = values.write ? "write" : "check";
  const mode = values.startup ? "startup" : manualMode;
  console.log(JSON.stringify({ mode, ...report }));
}
