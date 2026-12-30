/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs, {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  existsSync,
  writeFileSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import { parseAndroidXml, verifyManifest } from "./contracts.mjs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { firstRun, androidProfile } from "../../../client/android/first-run.mjs";
import { consumeRestoreRequest } from "../../../client/android/startup.mjs";
import contract from "../../../client/android/startup-contract.json" with { type: "json" };
import { checkContinuity } from "../../../client/android/heartbeat.mjs";
import { repairMaskedContact } from "../../fix-source-license-headers.mjs";
import {
  licenseHeaderViolation,
  withAndroidHeader,
  licenseFiles,
} from "../../check-source-license-headers.mjs";
import { findForbiddenComments, listSourceFiles } from "../source-comments.mjs";
import { repositoryRoot, listRepositoryFiles } from "../repository-files.mjs";
import { isAndroidSource } from "./comments.mjs";

test("accessibility consent grants scope without launching targets or revoking on launch failure", () => {
  const root = "client/android/app/src/main/java/dev/noobot/mobile/";
  const activity = readFileSync(root + "UiAccessActivity.kt", "utf8");
  const authorize = activity.match(/private fun authorize\(\) \{([\s\S]*?)\n    \}/u)?.[1];
  assert.ok(authorize);
  assert.match(
    authorize,
    /NoobotAccessibilityService\.authorize\(app, permanent, categories\)\s+if \(invalid\) return\s+finish\(\)/u,
  );
  assert.doesNotMatch(authorize, /startActivity|stopSession|catch/u);
  assert.doesNotMatch(activity, /ComponentName|makeMainActivity|launchers/u);
  const launcher = readFileSync(root + "AccessibilityLauncher.kt", "utf8");
  assert.match(activity, /queryIntentActivities\(launcherIntent\(\), 0\)/u);
  assert.match(launcher, /Intent\.CATEGORY_LAUNCHER/u);
  assert.match(launcher, /launcherIntent\(\)\.setPackage\(app\)/u);
  assert.doesNotMatch(launcher, /getLaunchIntentForPackage/u);
});

test("Android retains restore approval until commit and never replays a completed request", async (context) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-restore-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const request = join(root, contract.RESTORE_REQUEST);
  const action = contract.RESTORE_PREFIX + "fingerprint";
  writeFileSync(request, action);
  await assert.rejects(
    consumeRestoreRequest(request, () => {
      throw Object.assign(new Error("storage full"), { code: "ENOSPC" });
    }),
    { code: "ENOSPC" },
  );
  assert.equal(readFileSync(request, "utf8"), action);
  await consumeRestoreRequest(request, (approval) => assert.equal(approval, "fingerprint"));
  assert.equal(existsSync(request), false);
  await consumeRestoreRequest(request, (approval) => assert.equal(approval, undefined));
});

test("Android restore rejects links and nonregular files before recovery", async (context) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-restore-link-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  const target = join(root, "approval");
  const request = join(root, contract.RESTORE_REQUEST);
  writeFileSync(target, contract.RESTORE_PREFIX + "fingerprint");
  fs.symlinkSync(target, request);
  await assert.rejects(consumeRestoreRequest(request, () => assert.fail("unexpected recovery")));
  assert.equal(readFileSync(target, "utf8"), contract.RESTORE_PREFIX + "fingerprint");
  fs.unlinkSync(request);
  mkdirSync(request);
  await assert.rejects(
    consumeRestoreRequest(request, () => assert.fail("unexpected recovery")),
    /Invalid recovery request/,
  );
});

test("Android startup treats the ready frame as a successful launch result", () => {
  const source = readFileSync(
    "client/android/app/src/main/java/dev/noobot/mobile/Main.java",
    "utf8",
  );
  assert.match(source, /return BuildConfig\.STARTUP_READY\.equals\(frame\);/u);
  assert.match(source, /if\(!result\.get\(\)\) throw new IOException\("Node exit "\+exitCode\);/u);
  assert.doesNotMatch(
    source,
    /if\(result\.get\(\)\) throw new IOException\("Node exit "\+exitCode\);/u,
  );
});

