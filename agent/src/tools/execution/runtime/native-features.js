/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { execFile } from "node:child_process";
import { channel } from "node:diagnostics_channel";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import path from "@noobot/path-resolver";
import { promisify } from "node:util";
import { supportsHostSubprocesses } from "@noobot/platform-compatibility/platform";
import {
  resolveBrowserExecutable,
  resolveLibreOfficeExecutable,
} from "@noobot/platform-compatibility/process";
import { TIME_THRESHOLDS } from "@noobot/shared/time-thresholds";

export async function browserPath() {
  const { chromium } = await import("playwright");
  return resolveBrowserExecutable({ playwrightExecutable: chromium.executablePath() });
}

async function run(executable, args) {
  const { stdout } = await promisify(execFile)(await executable, args, {
    timeout: TIME_THRESHOLDS.tools.nativeCapabilityGraceMs,
    windowsHide: true,
  });
  return stdout;
}

async function checkBrowser() {
  const { chromium } = await import("playwright");
  const timeout = TIME_THRESHOLDS.tools.nativeCapabilityGraceMs;
  const browser = await chromium.launch({ executablePath: await browserPath(), timeout });
  try {
    const page = await browser.newPage({ offline: true });
    await page.setContent("<title>Noobot</title>", { timeout });
    return (await page.title()) === "Noobot";
  } finally {
    await browser.close();
  }
}

async function checkDocument(root) {
  const input = path.join(root, "test.txt");
  await writeFile(input, "Noobot");
  await run(resolveLibreOfficeExecutable(), [
    `-env:UserInstallation=${pathToFileURL(path.join(root, "profile")).href}`,
    "--headless",
    "--convert-to",
    "pdf",
    "--outdir",
    root,
    input,
  ]);
  const pdf = await readFile(path.join(root, "test.pdf"), "latin1");
  return pdf.startsWith("%PDF-") && pdf.trimEnd().endsWith("%%EOF");
}

async function checkMedia(root) {
  const audio = path.join(root, "test.wav");
  await run("ffmpeg", ["-nostdin", "-f", "lavfi", "-i", "anullsrc", "-t", "0.1", audio]);
  const metadata = await run("ffprobe", ["-show_streams", "-of", "json", audio]);
  return JSON.parse(metadata).streams.some((stream) => stream.codec_type === "audio");
}

const probeFailure = channel("noobot.native.extension.failure");

async function available(feature, check, root) {
  try {
    const ok = await check(root);
    if (!ok) probeFailure.publish({ feature, reason: "invalid_output" });
    return ok;
  } catch (error) {
    probeFailure.publish({ feature, error });
    return false;
  }
}

async function probe() {
  const root = await mkdtemp(path.join(tmpdir(), "noobot-feature-"));
  try {
    const [browser, document, media] = await Promise.all([
      available("browser", checkBrowser, root),
      available("document", checkDocument, root),
      available("media", checkMedia, root),
    ]);
    return Object.freeze({ browser, document, media });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

let snapshot;
export async function nativeFeatures() {
  if (!supportsHostSubprocesses() || process.env.NOOBOT_ANDROID_NODE_PATH)
    return Object.freeze({ browser: false, document: false, media: false });
  const now = performance.now();
  if (!snapshot || now >= snapshot.until)
    snapshot = { until: now + TIME_THRESHOLDS.tools.executeScriptTimeoutMs, value: probe() };
  const current = snapshot;
  try {
    return await current.value;
  } catch (error) {
    if (snapshot === current) snapshot = undefined;
    throw error;
  }
}
