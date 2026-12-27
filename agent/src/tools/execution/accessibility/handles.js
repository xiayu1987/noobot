/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import { accessibilityError } from "@noobot/execution-isolation-protocol/android-accessibility-script";

export function createAccessibilityHandles() {
  const pages = new Map();
  const clear = () => pages.clear();
  function bind(message, spec, params) {
    if (spec.scope === "android") {
      if (message.handle !== undefined || message.nodeId !== undefined)
        throw accessibilityError("UI_INVALID_PARAMETERS");
      return;
    }
    const current = pages.get(message.handle);
    if (!current) throw accessibilityError("STALE_NODE");
    params.snapshotId = current.snapshotId;
    if (spec.scope !== "node") {
      if (message.nodeId !== undefined) throw accessibilityError("UI_INVALID_PARAMETERS");
      return;
    }
    if (!current.nodes.some((node) => node.id === message.nodeId))
      throw accessibilityError("INVALID_NODE");
    params.nodeId = message.nodeId;
  }
  function snapshot(result) {
    if (typeof result.snapshotId !== "string" || !Array.isArray(result.nodes))
      throw accessibilityError("INVALID_NATIVE_SNAPSHOT");
    clear();
    const handle = randomUUID();
    pages.set(handle, { snapshotId: result.snapshotId, nodes: result.nodes });
    return { ...result, handle };
  }
  return { bind, snapshot, clear };
}
