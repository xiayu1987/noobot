import { randomUUID } from "node:crypto";
import { readFile, writeFile, rename, rm, mkdir, readdir } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

export function bridgeDirectory() {
  const directory = process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE;
  if (!directory) throw new Error("execution_bridge_unavailable");
  return directory;
}

export async function bridgeStatus() {
  try {
    const status = JSON.parse(await readFile(path.join(bridgeDirectory(), "status.json"), "utf8"));
    return status.provider === "termux" && status.installed === true && status.authorized === true && Math.abs(Date.now() - status.updatedAt) < 5000;
  } catch (error) {
    if (error.code === "ENOENT" || error.message === "execution_bridge_unavailable") return false;
    throw error;
  }
}

export async function launchTermux(executable, argumentsList) {
  const id = randomUUID();
  const directory = bridgeDirectory();
  await mkdir(directory, { recursive: true });
  const request = path.join(directory, `${id}.request.json`);
  const temporary = `${request}.tmp`;
  await writeFile(temporary, JSON.stringify({ id, executable, arguments: argumentsList, expiresAt: Date.now() + 5000 }), { mode: 0o600 });
  await rename(temporary, request);
  const resultFile = path.join(directory, `${id}.result.json`);
  return {
    id,
    async inspect() {
      try { return JSON.parse(await readFile(resultFile, "utf8")); }
      catch (error) { if (error.code === "ENOENT") return null; throw error; }
    },
    async cleanup() {
      await Promise.all([rm(request, { force: true }), rm(resultFile, { force: true })]);
    },
  };
}

export async function inspectTermuxExecution(id) {
  if (typeof id !== "string" || !/^[a-f0-9-]{36}$/.test(id)) throw new Error("execution_id_invalid");
  const directory = bridgeDirectory();
  const read = async (suffix) => {
    try { return JSON.parse(await readFile(path.join(directory, `${id}.${suffix}.json`), "utf8")); }
    catch (error) { if (error.code === "ENOENT") return null; throw error; }
  };
  return { state: await read("state"), result: await read("result") };
}

/** Returns persisted executions for inspection only; it never resubmits commands. */
export async function listRecoverableTermuxExecutions() {
  const directory = bridgeDirectory();
  let names;
  try { names = await readdir(directory); }
  catch (error) { if (error.code === "ENOENT") return []; throw error; }
  const ids = names.filter((name) => /^[a-f0-9-]{36}\.state\.json$/.test(name))
    .map((name) => name.slice(0, -".state.json".length));
  const records = await Promise.all(ids.map(async (id) => ({ id, ...(await inspectTermuxExecution(id)) })));
  return records.filter(({ state }) => state && !["completed", "failed"].includes(state.state));
}

export async function probeTermux() {
  if (!await bridgeStatus()) return { shell: false, node: false, nativeScript: false, search: false };
  const handle = await launchTermux("/data/data/com.termux/files/usr/bin/bash", ["-c", "command -v bash node python git rg ffmpeg magick sqlite3"]);
  try {
    for (let attempt = 0; attempt < 40; attempt++) {
      const result = await handle.inspect();
      if (result) {
        const available = String(result.stdout || "").trim().split(/\r?\n/).map((value) => path.posix.basename(value));
        return { shell: available.includes("bash") && available.includes("node"), node: available.includes("node"),
          nativeScript: false, search: false, commands: available };
      }
      await delay(100);
    }
    return { shell: false, node: false, nativeScript: false, search: false };
  } finally { await handle.cleanup(); }
}
