/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  CANONICAL_CONTACT,
  androidHeaderEnd,
  licenseFiles,
  withAndroidHeader,
} from "./check-source-license-headers.mjs";
import { repositoryRoot } from "./quality/repository-files.mjs";
import { isAndroidSource } from "./quality/android/comments.mjs";

const MASKED_CONTACT_LINE = /^([ \t]*(?:#|\*)?[ \t]*)Contact:[^\r\n]*x{3,}[^\r\n]*$/im;

export function repairMaskedContact(source, file = "") {
  const match = MASKED_CONTACT_LINE.exec(source);
  if (!match) return source;
  const repaired = source.replace(MASKED_CONTACT_LINE, `$1${CANONICAL_CONTACT}`);
  return match.index < androidHeaderEnd(repaired, file) ? repaired : source;
}

export function fixSourceLicenseHeaders(root, files) {
  let repaired = 0;
  for (const file of files) {
    const absolute = path.join(root, file);
    const source = fs.readFileSync(absolute, "utf8");
    const repairedSource = repairMaskedContact(source, file);
    const result = isAndroidSource(file) ? withAndroidHeader(repairedSource, file) : repairedSource;
    if (result === source) continue;
    fs.writeFileSync(absolute, result, "utf8");
    repaired += 1;
  }
  return repaired;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const files = await licenseFiles(repositoryRoot);
  const repaired = fixSourceLicenseHeaders(repositoryRoot, files);
  process.stdout.write(`[fix-source-license-headers] repaired ${repaired} license header(s)\n`);
}
