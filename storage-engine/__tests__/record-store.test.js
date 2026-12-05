/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import test from "node:test";
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  withRecordStore,
  storageRecordPath,
  StorageRecordConflict,
  StorageRecordCommitUncertain,
  StorageRecordMissing,
  StorageRecordCorrupt,
} from "../src/record-store.js";
import { getFsAdapter, setFsAdapter } from "../src/fs-adapter.js";

const lock = {
  pollMs: 5,
  timeoutMs: 5000,
  missingError: (cause) => new Error("missing", { cause }),
  identityError: () => new Error("identity"),
  busyError: () => new Error("busy"),
};
const insert = (collection, key, value) => ({ type: "insert", collection, key, value });
async function fixture(t) {
  const directory = await mkdtemp(join(tmpdir(), "record-store-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const root = join(directory, "store");
  await withRecordStore(root, { lock, writable: true, initialize: ["records", "index"] }, () => {});
  const use = (run, writable = true) => withRecordStore(root, { lock, writable }, run);
  return { root, use };
}

test("multi-key commits enforce unique indexes without partial writes and retain insertion order", async (t) => {
  const { use } = await fixture(t);
  await use(async (store) => {
    await store.commit([insert("records", "z", { name: "first" }), insert("index", "client", "z")]);
    await assert.rejects(
      store.commit([insert("records", "a", {}), insert("index", "client", "a")]),
      StorageRecordConflict,
    );
    assert.equal(await store.get("records", "a"), null);
    await store.commit([insert("records", "a", { name: "second" })]);
    await store.commit([
      { type: "replace", collection: "records", key: "z", value: { name: "updated" } },
    ]);
  });
  await use(async (store) => {
    assert.deepEqual(await store.entries("records"), [
      ["z", { name: "updated" }],
      ["a", { name: "second" }],
    ]);
    await assert.rejects(store.commit([insert("records", "x", {})]), /read only/);
  }, false);
});

test("point reads do not deserialize unrelated records or enumerate a collection", async (t) => {
  const { root, use } = await fixture(t);
  await use((store) => store.commit([insert("records", "good", 1), insert("records", "bad", 2)]));
  await writeFile(storageRecordPath(root, "records", "bad"), "broken");
  const adapter = getFsAdapter();
  setFsAdapter({
    ...adapter,
    readdir: () => {
      throw new Error("unexpected scan");
    },
  });
  try {
    await use(async (store) => {
      assert.equal(await store.get("records", "good"), 1);
      assert.equal(await store.get("records", "absent"), null);
      await assert.rejects(store.get("records", "bad"), StorageRecordCorrupt);
    }, false);
  } finally {
    setFsAdapter(adapter);
  }
});

test("persisted failures are classified separately from caller and adapter errors", async (t) => {
  const { root, use } = await fixture(t);
  const headFile = join(root, "head.json");
  const head = await readFile(headFile);
  await rm(headFile);
  await assert.rejects(
    use(() => {}),
    StorageRecordMissing,
  );
  for (const bytes of ["broken", "null", "{}"]) {
    await writeFile(headFile, bytes);
    await assert.rejects(
      use(() => {}),
      StorageRecordCorrupt,
    );
    assert.equal(await readFile(headFile, "utf8"), bytes);
  }
  await writeFile(headFile, head);
  await writeFile(join(root, "commit.json"), "null");
  await assert.rejects(
    use(() => {}),
    StorageRecordCorrupt,
  );
  await rm(join(root, "commit.json"));
  await writeFile(storageRecordPath(root, "records", "bad"), "null");
  await use(async (store) => {
    await assert.rejects(store.get("records", "bad"), StorageRecordCorrupt);
    await assert.rejects(store.entries("records"), StorageRecordCorrupt);
    await assert.rejects(store.get("invalid/name", "bad"), TypeError);
  });
  const failure = new TypeError("program error");
  await assert.rejects(
    use(() => {
      throw failure;
    }),
    (error) => error === failure,
  );
  const adapter = getFsAdapter();
  setFsAdapter({
    ...adapter,
    readFile: async () => {
      throw failure;
    },
  });
  try {
    await assert.rejects(
      use(() => {}),
      (error) => error === failure,
    );
  } finally {
    setFsAdapter(adapter);
  }
});

test("concurrent transactions serialize index claims and readers see one committed snapshot", async (t) => {
  const { use } = await fixture(t);
  const results = await Promise.allSettled(
    Array.from({ length: 8 }, (_, i) =>
      use((store) =>
        store.commit([insert("records", String(i), i), insert("index", "exclusive", String(i))]),
      ),
    ),
  );
  assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
  for (const result of results.filter(({ status }) => status === "rejected"))
    assert.ok(result.reason instanceof StorageRecordConflict);
  await use(async (store) => {
    assert.equal((await store.entries("records")).length, 1);
    const winner = results.findIndex(({ status }) => status === "fulfilled");
    assert.equal(await store.get("index", "exclusive"), String(winner));
    assert.equal(await store.get("records", String(winner)), winner);
  }, false);
});

for (const boundary of ["intent", "record", "head", "retire"]) {
  test(`recovery replays an interrupted commit at ${boundary} before exposing records`, async (t) => {
    const { root, use } = await fixture(t);
    const adapter = getFsAdapter();
    const failure = new Error(`interrupted ${boundary}`);
    let fired = false;
    const failOnce = () => {
      if (!fired) {
        fired = true;
        throw failure;
      }
    };
    setFsAdapter({
      ...adapter,
      open: async (file, ...args) => {
        if (boundary === "record" && file === storageRecordPath(root, "index", "unique"))
          failOnce();
        return adapter.open(file, ...args);
      },
      rename: async (from, to) => {
        await adapter.rename(from, to);
        if (
          (boundary === "intent" && to === join(root, "commit.json")) ||
          (boundary === "head" && to === join(root, "head.json"))
        )
          failOnce();
      },
      rm: async (file, ...args) => {
        if (boundary === "retire" && file === join(root, "commit.json")) failOnce();
        return adapter.rm(file, ...args);
      },
    });
    try {
      await assert.rejects(
        use((store) =>
          store.commit([insert("records", "a", { ok: true }), insert("index", "unique", "a")]),
        ),
        StorageRecordCommitUncertain,
      );
    } finally {
      setFsAdapter(adapter);
    }
    assert.ok(fired);
    await use(async (store) => {
      assert.deepEqual(await store.get("records", "a"), { ok: true });
      assert.equal(await store.get("index", "unique"), "a");
    }, false);
    await assert.rejects(readFile(join(root, "commit.json")), { code: "ENOENT" });
  });
}

test("invalid identity and traversal keys never access files outside their collection", async (t) => {
  const { use } = await fixture(t);
  await use(async (store) => {
    await assert.rejects(store.get("../escape", "x"), TypeError);
    await store.commit([insert("records", "../../escape", "safe")]);
    assert.equal(await store.get("records", "../../escape"), "safe");
  });
});

test("operations within one scope serialize commits and reject use after the lock is released", async (t) => {
  const { use } = await fixture(t);
  let retained;
  await use(async (store) => {
    retained = store;
    const results = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        store.commit([insert("records", String(i), i), insert("index", "exclusive", String(i))]),
      ),
    );
    assert.equal(results.filter(({ status }) => status === "fulfilled").length, 1);
    assert.deepEqual(await store.entries("records"), [["0", 0]]);
    await Promise.all([
      store.commit([{ type: "replace", collection: "records", key: "0", value: 9 }]),
      store.get("records", "0").then((value) => assert.equal(value, 9)),
    ]);
  });
  await assert.rejects(retained.get("records", "0"), /scope is closed/);
});

