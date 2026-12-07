/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import path from "node:path";
import { config } from "dotenv";

export function readServiceStartupEnv({ cwd, env }) {
  const effectiveEnv = { ...env };
  const configuredPath = env.DOTENV_PATH;
  if (configuredPath === "") throw new TypeError("DOTENV_PATH must not be empty");
  const { error } = config({
    path: path.resolve(cwd, configuredPath ?? ".env"),
    processEnv: effectiveEnv,
    quiet: true,
    override: false,
  });
  if (error && (configuredPath !== undefined || error.code !== "ENOENT")) throw error;
  return effectiveEnv;
}
