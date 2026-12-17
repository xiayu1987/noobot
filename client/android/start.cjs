const fs = require("node:fs");
const path = require("node:path");
const root = path.dirname(__dirname);
async function start() {
  process.env.NOOBOT_PLATFORM = "android";
  process.env.NOOBOT_ANDROID_EXECUTION_BRIDGE = path.join(root, "execution-bridge");
  for (const [name, dir] of Object.entries(require("./links.json"))) {
    const link = path.join(__dirname, "node_modules", name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    const target = path.join(__dirname, dir.replaceAll("\\", "/"));
    let existing;
    try { existing = fs.lstatSync(link); }
    catch (error) { if (error.code !== "ENOENT") throw error; }
    if (existing?.isSymbolicLink() && fs.readlinkSync(link) !== target) {
      fs.unlinkSync(link);
      existing = undefined;
    }
    if (!existing) fs.symlinkSync(target, link);
  }
  process.chdir(path.join(__dirname, "service"));
  const config = path.join(root, "global.config.json");
  if (!fs.existsSync(config)) {
    const example = require("./service/config/global.config.example.json");
    example.super_admin.connect_code = require("node:crypto").randomBytes(24).toString("hex");
    example.workspace_root = path.join(root, "workspace");
    fs.writeFileSync(config, JSON.stringify(example));
  }
  process.env.NOOBOT_GLOBAL_CONFIG_PATH = config;
  const { createDefaultStartupContext } =
    await import("./service/services/startup-context-service.js");
  const ctx = createDefaultStartupContext({ cwd: process.cwd(), env: process.env });
  Object.assign(ctx.app, { platform: "android", packaged: true });
  Object.assign(ctx.paths, { frontendRoot: path.join(__dirname, "web"), userDataDir: root });
  Object.assign(ctx.service, { port: 0, host: "127.0.0.1" });
  const file = path.join(root, "context.json");
  fs.writeFileSync(file, JSON.stringify(ctx));
  process.argv.push("--startup-context", file);
  const { initializeServiceRuntimeParams } =
    await import("./service/bootstrap/initialize-runtime-params.js");
  await initializeServiceRuntimeParams({
    argv: process.argv,
    cwd: process.cwd(),
    env: process.env,
  });
  const {
    httpServer: { server },
  } = await import("./service/app-runtime.js");
  const upstream = `127.0.0.1:${server.address().port}`;
  Object.assign(process.env, {
    AGENT_PROXY_HOST: "127.0.0.1",
    AGENT_PROXY_FRONTEND_ROOT: ctx.paths.frontendRoot,
    AGENT_PROXY_UPSTREAM_HTTP_BASE: `http://${upstream}`,
    AGENT_PROXY_UPSTREAM_WS_URL: `ws://${upstream}/chat/ws`,
  });
  const { startAgentProxy } = await import("./agent-proxy/src/server/main.js");
  const proxy = await startAgentProxy({ port: 0 });
  const origin = `http://127.0.0.1:${proxy.address().port}`;
  const { user_id: userId, connect_code: connectCode } = JSON.parse(
    fs.readFileSync(config),
  ).super_admin;
  const profile = JSON.stringify({ userId, connectCode }).replaceAll("<", "\\u003c");
  const bootstrap = `<script>const profile=${profile};localStorage.setItem('noobot_user_id',profile.userId);localStorage.setItem('noobot_connection_profile',JSON.stringify(profile));location.replace('/')</script>`;
  fs.writeFileSync(path.join(root, "ready.tmp"), origin + "/\n" + bootstrap, { mode: 0o600 });
  fs.renameSync(path.join(root, "ready.tmp"), path.join(root, "ready"));
}
start().catch((e) => {
  fs.writeFileSync(path.join(root, "failure"), e.stack);
  console.error(e);
  process.exitCode = 1;
});
