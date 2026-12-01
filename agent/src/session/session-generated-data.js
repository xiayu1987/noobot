/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath as path } from "@noobot/path-resolver";
import { text } from "@noobot/shared/value";
import { SessionTreeLocationContext } from "./session-location-resolver.js";

export const SESSION_GENERATED_DATA_DIRS = Object.freeze({
  executeScriptForeground: ".execute-script-foreground",
  executeScriptBackground: ".execute-script-background",
  fileMutations: "file-mutations",
});

export function resolveSessionGeneratedDataRoot(sessionDir = "", kind = "") {
  const normalizedSessionDir = text(sessionDir);
  const relativeDir = text(SESSION_GENERATED_DATA_DIRS[kind]);
  if (!normalizedSessionDir) throw new Error("session directory is required");
  if (!relativeDir)
    throw new Error(`unsupported session generated data kind: ${String(kind || "")}`);
  return path.join(normalizedSessionDir, relativeDir);
}

export async function resolveSessionGeneratedRecoveryRoot(persistenceScope, candidate, kind) {
  const resolver = persistenceScope?.locationResolver;
  if (!(resolver instanceof SessionTreeLocationContext))
    throw new TypeError("Recovery requires a trusted session location scope");
  const sessionId = path.basename(path.dirname(candidate));
  const scope = await resolver.sessionPathResolver.locateSessionScope(resolver.userId, sessionId);
  if (!scope?.registered) throw new TypeError("Recovery record session is not registered");
  return resolveSessionGeneratedDataRoot(scope.sessionDir, kind);
}
