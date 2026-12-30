/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { randomUUID } from "node:crypto";
import {
  accessibilityError,
  validateAccessibilitySnapshot,
} from "@noobot/execution-isolation-protocol/android-accessibility-script";

export function createAccessibilityHandles() {
  let current;
  const clear = () => {
    current = undefined;
  };
  function bind(message, spec, params) {
    if (spec.scope === "android") {
      if (message.handle !== undefined || message.nodeId !== undefined)
        throw accessibilityError("UI_INVALID_PARAMETERS");
      return {};
    }
    if (!current || current.handle !== message.handle) throw accessibilityError("STALE_NODE");
    params.snapshotId = current.snapshotId;
    if (spec.scope !== "node") {
      if (message.nodeId !== undefined) throw accessibilityError("UI_INVALID_PARAMETERS");
      return { packageName: current.packageName };
    }
    const node = current.nodes.find((item) => item.id === message.nodeId);
    if (!node) throw accessibilityError("INVALID_NODE");
    params.nodeId = message.nodeId;
    return { packageName: current.packageName, node };
  }
  function snapshot(result, expectedPackageName) {
    validateAccessibilitySnapshot(result, expectedPackageName);
    const handle = randomUUID();
    current = {
      handle,
      snapshotId: result.snapshotId,
      nodes: result.nodes,
      packageName: result.packageName,
    };
    return { ...result, handle };
  }
  return { bind, snapshot, clear };
}
