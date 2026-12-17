import { supportsHostSubprocesses } from "@noobot/platform-compatibility/platform";
import { probeTermux, bridgeDirectory } from "./termux-bridge.mjs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { probeNativeScriptProcess } from "../native-script-process.js";

export async function getExecutionCapabilities() {
  if (supportsHostSubprocesses()) return { provider: "local", shell: true, search: true, nativeScript: true };
  // Activation is explicit and never falls back across application UIDs.
  let selected = "android";
  try {
    selected = JSON.parse(await readFile(path.join(bridgeDirectory(), "status.json"), "utf8")).provider;
  } catch (error) {
    if (error.code !== "ENOENT" && error.message !== "execution_bridge_unavailable") throw error;
  }
  let search = false;
  const executable = process.env.NOOBOT_ANDROID_RIPGREP_PATH;
  if (executable) {
    try {
      const result = await promisify(execFile)(executable, ["--version"], { timeout: 3000 });
      search = /^ripgrep /m.test(result.stdout);
    } catch (error) {
      if (!["ENOENT", "EACCES", "ENOEXEC", "ETIMEDOUT"].includes(error.code) && !error.killed) throw error;
    }
  }
  const nativeScript = await probeNativeScriptProcess();
  if (selected !== "termux") return { provider: "android", shell: false, search, nativeScript };
  return { provider: "termux", ...await probeTermux(), search, nativeScript };
}