test("ADB enrolls the connection peer only after pairing and local proof and reports handshake failures", () => {
  const root = "client/android/app/src/main/java/dev/noobot/mobile/";
  const transport = readFileSync(root + "AdbTransport.kt", "utf8");
  const session = readFileSync(root + "AdbSession.kt", "utf8");
  const pairing = transport.indexOf('check(pair("127.0.0.1", port, code))');
  const connection = transport.indexOf('connect("127.0.0.1", port)');
  const proof = transport.indexOf("AdbProof.verify(context.packageName, ::runShell)");
  const enrollment = transport.indexOf(
    "if (code != null) persistPeer(context, checkNotNull(peer.observed))",
  );
  assert(pairing > 0 && pairing < connection && connection < proof && proof < enrollment);
  assert.match(
    transport,
    /peer = AdbPeer\(if \(code != null\) null else expectedPeer\(context\)\)/u,
  );
  assert.match(
    transport,
    /finally \{\s+if \(peer.changed\) failureMessage = R.string.adb_peer_changed/u,
  );
  assert.match(
    session,
    /status.value = R.string.adb_busy\s+AdbNotice.show\(app, R.string.adb_busy\)/u,
  );
  assert.match(
    session,
    /\.onFailure \{ android.util.Log.w\("NoobotExecution", "ADB connection failed", it\) \}/u,
  );
});

test("ADB exposes connection reset outside status branches and clears pending state on a cold start", () => {
  const root = "client/android/app/src/main/java/dev/noobot/mobile/";
  const activity = readFileSync(root + "AdbActivity.kt", "utf8");
  const session = readFileSync(root + "AdbSession.kt", "utf8");
  assert.match(activity, /\}\s+forgetConnection\(\)\s+developmentSettings\(\)/u);
  assert.equal(
    activity.match(/environmentAction\(Strings.text\(R.string.adb_forget\)/gu)?.length,
    1,
  );
  assert.match(
    activity,
    /if \(confirming\) confirmAction\([^{}]*destructive = true,\s+dismiss = \{ confirming = false \},\s+\) \{ AdbSession\.forget\(this@AdbActivity\) \}/u,
  );
  const layout = readFileSync(root + "PageLayout.kt", "utf8");
  assert.match(
    layout,
    /fun confirmAction\([\s\S]*?confirmButton = \{\s+TextButton\(onClick = \{ dismiss\(\); onConfirm\(\) \}\)/u,
  );
  assert.match(
    session,
    /fun forget\(context: Context\) \{\s+application = context.applicationContext\s+disconnect\(\)/u,
  );
  assert.match(
    session,
    /"Could not delete ADB connection information", it\)\s+R.string.adb_forget_error/u,
  );
  assert.match(
    session,
    /fun begin\(context: Context\) \{\s+application = context.applicationContext\s+disconnect\(\)/u,
  );
  assert.match(
    session,
    /val app = context.applicationContext\s+application = app\s+disconnect\(\)/u,
  );
  assert.match(session, /nonce.isEmpty\(\) \|\| storedNonce != nonce -> false/u);
  assert.match(activity, /\.setAuthenticationRequired\(true\)/u);
});

test("device checks pin synchronous and streamed commands to the resolved ADB device", (t) => {
  const directory = mkdtempSync(join(tmpdir(), "noobot-device-tools-"));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const metadata = join(directory, "metadata.json");
  writeFileSync(
    metadata,
    JSON.stringify({ applicationId: "dev.noobot.mobile", variantName: "debug" }),
  );
  execFileSync(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `
    import assert from "node:assert/strict";
    import childProcess from "node:child_process";
    import { promisify } from "node:util";
    import { syncBuiltinESMExports } from "node:module";
    const calls = [];
    childProcess.execFileSync = (binary, args) => {
      calls.push(args);
      return args[0] === "get-serialno" ? "selected-device\\n" : "ok\\n";
    };
    childProcess.execFile = (binary, args, options, callback) => {
      calls.push(args);
      return { stdin: { end(source) {
        assert(source.includes("runDeviceCheck"));
        callback(null, "{}", "");
      } } };
    };
    childProcess.execFile[promisify.custom] = (...args) => {
      let child;
      const promise = new Promise((resolve) => {
        child = childProcess.execFile(...args, (error, stdout, stderr) => resolve({ stdout, stderr }));
      });
      promise.child = child;
      return promise;
    };
    syncBuiltinESMExports();
    const url = new URL("./client/android/device-tools.mjs", import.meta.url);
    const tools = await import(url);
    process.env.ANDROID_SERIAL = "different-device";
    assert.equal(tools.invoke("get-serialno"), "ok");
    await tools.runDeviceCheck("/data/app/test", url, ["android"], 1000);
    assert.deepEqual(calls[0], ["get-serialno"]);
    assert.equal(calls.length, 3);
    for (const args of calls.slice(1)) assert.deepEqual(args.slice(0, 2), ["-s", "selected-device"]);
    childProcess.execFileSync = () => "unknown\\n";
    syncBuiltinESMExports();
    await assert.rejects(import(url + "?unknown"), /identify a target device/);
    childProcess.execFileSync = () => { throw new Error("more than one device"); };
    syncBuiltinESMExports();
    await assert.rejects(import(url + "?ambiguous"), /more than one device/);
  `,
    ],
    {
      cwd: repositoryRoot,
      env: { ...process.env, NOOBOT_ANDROID_APK_METADATA: metadata },
      encoding: "utf8",
    },
  );
});
test("a fresh heartbeat cannot hide an expired sample or a clock jump", () => {
  const previous = { observedAt: 100, updatedAt: 98 };
  const check = (observedAt, updatedAt) => checkContinuity(previous, { observedAt, updatedAt }, 5);
  check(101, 98);
  check(102, 101);
  for (const pair of [
    [103, 103],
    [200, 200],
    [100, 99],
    [101, 97],
    [102, 103],
  ])
    assert.throws(() => check(...pair), /continuity/u);
});
test("manifest rejects misplaced permissions and exported runtime components", () => {
  const xml = readFileSync("client/android/app/src/main/AndroidManifest.xml", "utf8");
  verifyManifest(xml.replaceAll("android:", "a:").replace("xmlns:android", "xmlns:a"));
  const permission = '<uses-permission android:name="com.termux.permission.RUN_COMMAND"/>';
  assert.throws(
    () => verifyManifest(xml.replace(permission, `<!--${permission}-->`)),
    /RUN_COMMAND/u,
  );
  for (const name of [
    "RuntimeService",
    "TermuxResultReceiver",
    "UbuntuActivity",
    "AdbReply",
    "AdbActivity",
  ]) {
    const start = xml.indexOf(`android:name=".${name}"`);
    const changed =
      xml.slice(0, start) + xml.slice(start).replace('exported="false"', 'exported="true"');
    assert.throws(() => verifyManifest(changed), /private/u);
  }
  for (const value of ["android.permission.DUMP", "${applicationId}.adbproof"])
    assert.throws(() => verifyManifest(xml.replace(value, "invalid")), /AdbProof/u);
});

test("Termux setup preserves unrelated settings and is idempotent", (t) => {
  const home = mkdtempSync(join(tmpdir(), "termux-init-"));
  t.after(() => {
    execFileSync("bash", ["--noprofile", "--norc"], {
      cwd: dirname(home),
      env: { PATH: process.env.PATH },
      input: `set -eu\nrm -rf -- "./${basename(home)}"\n`,
    });
    assert.equal(existsSync(home), false);
  });
  mkdirSync(join(home, ".termux"));
  const file = join(home, ".termux", "termux.properties");
  writeFileSync(file, "allow-external-apps=false\n allow-external-apps: false\nother=1");
  const script = readFileSync("client/android/app/src/main/assets/termux-init.sh", "utf8");
  for (let index = 0; index < 2; index++) {
    execFileSync("bash", ["--noprofile", "--norc"], {
      cwd: dirname(home),
      env: { PATH: process.env.PATH },
      input: `export HOME="$PWD/${basename(home)}"\ntermux-reload-settings() { touch reloaded; }\n${script}`,
    });
    assert(existsSync(join(home, "reloaded")));
    rmSync(join(home, "reloaded"));
    assert.equal(readFileSync(file, "utf8"), "other=1\nallow-external-apps = true\n");
  }
});

test("native setup rejects incomplete input, persists once and skips later launches", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-setup-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const template = JSON.parse(readFileSync("service/config/global.config.example.json", "utf8"));
  const published = Promise.withResolvers();
  const pending = firstRun(root, () => template, published.resolve);
  const ready = join(root, "ready");
  await Promise.race([published.promise, pending]);
  const [base, payload] = readFileSync(ready, "utf8").split("\nsetup:");
  const { models, nonce } = JSON.parse(payload);
  const send = (data) =>
    fetch(`${base}setup`, {
      method: "POST",
      headers: { origin: new URL(base).origin, "x-setup": nonce },
      body: JSON.stringify(data),
    });
  assert.equal((await send({})).status, 400);
  const config = join(root, "global.config.json");
  assert(!existsSync(config));
  const fields = {
    user: "tester",
    code: "test-only",
    language: "en-US",
    model: models[0].alias,
    key: "fixture",
    address: "https://example.invalid/v1",
  };
  assert.equal((await send({ ...fields, address: "" })).status, 400);
  assert.equal((await send({ ...fields, model: "unknown" })).status, 400);
  assert.equal((await send({ ...fields, user: "admin" })).status, 400);
  assert.equal((await send({ ...fields, language: "invalid" })).status, 400);
  const journal = join(root, ".setup-rollback");
  const params = join(root, "workspace", "config-params.json");
  mkdirSync(join(root, "workspace"));
  writeFileSync(params, "{}\n");
  const rename = fs.renameSync;
  const fault = t.mock.method(fs, "renameSync", (from, to) => {
    if (to === config) throw new Error("failed commit");
    rename(from, to);
  });
  const failed = await send(fields);
  fault.mock.restore();
  const cleanup = t.mock.method(fs, "unlinkSync", () => {
    throw Object.assign(new Error("cleanup failed"), { code: "EIO" });
  });
  const previous = readFileSync(params, "utf8");
  const response = await send(fields);
  cleanup.mock.restore();
  assert.equal(failed.status, 500);
  assert.equal(previous, "{}\n");
  assert(existsSync(journal));
  assert.equal(response.status, 204);
  assert.equal(await pending, config);
  const saved = JSON.parse(readFileSync(config, "utf8"));
  assert.equal(saved.super_admin.user_id, "tester");
  assert.equal(saved.preferences.language, fields.language);
  assert.equal(saved.security.execution_isolation.mode, "host");
  assert(!existsSync(ready));
  saved.security.execution_isolation.mode = "sandbox";
  saved.super_admin.user_id = template.super_admin.user_id;
  writeFileSync(config, JSON.stringify(saved));
  assert.equal(await firstRun(root, () => assert.fail("unexpected template load")), config);
  assert.deepEqual(JSON.parse(readFileSync(config, "utf8")), saved);
  assert(!existsSync(journal));
  assert.notEqual(readFileSync(params, "utf8"), previous);
  assert(!existsSync(ready));
});

test("Android translations cover the same keys and formatting arguments", () => {
  function catalog(folder) {
    const xml = readFileSync(`client/android/app/src/main/res/${folder}/strings.xml`, "utf8");
    const keys = new Map();
    const names = new Set();
    for (const node of Array.from(parseAndroidXml(xml).getElementsByTagName("string"))) {
      const name = node.getAttribute("name");
      const value = node.textContent;
      assert(name && !names.has(name), name);
      names.add(name);
      assert(value.trim(), name);
      if (node.getAttribute("translatable") === "false") {
        assert.equal(folder, "values", name);
        continue;
      }
      const args = value.match(/%\d+\$[sd]/g) ?? [];
      assert.equal(args.length, value.split("%").length - 1, name);
      keys.set(name, args.sort());
    }
    assert(keys.size > 0);
    return keys;
  }
  assert.deepEqual(catalog("values-zh"), catalog("values"));
});

test("interrupted setup restores previous parameters before loading the template", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-rollback-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "workspace"));
  const params = join(root, "workspace", "config-params.json");
  const journal = join(root, ".setup-rollback");
  for (const previous of [null, "{}\n"]) {
    writeFileSync(journal, JSON.stringify(previous));
    writeFileSync(params, "partial");
    const launch = firstRun(root, () => {
      throw new Error("template load");
    });
    if (previous === null) await assert.rejects(launch, /template load/u);
    else assert.equal(await launch, join(root, "global.config.json"));
    assert(!existsSync(journal));
    if (previous === null) assert(!existsSync(params));
    else assert.equal(readFileSync(params, "utf8"), previous);
  }
});

