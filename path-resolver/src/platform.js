/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { filePath } from "./file-path.js";
import { isAbsolutePathForPlatform, normalizePathForPlatform } from "./path-syntax.js";

export {
  detectPathPlatform,
  isAbsolutePathForPlatform,
  normalizePathForPlatform,
} from "./path-syntax.js";
import { text } from "@noobot/shared/value";

export { PLATFORM as PATH_PLATFORMS } from "@noobot/platform-compatibility/platform";

export { filePath };
export const filePathModuleUrl = new URL("./file-path.js", import.meta.url).href;
export const PATH_VIEWS = Object.freeze({
  HOST: "host",
  SANDBOX: "sandbox",
  CLIENT: "client",
});

export const TOOL_PATH_VIEWS = Object.freeze({
  WORKSPACE_RELATIVE: "workspace-relative",
  SANDBOX_ABSOLUTE: "sandbox-absolute",
  HOST_ABSOLUTE: "host-absolute",
  VIRTUAL_RELATIVE: "virtual-relative",
  EMPTY: "",
});
export function isAbsolutePathAnyPlatform(value = "", platform = "") {
  return filePath.isAbsolute(String(value || "")) || isAbsolutePathForPlatform(value, platform);
}

export function joinPathForPlatform(basePath = "", ...segments) {
  return normalizePathForPlatform([basePath, ...segments].filter(Boolean).join("/"));
}

export function normalizeSlashPath(value = "") {
  return text(value).replaceAll("\\", "/");
}
