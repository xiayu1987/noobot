import path from "node:path";
import { spawn } from "node:child_process";

export function resolveNativeScriptProcess({
  env,
  runtimeEnv = process.env,
  executablePath = process.execPath,
}) {
  const androidNodePath = String(runtimeEnv.NOOBOT_ANDROID_NODE_PATH || "").trim();
  if (!androidNodePath) return { executable: executablePath, env };
  return {
    executable: androidNodePath,
    env: { ...env, LD_LIBRARY_PATH: path.dirname(androidNodePath) },
  };
}

export async function probeNativeScriptProcess({ runtimeEnv = process.env } = {}) {
  if (!runtimeEnv.NOOBOT_ANDROID_NODE_PATH) return false;
  const { executable, env } = resolveNativeScriptProcess({ env: {}, runtimeEnv });
  return new Promise((resolve) => {
    const child = spawn(executable, ["-e", "process.send({ready:true});process.disconnect()"], {
      env,
      stdio: ["ignore", "ignore", "ignore", "ipc"],
    });
    let received = false;
    const timeout = setTimeout(() => { child.kill("SIGKILL"); }, 3000);
    child.on("message", (message) => { received = message?.ready === true; });
    child.once("error", () => { clearTimeout(timeout); resolve(false); });
    child.once("close", (code) => { clearTimeout(timeout); resolve(code === 0 && received); });
  });
}
