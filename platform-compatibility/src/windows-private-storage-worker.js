/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { createInterface } from "node:readline";

export class WindowsPrivateStorageWorker {
  constructor(operationScript) {
    this.operationScript = operationScript;
    this.worker = null;
  }

  start() {
    if (!process.env.SystemRoot) throw new Error("Private storage requires Windows SystemRoot");
    const script = `
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Console]::InputEncoding = [Text.UTF8Encoding]::new($false)
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
function Ensure-PrivateStorage($request) {
${this.operationScript}
}
while ($null -ne ($line = [Console]::ReadLine())) {
  try {
    $request = ConvertFrom-Json -InputObject $line -ErrorAction Stop
    Ensure-PrivateStorage $request
    $response = @{ ok = $true }
  } catch {
    $response = @{ ok = $false; message = $_.Exception.Message }
  }
  [Console]::WriteLine((ConvertTo-Json -InputObject $response -Compress))
}
`;
    const child = spawn(
      path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe"),
      [
        "-NoProfile",
        "-NonInteractive",
        "-EncodedCommand",
        Buffer.from(script, "utf16le").toString("base64"),
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "inherit"] },
    );
    const worker = { child, pending: [], lines: createInterface({ input: child.stdout }) };
    const fail = (error) => {
      if (this.worker === worker) this.worker = null;
      for (const request of worker.pending.splice(0)) request.reject(error);
      worker.lines.close();
      child.stdin.destroy();
      child.stdout.destroy();
      child.kill();
    };
    child.on("error", fail);
    child.stdin.on("error", fail);
    child.stdout.on("error", fail);
    child.on("close", (code, signal) => {
      fail(new Error(`Private storage worker closed (code=${code}, signal=${signal})`));
    });
    worker.lines.on("line", (line) => {
      try {
        const response = JSON.parse(line);
        if (
          typeof response.ok !== "boolean" ||
          (!response.ok && typeof response.message !== "string")
        )
          throw new Error("Invalid private storage worker response");
        const request = worker.pending.shift();
        if (!request) throw new Error("Unexpected private storage worker response");
        if (response.ok) request.resolve();
        else request.reject(new Error(response.message));
        if (!worker.pending.length) this.setReferenced(worker, false);
      } catch (error) {
        fail(error);
      }
    });
    this.worker = worker;
    return worker;
  }

  setReferenced({ child }, referenced) {
    const method = referenced ? "ref" : "unref";
    child[method]();
    child.stdin[method]();
    child.stdout[method]();
  }

  async ensure(directory, files) {
    const worker = this.worker ?? this.start();
    const request = Promise.withResolvers();
    worker.pending.push(request);
    this.setReferenced(worker, true);
    worker.child.stdin.write(`${JSON.stringify({ directory, files })}\n`);
    await request.promise;
  }
}
