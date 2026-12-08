/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { CLI_ACTION, CliUsageError, parseCliArgs } from "../../cli/cli-args.js";
import { readCliAttachments } from "../../cli/attachments.js";
import {
  resolveCliAuthInfo,
  resolveSessionTarget,
  splitStartupArgs,
} from "../../cli/session-context.js";
import { createSessionNotFoundError } from "@noobot/session-protocol";
import {
  SESSIONS_SUMMARY_SCHEMA_VERSION,
  SESSION_SUMMARY_AVAILABILITY,
} from "@noobot/session-protocol/sessions-summary";
import { SESSION_CALLER } from "@noobot/shared/session-caller";

test("send maps flags onto run preferences", () => {
  const invocation = parseCliArgs(
    [
      "-p",
      "hi",
      "-m",
      "gpt",
      "--plugin",
      "a",
      "--plugin",
      "b",
      "--confirm-level",
      "high",
      "--no-safe-confirm",
    ],
    { interactive: true },
  );
  assert.equal(invocation.action, CLI_ACTION.SEND);
  assert.equal(invocation.message, "hi");
  assert.equal(invocation.preferences.selectedModel, "gpt");
  assert.deepEqual(invocation.preferences.selectedPlugins, ["a", "b"]);
  assert.equal(invocation.preferences.safeConfirmLevel, "high");
  assert.equal(invocation.preferences.safeConfirm, false);
  assert.equal(invocation.preferences.allowUserInteraction, true);
  assert.equal(invocation.preferences.frontendThresholdsEnabled, false);
});

test("plugin quick settings use the run-preferences contract", () => {
  const selection = { "plugin:harness:analysisTurns": 6 };
  const invoke = (raw) => parseCliArgs(["--plugin-quick-settings", raw, "hi"]);
  assert.deepEqual(invoke(JSON.stringify(selection)).preferences.pluginQuickSettings, selection);
  assert.equal(parseCliArgs(["hi"]).preferences.pluginQuickSettings, undefined);
  for (const invalid of ["{", "[]", '{"analysisTurns":6}']) {
    assert.throws(() => invoke(invalid), CliUsageError);
  }
});

test("non-TTY disables interaction unless re-enabled", () => {
  assert.equal(parseCliArgs(["x"]).preferences.allowUserInteraction, false);
  assert.equal(parseCliArgs(["--interaction", "x"]).preferences.allowUserInteraction, true);
});

test("invalid combinations are usage errors", () => {
  assert.throws(() => parseCliArgs(["-c", "-r", "s1", "x"]), CliUsageError);
  assert.throws(() => parseCliArgs(["-r", "s1", "--connector", "c", "x"]), CliUsageError);
  assert.throws(() => parseCliArgs(["-o", "yaml", "x"]), CliUsageError);
  assert.throws(() => parseCliArgs(["--confirm-level", "max", "x"]), CliUsageError);
  assert.throws(() => parseCliArgs(["resume-turn", "--resume", "s1"]), /--dialog/);
  assert.throws(() => parseCliArgs(["--session", "s1", "x"]), CliUsageError);
  assert.throws(() => parseCliArgs(["--dialog", "d1", "x"]), /only allowed with resume-turn/);
  assert.throws(() => parseCliArgs(["continue", "-r", "s1", "--turn", "t1", "x"]), /resume-turn/);
  assert.throws(() => parseCliArgs(["--bogus"]), CliUsageError);
});

test("resume-turn subcommand carries continuation identity", () => {
  const invocation = parseCliArgs([
    "resume-turn",
    "--resume",
    "s1",
    "--dialog",
    "d1",
    "--turn",
    "t1",
    "go",
  ]);
  assert.equal(invocation.action, CLI_ACTION.RESUME_TURN);
  assert.equal(invocation.sessionId, "s1");
  assert.equal(invocation.dialogProcessId, "d1");
  assert.equal(invocation.turnScopeId, "t1");
  assert.equal(invocation.message, "go");
});

test("startup-context args are split in both forms", () => {
  assert.deepEqual(splitStartupArgs(["--startup-context", "/a.json", "-p", "x"]), {
    startupArgs: ["--startup-context", "/a.json"],
    cliArgs: ["-p", "x"],
  });
  assert.deepEqual(splitStartupArgs(["--startup-context=/a.json", "x"]), {
    startupArgs: ["--startup-context=/a.json"],
    cliArgs: ["x"],
  });
});

test("auth defaults to configured super admin; --user runs as that user", () => {
  const base = {
    superUserId: "admin",
    superAdminRole: "super_admin",
  };
  assert.deepEqual(resolveCliAuthInfo({ ...base, userId: "" }), {
    userId: "admin",
    role: "super_admin",
  });
  assert.deepEqual(resolveCliAuthInfo({ ...base, userId: "alice" }), {
    userId: "alice",
    role: "user",
  });
  assert.throws(() => resolveCliAuthInfo({ ...base, superUserId: "" }), CliUsageError);
});

test("session target: new, -c latest, -r existing", async () => {
  const bot = {
    session: {
      getAllSessionSummaries: async () => ({
        schemaVersion: SESSIONS_SUMMARY_SCHEMA_VERSION,
        updatedAt: "2026-05-14T00:02:00.000Z",
        sessions: [
          {
            sessionId: "s2",
            parentSessionId: "",
            caller: SESSION_CALLER.USER,
            createdAt: "2026-05-14T00:00:00.000Z",
            updatedAt: "2026-05-14T00:01:00.000Z",
            aggregateVersion: 7,
            title: "s2",
            messageCount: 0,
            lastMessage: null,
            activeTurnScopeId: "",
            availability: SESSION_SUMMARY_AVAILABILITY.AVAILABLE,
          },
        ],
      }),
      readSessionAggregateVersion: async ({ userId, sessionId }) => {
        assert.equal(userId, "u");
        if (sessionId === "s1") return 4;
        throw createSessionNotFoundError({ userId, sessionId });
      },
    },
  };
  const created = await resolveSessionTarget({ bot, userId: "u", invocation: {} });
  assert.match(created.sessionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(
    { ...created, sessionId: "" },
    {
      sessionId: "",
      aggregateVersion: 0,
      createSession: true,
    },
  );
  assert.deepEqual(
    await resolveSessionTarget({ bot, userId: "u", invocation: { continueLatest: true } }),
    { sessionId: "s2", aggregateVersion: 7, createSession: false },
  );
  assert.deepEqual(
    await resolveSessionTarget({ bot, userId: "u", invocation: { sessionId: "s1" } }),
    { sessionId: "s1", aggregateVersion: 4, createSession: false },
  );
  await assert.rejects(
    resolveSessionTarget({ bot, userId: "u", invocation: { sessionId: "missing" } }),
    /session not found/,
  );
});

test("attachments are serialized with mime type and missing files rejected", async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "noobot-cli-att-"));
  try {
    await writeFile(path.join(dir, "a.txt"), "hello");
    const [item] = await readCliAttachments(["a.txt"], { cwd: dir });
    assert.equal(item.name, "a.txt");
    assert.equal(item.mimeType, "text/plain");
    assert.equal(Buffer.from(item.contentBase64, "base64").toString(), "hello");
    await writeFile(path.join(dir, "Shot.PNG"), "png");
    await writeFile(path.join(dir, "blob"), "raw");
    const [image, blob] = await readCliAttachments(["Shot.PNG", "blob"], { cwd: dir });
    assert.equal(image.mimeType, "image/png");
    assert.equal(blob.mimeType, "application/octet-stream");
    await assert.rejects(readCliAttachments(["nope.txt"], { cwd: dir }), /not found/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
