/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fork, ident } from "css-tree";

const sharedButton = /^(?:noobot-action-btn|noobot-icon-button)$/;
export const flatIconVariants = new Set([
  "noobot-flat-icon-btn",
  "noobot-flat-inline-icon-btn",
  "noobot-copy-button",
  "noobot-tail-btn",
]);
export const largeIconModifier = "noobot-icon-button--large";
const globalBoundary = new Set(["global", "v-global"]);
const vueBoundaries = ["deep", "v-deep", "slotted", "v-slotted", ...globalBoundary];
const selectorList = {
  parse() {
    return this.createSingleNodeList(this.SelectorList());
  },
};
const { parse, walk } = fork({
  pseudo: Object.fromEntries(vueBoundaries.map((name) => [name, selectorList])),
});

function isIntegrationClass(node) {
  if (node.type !== "ClassSelector") return false;
  const name = ident.decode(node.name);
  return name.startsWith("el-") || flatIconVariants.has(name) || name === largeIconModifier;
}

function isGlobalButton({ children }) {
  const first = children.first;
  return (
    first?.type === "ClassSelector" &&
    sharedButton.test(ident.decode(first.name)) &&
    !children.some((part) => part !== first && part.type !== "PseudoClassSelector")
  );
}

function isGlobalBoundaryButton(node) {
  if (node.type !== "PseudoClassSelector" && node.type !== "PseudoElementSelector") return false;
  if (!globalBoundary.has(node.name)) return false;
  const list = node.children?.first;
  return list?.type === "SelectorList" && list.children.some(isGlobalButton);
}

function targetsSharedControl(prelude) {
  if (prelude.type !== "SelectorList") return false;
  return (
    prelude.children.some(isGlobalButton) ||
    walk.find(prelude, (node) => isIntegrationClass(node) || isGlobalBoundaryButton(node)) !== null
  );
}

export function findSharedControlOverrides(css) {
  const offsets = [];
  walk(parse(css, { positions: true, parseValue: false }), {
    visit: "Rule",
    enter({ prelude }) {
      if (targetsSharedControl(prelude)) offsets.push(prelude.loc.start.offset);
    },
  });
  return offsets;
}
