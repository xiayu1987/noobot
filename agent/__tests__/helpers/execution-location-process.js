/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { spawn } from "node:child_process";
import { once } from "node:events";

export async function startExecutionLocationProcess(t, options) {
  const publication = new URL(
    "../../src/session/partition-storage/partition-execution-publication.js",
    import.meta.url,
  );
  const journal = new URL(
    "../../src/session/partition-storage/partition-journal.js",
    import.meta.url,
  );
  const transactions = new URL(
    "../../src/session/partition-storage/partition-transactions.js",
    import.meta.url,
  );
  const cases = new URL("./partition-journal-cases.js", import.meta.url);
  const services = new URL("../../src/session/index.js", import.meta.url);
  const scopedRoots = new URL("./scoped-session-roots.js", import.meta.url);
  const cleanup = new URL("./session-services.js", import.meta.url);
  const artifacts = new URL("../../src/artifacts/index.js", import.meta.url);
  const child = spawn(
    process.execPath,
    [
      ...process.execArgv,
      "--input-type=module",
      "--eval",
      `
    import { once } from "node:events";
    import { withRecordStore } from "@noobot/storage-engine/record-store";
    import { createExecutionBatchPublisher, recoverExecutionPublication } from ${JSON.stringify(publication.href)};
    import { PartitionJournal } from ${JSON.stringify(journal.href)};
    import { PartitionTransactions } from ${JSON.stringify(transactions.href)};
    import { commitFixtureTransaction, journalTestLimits } from ${JSON.stringify(cases.href)};
    const options = JSON.parse(process.argv[1]);
    const lock = { pollMs: 5, timeoutMs: 5000,
      missingError: (cause) => new Error("missing", { cause }),
      identityError: () => new Error("identity"), busyError: () => new Error("busy") };
    async function barrier() {
      const resumed = once(process, "message");
      process.send("paused");
      await resumed;
    }
    const use = (run) => withRecordStore(options.locationRoot, { lock, writable: true }, run);
    const planner = async () => {
      if (options.pause === "planner") await barrier();
      return [{ collection: "claims", key: "start-turn", type: "insert", value: 1 }];
    };
    if (options.mode === "delete") {
      const { createPartitionSessionServices } = await import(${JSON.stringify(services.href)});
      const { AttachmentService } = await import(${JSON.stringify(artifacts.href)});
      const { TEST_SCOPED_SESSION_ROOTS } = await import(${JSON.stringify(scopedRoots.href)});
      const { executeEmptySessionCleanup } = await import(${JSON.stringify(cleanup.href)});
      const { getFsAdapter, setFsAdapter } = await import("@noobot/storage-engine/fs-adapter");
      const adapter = getFsAdapter();
      setFsAdapter({ ...adapter, rename: async (source, target) => {
        if (source === options.root) await barrier();
        return adapter.rename(source, target);
      }});
      const runtime = createPartitionSessionServices({ workspaceRoot: options.workspaceRoot }, {
        now: () => "2026-01-01T00:00:00.000Z", scopedSessionRoots: TEST_SCOPED_SESSION_ROOTS,
        maxJournals: 1, journalLimits: journalTestLimits(),
        attachmentService: new AttachmentService({ workspaceRoot: options.workspaceRoot }),
      });
      try {
        const result = await runtime.sessionTreeService.deleteSessionBranch(
          { userId: "u1", sessionIds: ["s1"] }, executeEmptySessionCleanup);
        process.send(result.ok);
      } finally { await runtime.close(); }
    } else if (options.mode === "publish") {
      const coordinatePublication = createExecutionBatchPublisher({
        workspaceDir: options.workspaceDir, sessionDirectory: options.intent.sessionDirectory,
        withStore: use, planLocationMutations: planner,
      });
      const journal = await PartitionJournal.open({ root: options.root,
        sessionId: options.intent.sessionId, coordinatePublication });
      try {
        await commitFixtureTransaction(new PartitionTransactions(journal), {
          epoch: journal.head.epoch, expectedGeneration: 0, sequence: 1,
          operationId: "start-turn", input: { turn: "first" },
          mutations: [
            { collection: "lifecycle", key: "first", owner: null, remove: true },
            { collection: "turns", key: "first", owner: null, remove: true },
            { collection: "commands", key: "start-turn", owner: null, value: { turn: "first" } },
          ], result: null,
        });
      } finally { await journal.close(); }
    } else {
      if (options.pause === "recovery") await barrier();
      const result = await recoverExecutionPublication({ intent: options.intent,
        workspaceDir: options.workspaceDir, withStore: use, planLocationMutations: planner });
      process.send(result);
    }
    process.disconnect();
  `,
      JSON.stringify(options),
    ],
    { stdio: ["ignore", "ignore", "inherit", "ipc"] },
  );
  const exited = once(child, "exit");
  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    await exited;
  });
  const message = () =>
    Promise.race([
      once(child, "message", { signal: AbortSignal.timeout(10000) }).then(([value]) => value),
      exited.then(([code, signal]) => {
        throw new Error(`Execution worker exited before reporting: ${code ?? signal}`);
      }),
    ]);
  return { child, exited, message };
}
