/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";

import { writeSync } from "node:fs";
import { realpath, mkdir, writeFile, rm } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import {
  activateRuntimeParams,
  createDefaultRuntimeParamsDocument,
} from "@noobot/shared/runtime-params";
import { ACCESSIBILITY_POLICY_VERSION } from "@noobot/execution-isolation-protocol/android-accessibility-script";
import { runAccessibilityScript } from "./agent/src/tools/execution/accessibility/runtime.js";
import { runDevice } from "./agent/src/tools/execution/runtime/device-task.js";
import { readBridgeStatus } from "./agent/src/tools/execution/runtime/android-bridge.js";

process.on("uncaughtExceptionMonitor", (error, origin) => {
  writeSync(2, JSON.stringify({ origin, error: error.stack }) + "\n");
});
activateRuntimeParams(createDefaultRuntimeParamsDocument());
process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = await realpath("../execution-bridge");
const mode = process.argv[2];
const token = process.argv[3];
assert.match(token, /^[a-f0-9]{32}$/u);
const scripts = {
  compute:
    "return {sum:args.values.reduce((a,b)=>a+b,0),globals:[typeof process,typeof require,typeof fetch]};",
  read: `const capabilities=await android.capabilities();
    const apps=Object.keys(capabilities.authorization);
    if (apps.length!==1) throw new Error("Expected a single fixture grant");
    await android.launchApp(apps[0]);
    const windows=await android.windows();
    const page=await android.snapshot(); return {capabilities,windows,page:page.info()};`,
  input: `await (await android.find({editable:true})).setText(args.text);
    const page=await android.snapshot(); const row=page.nodes.find(n=>n.label.toLowerCase()==='search');
    await page.find({id:row.id}).click(); return await android.snapshot();`,
  stale: `const page=await android.snapshot(); const row=page.nodes.find(n=>n.label.toLowerCase()==='search');
    const button=page.find({id:row.id}); await button.click();
    try { await button.click(); } catch(error) { return {code:error.code}; } throw new Error('stale accepted');`,
  capture: "return await android.screenshot();",
  events: "return await android.events.read({eventTypes:['windowContentChanged'],timeoutMs:100});",
  cancel: "return await android.events.read({timeoutMs:10000});",
  revoke: "await android.screenshot(); return await android.events.read({timeoutMs:10000});",
};
assert(Object.hasOwn(scripts, mode), "Unknown script verification mode");
const session = (await readBridgeStatus()).accessibilitySession;
assert(session, "An isolated fixture grant is required");
const root = `${await realpath("../../cache")}/accessibility-script-${token}`;
await mkdir(root);
const taskScope = randomUUID().replaceAll("-", "").repeat(2);
const controller = new AbortController();
let captures = 0;
let timer;
try {
  const result = await runAccessibilityScript(
    {
      script_body: scripts[mode],
      arguments: { values: [1, 2, 3], text: "上海天气" },
    },
    {
      signal: controller.signal,
      assertSession: async () =>
        assert.equal((await readBridgeStatus()).accessibilitySession, session),
      execute: async (params, signal) => {
        if (mode === "cancel" && params.operation === "events")
          timer = setTimeout(() => controller.abort(), 500);
        if (mode === "revoke" && params.operation === "events") {
          await writeFile(`${root}/waiting-events`, session, { flag: "wx" });
        }
        return runDevice(
          "accessibility",
          {
            ...params,
            taskScope,
            riskLevel: "critical",
            policyVersion: ACCESSIBILITY_POLICY_VERSION,
          },
          session,
          signal,
        );
      },
      publishCaptures: async (artifacts) => {
        for (const artifact of artifacts) {
          const bytes = Buffer.from(artifact.contentBase64, "base64");
          assert.equal(bytes.readUInt16BE(0), 0xffd8);
          await writeFile(`${root}/${artifact.name}`, bytes, { flag: "wx" });
          captures++;
        }
        return { captureCount: captures };
      },
    },
  );
  if (["cancel", "revoke"].includes(mode)) {
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(captures, 0);
  } else {
    assert.equal(result.ok, true, JSON.stringify(result));
    if (mode === "compute") {
      assert.equal(result.result.sum, 6);
      assert.deepEqual(result.result.globals, ["undefined", "undefined", "undefined"]);
    }
    if (mode === "stale") assert.equal(result.result.code, "STALE_NODE");
    if (mode === "capture") {
      assert.equal(captures, 1);
      assert.equal(Object.hasOwn(result.result, "jpegBase64"), false);
    }
  }
  process.stdout.write(`${JSON.stringify({ mode, ...result })}\n`);
} finally {
  clearTimeout(timer);
  await rm(root, { recursive: true });
}
