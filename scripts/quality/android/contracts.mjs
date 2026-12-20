/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFileSync } from "node:fs";
import { DOMParser } from "@xmldom/xmldom";
import { DEVELOPMENT_THRESHOLDS } from "../../lib/development-thresholds.mjs";
import { countEffectiveCodeLines } from "../effective-line-count.mjs";
import { listRepositoryFiles, repositoryRoot } from "../repository-files.mjs";
import { isAndroidSource } from "./comments.mjs";

const namespace = "http://schemas.android.com/apk/res/android";
const main = "client/android/app/src/main";

function single(parent, tag, name) {
  const nodes = Array.from(parent.childNodes).filter(
    (node) =>
      node.nodeName === tag &&
      !node.namespaceURI &&
      (!name || node.getAttributeNS(namespace, "name") === name),
  );
  if (nodes.length !== 1) throw new Error(`Expected one ${tag} ${name}`);
  return nodes[0];
}

export function parseAndroidXml(source) {
  return new DOMParser({
    errorHandler(level, message) {
      throw new Error(`${level}: ${message}`);
    },
  }).parseFromString(source, "application/xml");
}

export function verifyManifest(source) {
  const document = parseAndroidXml(source);
  const manifest = single(document, "manifest", "");
  single(manifest, "uses-permission", "com.termux.permission.RUN_COMMAND");
  const application = single(manifest, "application", "");
  for (const [tag, name] of [
    ["service", ".RuntimeService"],
    ["receiver", ".TermuxResultReceiver"],
    ["receiver", ".AdbReply"],
    ["activity", ".AdbActivity"],
    ["activity", ".UbuntuActivity"],
  ]) {
    const component = single(application, tag, name);
    if (
      component.getAttributeNS(namespace, "exported") !== "false" ||
      component.getAttributeNS(namespace, "process") !== ":runtime"
    )
      throw new Error(`${name} must be private to the runtime process`);
  }
  const proof = single(application, "provider", ".AdbProof");
  if (
    proof.getAttributeNS(namespace, "process") !== ":runtime" ||
    proof.getAttributeNS(namespace, "exported") !== "true" ||
    proof.getAttributeNS(namespace, "permission") !== "android.permission.DUMP" ||
    proof.getAttributeNS(namespace, "authorities") !== "${applicationId}.adbproof"
  )
    throw new Error("Invalid AdbProof provider contract");
}

export function checkAndroidContracts(sources) {
  const limit = DEVELOPMENT_THRESHOLDS.quantity.maxEffectiveLines;
  verifyManifest(sources.get(`${main}/AndroidManifest.xml`));
  for (const [file, source] of sources) {
    if (/\.(?:[cm]?js|ts)$/u.test(file)) continue;
    const text = /\.(?:py|sh|properties|txt)$/u.test(file)
      ? source.replace(/^\s*#.*$/gmu, "")
      : source;
    const lines = countEffectiveCodeLines(text);
    if (lines > limit) throw new Error(`${file}: ${lines} effective lines exceed ${limit}`);
  }
  const init = `${main}/assets/termux-init.sh`;
  const shell = sources.get(init);
  if (!shell || !shell.trim()) throw new Error(`Missing or empty ${init}`);
}

export function androidSources() {
  const files = listRepositoryFiles(repositoryRoot, { test: isAndroidSource });
  return new Map(files.map((file) => [file, readFileSync(file, "utf8")]));
}

if (import.meta.main) checkAndroidContracts(androidSources());