test("lost configuration never reinitializes an existing user workspace", async (context) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-existing-"));
  context.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "workspace", "existing"), { recursive: true });
  const config = await firstRun(root, () => assert.fail("unexpected setup"));
  assert.equal(config, join(root, "global.config.json"));
  assert(!existsSync(config));
  assert(!existsSync(join(root, "ready")));
});

test("existing config reaches standard upgrades before Android validates the login profile", async (t) => {
  const root = mkdtempSync(join(tmpdir(), "noobot-invalid-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const config = join(root, "global.config.json");
  for (const text of ["{", "{}", '{"super_admin":{"user_id":"test","connect_code":""}}']) {
    writeFileSync(config, text);
    assert.equal(await firstRun(root, () => assert.fail("unexpected template load")), config);
    assert.throws(() => androidProfile(JSON.parse(text)), /JSON|administrator/u);
    assert.equal(readFileSync(config, "utf8"), text);
  }
  const { normalizeKnownConfigKeys } = await import("@noobot/agent-config-protocol");
  const document = { super_admin: { user_id: "test", connect_code: "live" } };
  assert.throws(() => androidProfile(document), /administrator/u);
  assert.deepEqual(androidProfile(normalizeKnownConfigKeys(document)), {
    userId: "test",
    connectCode: "live",
  });
});

test("Android first party files reach both global checks", async () => {
  const headers = new Set(await licenseFiles(repositoryRoot));
  const comments = new Set(listSourceFiles(repositoryRoot));
  const androidFiles = listRepositoryFiles(repositoryRoot, /^client\/android\//u);
  for (const file of androidFiles.filter((path) => path.includes("/vendor/"))) {
    assert(!headers.has(file), file);
    assert(!comments.has(file), file);
  }
  const files = androidFiles.filter(
    (file) =>
      !/\/(?:\.kotlin|\.gradle|vendor)\//u.test(file) &&
      !/\/(?:build|gradle\/wrapper\/.*|gradlew(?:\.bat)?|[^/]+\.(?:md|json|sha256))$/u.test(file),
  );
  assert(files.some((file) => file.endsWith("/MainCompose.kt")));
  for (const file of files) {
    assert(isAndroidSource(file), file);
    assert(headers.has(file), file);
    assert(comments.has(file), file);
  }
});
test("Android directives stay first even without a newline", () => {
  for (const [name, directive, body] of [
    ["a.sh", "#!/bin/sh", ""],
    ["a.xml", '<?xml version="1.0"?>', "<a/>"],
    ["a.html", "<!doctype html>", "<html></html>"],
  ]) {
    const file = "client/android/" + name;
    const fixed = withAndroidHeader(directive + body, file);
    assert(fixed.startsWith(directive + "\n"));
    assert(fixed.endsWith(body));
    assert.equal(withAndroidHeader(fixed, file), fixed);
    assert.equal(licenseHeaderViolation(fixed, file), "");
  }
});

test("contact repair never edits a multiline string in the body", () => {
  const file = "client/android/a.py";
  const source = withAndroidHeader('text = """\nContact: xxx\n"""\n', file);
  assert.equal(repairMaskedContact(source, file), source);
  assert.equal(repairMaskedContact(source.replace(/Contact:.*/u, "Contact: xxx"), file), source);
});

test("Android body comments cannot claim a license exemption", () => {
  const file = "client/android/a.kt";
  const source = withAndroidHeader("val x = 1\n", file);
  for (const text of ["Copyright", "Contact:", "SPDX-License-Identifier: MIT"]) {
    assert.equal(findForbiddenComments(source + "// " + text, file).length, 1);
  }
});

test("Android header repair preserves directives and rejects broken contact lines", () => {
  for (const [name, body, note] of [
    ["a.kt", 'val url="https://example.org"', "// note"],
    ["a.java", "class A {}", "/** note */"],
    ["a.c", "#include <stdio.h>", "/* note */"],
    ["a.gradle", "plugins {}", "// note"],
    ["a.py", "#!/usr/bin/python3\r\nx=1", "# note"],
    ["a.sh", "#!/bin/sh\necho yes", "# note"],
    ["CMakeLists.txt", "project(a)", "# note"],
    ["a.properties", "a=b", "# note"],
    ["a.xml", '<?xml version="1.0"?>\n<a/>', "<!-- note -->"],
    ["first-run.html", "<!doctype html>\n<script>const setup={};</script>", "<!-- note -->"],
  ]) {
    const file = "client/android/" + name;
    const fixed = withAndroidHeader(body, file);
    assert(licenseHeaderViolation(body, file));
    assert(licenseHeaderViolation(fixed.replace("Contact:", "Invalid:"), file));
    assert.equal(licenseHeaderViolation(fixed, file), "");
    assert.equal(withAndroidHeader(fixed, file), fixed);
    assert.equal(findForbiddenComments(fixed, file).length, 0, file);
    assert.equal(findForbiddenComments(fixed + "\n" + note, file).length, 1, file);
  }
});
