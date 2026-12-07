/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

function createFixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "noobot-runtime-entry-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const copy = (file) =>
    fs.copyFileSync(new URL(`../${file}`, import.meta.url), path.join(root, file));
  const write = (file, contents, mode) =>
    fs.writeFileSync(path.join(root, file), contents, { mode });
  for (const dir of [
    "scripts/lib",
    "service",
    "client/noobot-chat",
    "agent-proxy",
    "model-proxy",
    "bin",
  ]) {
    fs.mkdirSync(path.join(root, dir), { recursive: true });
  }
  for (const file of [
    "start.sh",
    "restart-services.sh",
    "stop-services.sh",
    "close.sh",
    "scripts/runtime-process-config.sh",
    "scripts/lib/pm2-apps.cjs",
    "scripts/lib/runtime-topology-env.sh",
  ])
    copy(file);
  write("ecosystem.noobot.config.cjs", "");
  write(
    "scripts/check-workspace-runtime-dependencies.mjs",
    `
    import { existsSync } from 'node:fs';
    process.exitCode = Number(!existsSync(new URL('../node_modules/link-ready', import.meta.url)));
  `,
  );
  write(
    "scripts/lib/runtime-topology-cli.mjs",
    `
    import { appendFileSync, accessSync } from 'node:fs';
    accessSync(new URL('../../node_modules/link-ready', import.meta.url));
    appendFileSync(process.env.TRACE, 'topology\\n');
    console.log('NOOBOT_STARTUP_IDLE_SECONDS=5\\nNOOBOT_RUNTIME_LISTEN_PORTS=32123\\nCADDY_ADDR=:32123\\nAGENT_PROXY_UPSTREAM=localhost:32124');
  `,
  );
  for (const [file, source] of Object.entries({
    "project-launcher": "launcher",
    "migrate-plugin-runtime-params": "migration",
  })) {
    write(
      `scripts/${file}.mjs`,
      `import { appendFileSync } from 'node:fs'; appendFileSync(process.env.TRACE, '${source}\\n');`,
    );
  }
  write("scripts/wait-runtime-ready.mjs", "console.log('ready - listen-started');\n");
  write("scripts/validate-pm2-processes.mjs", "");
  write("bin/ss", "#!/bin/sh\necho 'LISTEN 127.0.0.1:32123 '\n", 0o700);
  write(
    "bin/npm",
    `#!/bin/bash
    set -eu
    if [[ "$*" == "--prefix $FIXTURE install --workspaces --ignore-scripts --no-audit --no-fund --no-progress" ]]; then
      echo install >> "$TRACE"
      mkdir -p "$FIXTURE/node_modules/.bin"
      touch "$FIXTURE/node_modules/link-ready"
      cp "$FIXTURE/bin/pm2-fixture" "$FIXTURE/node_modules/.bin/pm2"
    elif [[ "$*" == *'run install:openvscode-server' ]]; then
      echo openvscode >> "$TRACE"
      exit "$OPENVSCODE_EXIT"
    elif [[ "$*" == *'run build' ]]; then
      echo build >> "$TRACE"
    elif [[ "$*" != 'exec --no -- playwright install chromium' ]]; then
      echo "Unexpected npm invocation: $*" >&2
      exit 98
    fi
  `,
    0o700,
  );
  write(
    "bin/pm2-fixture",
    `#!/bin/sh
    test "$PM2_HOME" = "$FIXTURE/.pm2" || exit 97
    echo "pm2:$1" >> "$TRACE"
    if [ "$1" = jlist ]; then echo '[]'; fi
  `,
    0o700,
  );
  const trace = path.join(root, "trace");
  fs.writeFileSync(trace, "");
  return {
    root,
    run(file, env) {
      const result = spawnSync(`./${file}`, [], {
        cwd: root,
        encoding: "utf8",
        timeout: 10000,
        env: {
          ...process.env,
          PATH: `${root}/bin:${process.env.PATH}`,
          FIXTURE: root,
          TRACE: trace,
          NOOBOT_LANG: "en",
          OPENVSCODE_EXIT: "47",
          OPENVSCODE_SERVER_AUTO_DOWNLOAD: "1",
          OPENVSCODE_SERVER_REQUIRED: "0",
          PM2_LOG_ROTATE_ENABLED: "0",
          PM2_CLEAN_START: "0",
          AUTO_INSTALL_RIPGREP: "0",
          ...env,
        },
      });
      assert.ifError(result.error);
      return result;
    },
    calls: () => fs.readFileSync(trace, "utf8").trim().split("\n").filter(Boolean),
  };
}

const linux = { skip: process.platform !== "linux" };

test("close is directly executable even when there is no PM2 daemon", linux, (t) => {
  const result = createFixture(t).run("close.sh");
  assert.equal(result.status, 0, result.stderr);
});

test(
  "cold start requires workspace dependencies and propagates the OpenVSCode installer failure",
  linux,
  (t) => {
    const fixture = createFixture(t);
    const result = fixture.run("start.sh", { OPENVSCODE_SERVER_REQUIRED: "1" });
    assert.equal(result.status, 47, result.stderr);
    assert.match(result.stderr, /installation failed \(exit 47\)/);
    assert.deepEqual(fixture.calls(), ["install", "topology", "launcher", "openvscode"]);
  },
);

test("optional OpenVSCode failure is reported and cold start reaches readiness", linux, (t) => {
  const fixture = createFixture(t);
  const result = fixture.run("start.sh");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /chat service will still start.*exit_code=47/);
  assert.deepEqual(fixture.calls(), [
    "install",
    "topology",
    "launcher",
    "openvscode",
    "build",
    "migration",
    "pm2:jlist",
    "migration",
    "pm2:start",
    "pm2:jlist",
    "pm2:ls",
  ]);
});

test(
  "restart restores a missing workspace link before reading topology; stop never installs",
  linux,
  (t) => {
    const fixture = createFixture(t);
    const start = fixture.run("start.sh", { OPENVSCODE_EXIT: "0" });
    assert.equal(start.status, 0, start.stderr);
    const beforeRestart = fixture.calls().length;
    fs.unlinkSync(path.join(fixture.root, "node_modules", "link-ready"));
    const restart = fixture.run("restart-services.sh");
    assert.equal(restart.status, 0, restart.stderr);
    assert.deepEqual(fixture.calls().slice(beforeRestart), [
      "install",
      "topology",
      "migration",
      "pm2:jlist",
      "migration",
      "pm2:start",
      "pm2:jlist",
      "pm2:ls",
    ]);
    const stop = fixture.run("stop-services.sh");
    assert.equal(stop.status, 0, stop.stderr);
    assert.equal(fixture.calls().at(-1), "pm2:stop");
    const beforeFailure = fixture.calls();
    fs.unlinkSync(path.join(fixture.root, "node_modules", ".bin", "pm2"));
    const missing = fixture.run("stop-services.sh");
    assert.equal(missing.status, 1, missing.stderr);
    assert.match(missing.stderr, /Workspace PM2 executable missing/);
    assert.deepEqual(fixture.calls(), beforeFailure);
  },
);
