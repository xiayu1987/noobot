/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fork, ident } from "css-tree";
import { parse as parseVue } from "vue/compiler-sfc";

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
const { parse, walk } = fork((config) => {
  Object.assign(
    config.pseudo,
    Object.fromEntries(vueBoundaries.map((name) => [name, selectorList])),
  );
  for (const type of ["PseudoClassSelector", "PseudoElementSelector"]) {
    const parsePseudo = config.node[type].parse;
    config.node[type].parse = function () {
      const consumeFunctionName = this.consumeFunctionName;
      this.consumeFunctionName = function consumeCanonicalPseudoName() {
        return ident.decode(consumeFunctionName.call(this)).toLowerCase();
      };
      try {
        return parsePseudo.call(this);
      } finally {
        this.consumeFunctionName = consumeFunctionName;
      }
    };
  }
  return config;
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

export function getStyleRegions(filePath, source) {
  if (!filePath.endsWith(".vue")) return [{ source, offset: 0 }];
  const { descriptor, errors } = parseVue(source, { filename: filePath, sourceMap: false });
  if (errors.length) throw new Error(`${filePath}: ${errors.join("\n")}`);
  return descriptor.styles.map(({ content, loc }) => ({
    source: content,
    offset: loc.start.offset,
  }));
}

function isNegation(node) {
  return node.type === "PseudoClassSelector" && node.name.toLowerCase() === "not";
}

export function inspectStyleSelectors(css, { allowSharedControls, allowThemeSelectors }) {
  const violations = [];
  let negationDepth = 0;
  walk(parse(css, { positions: true, parseValue: false }), {
    enter(node) {
      if (isNegation(node)) negationDepth++;
      if (node.type === "Rule" && !allowSharedControls && targetsSharedControl(node.prelude)) {
        violations.push({ rule: "sharedControl", offset: node.prelude.loc.start.offset });
      }
      if (node.type !== "AttributeSelector") return;
      const name = ident.decode(node.name.name).toLowerCase();
      if (name !== "data-theme" && !name.endsWith("|data-theme")) return;
      if (negationDepth) {
        violations.push({ rule: "inverseTheme", offset: node.loc.start.offset });
      } else if (!allowThemeSelectors) {
        violations.push({ rule: "themeLocation", offset: node.loc.start.offset });
      }
    },
    leave(node) {
      if (isNegation(node)) negationDepth--;
    },
  });
  return violations;
}
