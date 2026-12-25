/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFile } from "node:fs/promises";
import { parse } from "acorn";

export async function bundleWorker(entry, externalImports) {
  const modules = new Map();
  const visiting = new Set();

  async function moduleUrl(name, parent) {
    const target = name.startsWith("./") ? new URL(name, parent) : externalImports.get(name);
    if (!target) throw new Error(`Unsupported worker import: ${name} in ${parent.href}`);
    const key = target instanceof URL ? target.href : name;
    if (modules.has(key)) return modules.get(key);
    if (visiting.has(key)) throw new Error(`Circular worker import: ${key}`);
    visiting.add(key);
    const source = target instanceof URL ? await bundle(target) : target;
    const url = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
    visiting.delete(key);
    modules.set(key, url);
    return url;
  }

  async function bundle(file) {
    const code = await readFile(file, "utf8");
    const { body } = parse(code, { sourceType: "module", ecmaVersion: "latest" });
    const parts = [];
    let offset = 0;
    for (const { source } of body) {
      if (!source || source.value.startsWith("node:")) continue;
      parts.push(
        code.slice(offset, source.start),
        JSON.stringify(await moduleUrl(source.value, file)),
      );
      offset = source.end;
    }
    parts.push(code.slice(offset));
    return parts.join("");
  }

  return bundle(entry);
}
