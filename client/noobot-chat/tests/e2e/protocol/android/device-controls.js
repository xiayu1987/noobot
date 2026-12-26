/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { expect } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { ANDROID_VERIFICATION_TIME as timing } from "@noobot/shared/time-thresholds";

export function nodeBounds(node) {
  const match = /\bbounds="\[(?<left>\d+),(?<top>\d+)\]\[(?<right>\d+),(?<bottom>\d+)\]"/.exec(
    node,
  );
  if (!match) throw new Error("Missing or invalid Android UI node bounds");
  const { left, top, right, bottom } = match.groups;
  return {
    centerX: Math.floor((Number(left) + Number(right)) / 2),
    top: Number(top),
    bottom: Number(bottom),
  };
}

export function tapNode(shell, node) {
  const { centerX, top, bottom } = nodeBounds(node);
  shell("input", "tap", String(centerX), String(Math.floor((top + bottom) / 2)));
}

export function environmentControls(device) {
  const shell = (...args) => device.invoke("shell", ...args);
  const xml = `/data/local/tmp/noobot-${randomUUID()}.xml`;
  async function tap(labels, requiredText, alternate = []) {
    let target;
    await expect(() => {
      try {
        shell("uiautomator", "dump", xml);
        const tree = (shell("cat", xml).match(/<node\b[^>]+>/g) ?? []).filter((node) =>
          node.includes('package="dev.noobot.mobile.nativecheck"'),
        );
        if (requiredText)
          expect(tree.filter((node) => node.includes(`text="${requiredText}"`))).toHaveLength(1);
        const nodes = tree.filter((node) =>
          labels.some(
            (label) => node.includes(`text="${label}"`) || node.includes(`content-desc="${label}"`),
          ),
        );
        if (
          !nodes.length &&
          alternate.some((label) => tree.some((n) => n.includes(`text="${label}"`)))
        )
          return;
        expect(nodes, `Expected Android control: ${labels.join("/")}`).toHaveLength(1);
        target = nodes[0];
      } finally {
        shell("rm", "-f", xml);
      }
    }).toPass({ timeout: timing.readyMs });
    if (!target) return false;
    tapNode(shell, target);
    return true;
  }
  return {
    open: () => tap(["执行环境", "Execution environment"]),
    tap,
    back: () => shell("input", "keyevent", "KEYCODE_BACK"),
  };
}