test("a killed writer releases its descriptor lock and recovery completes the multi-key decision", async (t) => {
  const { root, use } = await fixture(t);
  const child = spawnSync(
    process.execPath,
    [
      "--input-type=module",
      "--eval",
      `
    import { withRecordStore, storageRecordPath } from ${JSON.stringify(new URL("../src/record-store.js", import.meta.url).href)};
    import { getFsAdapter, setFsAdapter } from ${JSON.stringify(new URL("../src/fs-adapter.js", import.meta.url).href)};
    import { writeSync } from "node:fs";
    const root = process.argv[1];
    const adapter = getFsAdapter();
    setFsAdapter({ ...adapter, open: async (file, ...args) => {
      if (file === storageRecordPath(root, "index", "client")) {
        writeSync(1, "commit-interrupted");
        process.kill(process.pid, "SIGKILL");
      }
      return adapter.open(file, ...args);
    }});
    const lock = { pollMs: 5, timeoutMs: 5000, missingError: (cause) => new Error("missing", {cause}),
      identityError: () => new Error("identity"), busyError: () => new Error("busy") };
    await withRecordStore(root, {lock, writable: true}, (store) => store.commit([
      {type: "insert", collection: "records", key: "a", value: {ok: true}},
      {type: "insert", collection: "index", key: "client", value: "a"},
    ]));
  `,
      root,
    ],
    { encoding: "utf8", timeout: 10000 },
  );
  assert.ifError(child.error);
  assert.equal(child.stdout, "commit-interrupted", child.stderr);
  assert.deepEqual(
    { status: child.status, signal: child.signal },
    process.platform === "win32"
      ? { status: 1, signal: null }
      : { status: null, signal: "SIGKILL" },
    child.stderr,
  );
  await use(async (store) => {
    assert.deepEqual(await store.get("records", "a"), { ok: true });
    assert.equal(await store.get("index", "client"), "a");
  }, false);
});
