/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import contract from "./startup-contract.json" with { type: "json" };
import { observeServiceStartup, createServiceStartupProjection } from "@noobot/runtime-events";

export function monitorStartup(send) {
  return observeServiceStartup(
    createServiceStartupProjection((state) =>
      send(contract.STARTUP_PROGRESS + JSON.stringify(state)),
    ),
  );
}

export async function consumeRestoreRequest(request, recover) {
  const pending = fs.statSync(request, { throwIfNoEntry: false });
  if (!pending) return recover(undefined);
  const action = fs.readFileSync(request, "utf8");
  if (!action.startsWith(contract.RESTORE_PREFIX)) {
    fs.unlinkSync(request);
    throw new Error("Invalid recovery request");
  }
  const result = await recover(action.slice(contract.RESTORE_PREFIX.length));
  fs.unlinkSync(request);
  return result;
}
