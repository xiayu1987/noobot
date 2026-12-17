import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";
import path from "node:path";

const adb = path.join(process.env.ANDROID_HOME || "C:/Users/xiayu/AppData/Local/Android/Sdk", "platform-tools/adb.exe");
const invoke = (argumentsList) => execFileSync(adb, argumentsList, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const id = randomUUID();
const directory = new URL("./build/", import.meta.url);
await mkdir(directory, { recursive: true });
const requestFile = new URL(`${id}.json`, directory);
await writeFile(requestFile, JSON.stringify({
  id,
  executable: "/data/data/com.termux/files/usr/bin/bash",
  arguments: ["-lc", process.argv[2]],
}));
invoke(["push", requestFile.pathname.replace(/^\/(\w:)/, "$1"), `/data/local/tmp/${id}.json`]);
invoke(["shell", "run-as", "dev.noobot.mobile", "cp", `/data/local/tmp/${id}.json`, `files/execution-bridge/${id}.request.json`]);
const deadline = Date.now() + Number(process.argv[3] || 600000);
while (Date.now() < deadline) {
  let output;
  try { output = invoke(["shell", "run-as", "dev.noobot.mobile", "cat", `files/execution-bridge/${id}.result.json`]); }
  catch { await delay(1000); continue; }
  const result = JSON.parse(output);
  await writeFile(new URL(`${id}.result.json`, directory), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
  process.exitCode = result.exitCode === 0 && !result.error ? 0 : 1;
  break;
}
if (Date.now() >= deadline) throw new Error(`Termux callback deadline exceeded for ${id}. The command was not restarted.`);
