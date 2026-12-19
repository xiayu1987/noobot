/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { link, readFile, writeFile, rename, rm, stat } from "node:fs/promises";
import {
  publishFileExclusive,
  writeFileAtomic,
} from "@noobot/platform-compatibility/atomic-file-write";
import { resolveGlobalConfigPath } from "@noobot/runtime-topology-protocol/workspace-root";
import { CONFIG_COMMIT_DEFERRED } from "@noobot/runtime-events";

export function resolveServiceGlobalConfigPath({
  filePath = "",
  cwd = process.cwd(),
  env = process.env,
} = {}) {
  return resolveGlobalConfigPath({ serviceDir: cwd, filePath, env });
}

export function createServiceGlobalConfigSource({
  filePath = "",
  cwd = process.cwd(),
  env = process.env,
  readFileFn = readFile,
} = {}) {
  const resolvedPath = resolveServiceGlobalConfigPath({ filePath, cwd, env });
  let pendingCommit;
  return {
    name: "service-file-source",
    deferUpgradeCommit(document, cause) {
      pendingCommit = structuredClone(document);
      return { code: CONFIG_COMMIT_DEFERRED, cause: cause.code };
    },
    async loadRawConfig() {
      if (pendingCommit) return structuredClone(pendingCommit);
      return JSON.parse(await readFileFn(resolvedPath, "utf8"));
    },
    async saveRawConfig(document, { createOnly = false, expectedContent } = {}) {
      if (pendingCommit) {
        throw Object.assign(new Error("Global config upgrade pending; restart to retry"), {
          code: CONFIG_COMMIT_DEFERRED,
          statusCode: 503,
        });
      }
      const mode = createOnly ? 0o600 : (await stat(resolvedPath)).mode;
      await writeFileAtomic({
        filePath: resolvedPath,
        content: `${JSON.stringify(document, null, 2)}\n`,
        writeFile: (temporary, content, encoding) =>
          writeFile(temporary, content, { encoding, mode: mode & 0o777 }),
        async rename(temporary, target) {
          if (createOnly) return publishFileExclusive(temporary, target, { link, remove: rm });
          if (expectedContent && !expectedContent.equals(await readFile(target))) {
            throw new Error("Global configuration changed before publication");
          }
          await rename(temporary, target);
        },
        remove: rm,
      });
    },
    getResolvedPath() {
      return resolvedPath;
    },
  };
}
