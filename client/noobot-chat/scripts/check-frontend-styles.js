/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { OffsetToLocation } from "css-tree";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { RESPONSIVE_MEDIA } from "@noobot/client-shared/styles/responsive-breakpoints";
import { text } from "@noobot/shared/value";
import { discoverPluginFrontendDirectories } from "./plugin-frontend-directories.js";
import {
  flatIconVariants,
  getStyleRegions,
  inspectStyleSelectors,
  largeIconModifier,
} from "./style-selectors.js";

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const repoRoot = path.resolve(projectRoot, "../..");
const sharedIntegrationRoot = path.join(repoRoot, "client/shared/styles/integrations");
const sharedDrawerStyles = path.join(sharedIntegrationRoot, "element-plus-drawers.css");
const sharedOverlayStyles = path.join(sharedIntegrationRoot, "element-plus-overlays.css");
const sharedTabStyles = path.join(sharedIntegrationRoot, "element-plus-tabs.css");
const overlayContracts = [
  {
    component: "SideDrawer",
    tags: /<(?<tag>el-drawer|ElDrawer|SideDrawer|side-drawer)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
    rawTags: /^(?:el-drawer|ElDrawer)$/,
    layout:
      /\s(?::|v-bind:)?(?:size|direction|resizable|append-to-body|appendToBody|append-to|appendTo|header-class|headerClass|body-class|bodyClass|footer-class|footerClass|style)(?=[\s=/>])/,
    chrome:
      /\.(?:el-drawer|noobot-side-drawer)(?![\w-])|\.el-drawer__|\.noobot-side-drawer--|--el-drawer-[\w-]+\s*:/,
    styleFiles: [sharedDrawerStyles, sharedOverlayStyles],
  },
  {
    component: "ModalDialog",
    tags: /<(?<tag>el-dialog|ElDialog|ModalDialog|modal-dialog)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
    rawTags: /^(?:el-dialog|ElDialog)$/,
    layout:
      /\s(?::|v-bind:)?(?:width|top|fullscreen|append-to-body|appendToBody|append-to|appendTo|class|style)(?=[\s=/>])/,
    chrome:
      /\.(?:el-dialog|noobot-modal-dialog)(?![\w-])|\.el-dialog__|\.noobot-modal-dialog--|--el-dialog-[\w-]+\s*:/,
    styleFiles: [sharedOverlayStyles],
  },
].map((contract) => ({
  ...contract,
  filePath: path.join(repoRoot, `client/shared/ui/${contract.component}.vue`),
}));
const sharedChromeContracts = [
  ...overlayContracts,
  {
    component: "noobot-flat-soft-btn",
    chrome: /\.noobot-flat-soft-btn(?![\w-])/,
    styleFiles: [path.join(sharedIntegrationRoot, "element-plus-buttons.css")],
  },
  {
    component: "noobot-tabs",
    chrome: /\.(?:el-tabs|el-tab-pane)(?![\w-])|\.(?:el-tabs__|el-tabs--)|--el-tabs?-[\w-]+\s*:/,
    styleFiles: [sharedTabStyles],
  },
];
const sourceRoots = [
  path.join(projectRoot, "src"),
  path.join(repoRoot, "client/shared/ui"),
  path.join(repoRoot, "client/shared/styles"),
  path.join(repoRoot, "client/startup/src"),
  ...discoverPluginFrontendDirectories(path.join(repoRoot, "plugin")),
];
const inspectedExtensions = new Set([".css", ".js", ".jsx", ".ts", ".tsx", ".vue"]);
const tokenRoots = [
  path.join(projectRoot, "src/shared/styles/tokens"),
  path.join(repoRoot, "client/shared/styles/tokens"),
];
const themeTokenRoots = tokenRoots.map((root) => path.join(root, "theme"));
const typographySources = [path.join(repoRoot, "client/shared/styles/tokens/typography.css")];
const typographyTemplateFiles = [path.join(projectRoot, "src/shared/utils/markdown-copy.js")];
const tokenLocations = [...tokenRoots, ...typographyTemplateFiles];
const typographyDeclaration =
  /(?<![-\w])["']?(?<property>--[\w-]*(?:font|line-height|letter-spacing)[\w-]*|font|font-family|font-size|font-weight|line-height|letter-spacing)["']?\s*:\s*(?:"(?<quotedValue>[^"]*)"|(?<plainValue>[^;{}]+))/g;
const allowedTypographyValue = /^(?:var\(--[\w-]+\)|inherit|initial|unset|0)$/;
const sharedLayoutToken =
  /(?<![-\w])--noobot-(?:content-[\w-]+|side-panel-[\w-]+|workspace-(?:head|empty)-padding|msg-(?:list-[\w-]+|bubble-pad-[xy]))\s*:/;
const formContractFiles = [
  {
    filePath: path.join(repoRoot, "client/shared/styles/integrations/element-plus.css"),
    selectors: [
      ".el-input__wrapper",
      ".el-textarea__inner",
      ".el-select__wrapper",
      ".el-input-number",
      ".el-switch",
      ".el-checkbox",
      ".el-radio",
      ".el-slider",
      ".el-form-item__label",
      ".el-form-item__error",
      ".el-checkbox__inner",
    ],
  },
  {
    filePath: sharedOverlayStyles,
    selectors: [".el-drawer", ".noobot-modal-dialog.el-dialog", ".el-message-box", ".el-collapse"],
  },
  {
    filePath: sharedDrawerStyles,
    selectors: [
      ".noobot-side-drawer > .el-drawer__header",
      ".noobot-side-drawer > .el-drawer__body",
      ".noobot-side-drawer--content-scroll > .el-drawer__body",
    ],
  },
  {
    filePath: sharedTabStyles,
    selectors: [
      ".noobot-tabs > .el-tabs__header .el-tabs__item:focus-visible",
      ".noobot-tabs--wrap > .el-tabs__header .el-tabs__nav",
      ".noobot-tabs--contained > .el-tabs__content",
    ],
  },
  {
    filePath: path.join(repoRoot, "client/shared/styles/integrations/element-plus-mobile.css"),
    selectors: [".noobot-select-popper", ".noobot-dropdown-popper"],
  },
];
const iconButtonContract = {
  filePath: path.join(repoRoot, "client/shared/styles/integrations/element-plus-buttons.css"),
  rules: [
    {
      label: "shared icon button shape",
      pattern:
        /\.noobot-icon-button\s*,\s*\.el-button\.noobot-icon-button\s*\{(?=[^}]*border-radius\s*:\s*var\(--noobot-radius-circle\))(?=[^}]*aspect-ratio\s*:\s*1)(?=[^}]*padding\s*:\s*0)[^}]*\}/s,
    },
  ],
};
const iconButtonVariantClasses = [...flatIconVariants, largeIconModifier];
const violations = [];
const checks = [
  ["do not suppress the shared focus outline", /(?<![-\w])outline\s*:\s*(?:none|0)(?=\s|[;}]|$)/i],
  ["transition: all is forbidden", /\btransition(?:-property)?\s*:\s*all\b/i],
  [
    "literal border radius must use a design token",
    /\bborder-radius\s*:\s*[^;\n}]*(?:\d+px|\d+%)/i,
  ],
  ["literal hex color must be declared in a token location", /#[0-9a-f]{3,8}\b/i],
  ["literal rgb color must be declared in a token location", /\brgba?\(\s*\d/i],
];

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function isTokenDeclaration(filePath, line) {
  if (!tokenLocations.some((location) => isInside(location, filePath))) return false;
  return /^\s*--[\w-]+\s*:/.test(line) || filePath.endsWith("markdown-copy.js");
}

function inspectEmptyStyleRules(file, regions) {
  for (const region of regions) {
    inspectEmptyStyleRegion(file, region);
  }
}

const selectorViolationMessages = {
  sharedControl:
    "rules targeting Element Plus classes or global shared buttons belong to client/shared/styles/integrations; use a component-owned class for local layout",
  inverseTheme:
    "inverse data-theme selectors are forbidden; define defaults on :root and override in theme token directories",
  themeLocation: "data-theme selectors must only be declared in theme token stylesheets",
};

function inspectSelectorRules({ filePath, lineAt }, regions) {
  const options = {
    allowSharedControls: isInside(sharedIntegrationRoot, filePath),
    allowThemeSelectors:
      filePath.endsWith(".css") && themeTokenRoots.some((root) => isInside(root, filePath)),
  };
  for (const region of regions) {
    for (const { rule, offset } of inspectStyleSelectors(region.source, options)) {
      const lineNumber = lineAt(region.offset + offset);
      violations.push(
        `${path.relative(repoRoot, filePath)}:${lineNumber}: ${selectorViolationMessages[rule]}`,
      );
    }
  }
}

function inspectEmptyStyleRegion({ filePath, lineAt }, region) {
  for (const match of region.source.matchAll(/(?:^|})\s*([^{}]+)\{\s*\}/g)) {
    const selector = text(match[1]);
    if (!selector || selector.startsWith("@")) continue;
    const lineNumber = lineAt(region.offset + match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: empty style rule is forbidden`,
    );
  }
}

function inspectStyleDeclarations(file, regions) {
  for (const region of regions) {
    const css = region.source.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
      comment.replace(/[^\r\n]/g, " "),
    );
    inspectMotionRegion(file, css, region.offset);
    inspectSpacing(file, css, region.offset);
  }
}

function inspectMotionRegion({ filePath, lineAt }, css, offset) {
  for (const match of css.matchAll(
    /(?<![-\w])(?<property>animation|transition)(?:-duration|-delay|-timing-function)?\s*:\s*(?<raw>[^;{}]+)/gi,
  )) {
    const { property, raw } = match.groups;
    const value = raw.replace(/var\(--[\w-]+\)/g, "");
    if (
      !/(?:\b\d*\.?\d+m?s\b|\bease(?:-in-out|-in|-out)?\b|\blinear\b|\bcubic-bezier\s*\(|\bsteps\s*\(|\bstep-(?:start|end)\b)/i.test(
        value,
      ) &&
      !(property.toLowerCase() === "transition" && /var\(--noobot-(?:duration|ease)-/.test(raw))
    )
      continue;
    const lineNumber = lineAt(offset + match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: ${property} timing must use shared ${property.toLowerCase() === "transition" ? "motion" : "animation"} tokens`,
    );
  }
}

function hasLiteralSpacing(value) {
  for (const match of value.matchAll(/-?(?<pixels>\d*\.?\d+)px\b/g)) {
    if (Number(match.groups.pixels) > 1) return true;
  }
  return false;
}

function inspectSpacing({ filePath, lineAt }, css, offset) {
  for (const match of css.matchAll(
    /(?<![-\w])(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline(?:-start|-end)?|block(?:-start|-end)?))?\s*:\s*(?<value>[^;{}]+)/g,
  )) {
    if (!hasLiteralSpacing(match.groups.value)) continue;
    const lineNumber = lineAt(offset + match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: spacing above 1px must reference a shared design token`,
    );
  }
}

function inspectTypography({ filePath, source, lineAt }) {
  const isTypographySource = typographySources.includes(filePath);
  const fontFaces = [...source.matchAll(/@font-face\s*\{[^{}]*\}/g)];
  for (const match of source.matchAll(typographyDeclaration)) {
    const { property, quotedValue, plainValue } = match.groups;
    const rawValue = quotedValue ?? plainValue;
    if (isTypographySource && property.startsWith("--")) continue;
    if (
      property === "font-family" &&
      fontFaces.some(
        (face) => match.index > face.index && match.index < face.index + face[0].length,
      )
    )
      continue;
    const value = rawValue
      .replace(/\s*!important\s*$/, "")
      .replace(/\s+/g, " ")
      .trim();
    if (allowedTypographyValue.test(value)) continue;
    const lineNumber = lineAt(match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: ${property} must reference a typography token from client/shared/styles/tokens/typography.css (got "${value}")`,
    );
  }
}

function inspectIconOnlyButtons({ filePath, source, lineAt }) {
  for (const match of source.matchAll(/<el-button\b((?:[^>"']|"[^"]*"|'[^']*')*)\/>/g)) {
    const attributes = match[1] || "";
    const usesIconProp = /(?:^|\s):?icon\s*=/.test(attributes);
    if (!usesIconProp || attributes.includes("noobot-icon-button")) continue;
    const lineNumber = lineAt(match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: icon-only button must use noobot-icon-button`,
    );
  }

  for (const match of source.matchAll(
    /<(?<tag>el-button|button)\b(?<attributes>[^>]*)>(?<body>[\s\S]*?)<\/\k<tag>>/g,
  )) {
    const { attributes, body } = match.groups;
    if (!/<(?:el-icon|svg)\b/.test(body)) continue;
    const visibleText = body
      .replace(/<[^>]+>/g, " ")
      .replace(/\{\{[\s\S]*?\}\}/g, " text ")
      .replace(/\s+/g, " ")
      .trim();
    if (visibleText || attributes.includes("noobot-icon-button")) continue;
    const lineNumber = lineAt(match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: icon-only button must use noobot-icon-button`,
    );
  }
}

function inspectResponsiveBreakpoints(file, regions) {
  for (const region of regions) {
    for (const match of region.source.matchAll(/@media\s+([^{}]+)/g)) {
      inspectResponsiveMedia(file, region.offset + match.index, match[1]);
    }
  }
}

function inspectResponsiveMedia({ filePath, lineAt }, offset, query) {
  const names = [...query.matchAll(/\(\s*(--noobot-[\w-]+)\s*\)/g)];
  if (
    !/\bwidth\b/.test(query) &&
    names.every(([, name]) => Object.hasOwn(RESPONSIVE_MEDIA, name))
  ) {
    return;
  }
  const lineNumber = lineAt(offset);
  violations.push(
    `${path.relative(repoRoot, filePath)}:${lineNumber}: viewport width queries must use the shared responsive media (${Object.keys(RESPONSIVE_MEDIA).join(", ")})`,
  );
}

function inspectFixedLayers({ filePath, source, lineAt }) {
  for (const match of source.matchAll(/[^{}]*\{([^{}]*)\}/g)) {
    const body = match[1] || "";
    if (!/\bposition\s*:\s*fixed\b/.test(body)) continue;
    const zIndex = body.match(/\bz-index\s*:\s*([^;}\n]+)/);
    if (!zIndex || /^var\(--noobot-layer-[\w-]+\)$/.test(zIndex[1].trim())) continue;
    const lineNumber = lineAt(match.index + match[0].indexOf(zIndex[0]));
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: fixed overlay z-index must use a --noobot-layer-* token`,
    );
  }
}

function inspectStyleLine(filePath, line, index) {
  if (
    /(?:\bvar\(\s*--el-|(?<![\w-])--el-[\w-]+["']?\s*:)/.test(line) &&
    !isInside(sharedIntegrationRoot, filePath)
  ) {
    violations.push(
      `${path.relative(repoRoot, filePath)}:${index + 1}: Element Plus variables may only be declared or consumed in the shared integration`,
    );
  }
  if (/--noobot-side-drawer-width\s*:/.test(line) && filePath !== sharedDrawerStyles) {
    violations.push(
      `${path.relative(repoRoot, filePath)}:${index + 1}: side drawer width is owned by the shared drawer stylesheet`,
    );
  }
  if (sharedLayoutToken.test(line) && !isTokenDeclaration(filePath, line)) {
    violations.push(
      `${path.relative(repoRoot, filePath)}:${index + 1}: shared layout and message spacing tokens must be declared in style token directories`,
    );
  }
  for (const [message, pattern] of checks) {
    if (!pattern.test(line)) continue;
    if (
      (message.includes("color") || message.includes("radius") || message.includes("easing")) &&
      isTokenDeclaration(filePath, line)
    )
      continue;
    violations.push(`${path.relative(repoRoot, filePath)}:${index + 1}: ${message}`);
  }
}

function inspectFile(filePath) {
  const source = fs.readFileSync(filePath, "utf8");
  const locations = new OffsetToLocation(source);
  const file = { filePath, source, lineAt: (offset) => locations.getLocation(offset).line };
  source.split(/\r?\n/).forEach((line, index) => inspectStyleLine(filePath, line, index));
  const isVue = filePath.endsWith(".vue");
  if (!isVue && !filePath.endsWith(".css")) {
    if (typographyTemplateFiles.includes(filePath)) inspectTypography(file);
    return;
  }
  const regions = getStyleRegions(filePath, source);
  inspectTypography(file);
  inspectEmptyStyleRules(file, regions);
  inspectStyleDeclarations(file, regions);
  inspectResponsiveBreakpoints(file, regions);
  inspectFixedLayers(file);
  inspectSelectorRules(file, regions);
  inspectSharedChromeStyles(file, regions);
  if (isVue) inspectVueFile(file, regions);
}

function inspectVueFile(file, regions) {
  inspectIconOnlyButtons(file);
  inspectIconButtonVariants(file);
  inspectElementPlusStyleContracts(file);
  inspectOverlayContracts(file);
  inspectRichContentContract(file, regions);
}

function inspectOverlayContracts(file) {
  for (const contract of overlayContracts) {
    if (file.filePath === contract.filePath) continue;
    inspectOverlayTags(file, contract);
  }
}

function inspectOverlayTags({ filePath, source, lineAt }, contract) {
  for (const match of source.matchAll(contract.tags)) {
    if (!contract.rawTags.test(match.groups.tag) && !contract.layout.test(match[0])) continue;
    const lineNumber = lineAt(match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: use the shared ${contract.component} without overriding its layout`,
    );
  }
}

function inspectSharedChromeStyles(file, regions) {
  for (const contract of sharedChromeContracts) {
    if (contract.styleFiles.includes(file.filePath)) continue;
    inspectSharedChromeRegions(file, regions, contract);
  }
}

function inspectSharedChromeRegions({ filePath, lineAt }, regions, contract) {
  for (const region of regions) {
    const match = contract.chrome.exec(region.source);
    if (!match) continue;
    const lineNumber = lineAt(region.offset + match.index);
    violations.push(
      `${path.relative(repoRoot, filePath)}:${lineNumber}: ${contract.component} shell styling belongs to the shared styles`,
    );
  }
}

function inspectRichContentContract({ filePath, source, lineAt }, regions) {
  if (!/class="[^"]*\bnoobot-rich-content\b/.test(source)) return;
  for (const region of regions) {
    const css = region.source.replace(/\/\*[\s\S]*?\*\//g, (comment) =>
      comment.replace(/[^\r\n]/g, " "),
    );
    for (const match of css.matchAll(/:deep\(/g)) {
      const lineNumber = lineAt(region.offset + match.index);
      violations.push(
        `${path.relative(repoRoot, filePath)}:${lineNumber}: rendered Markdown styles must be defined in shared/styles/components/rich-content.css`,
      );
    }
  }
}

function inspectIconButtonVariants({ filePath, source, lineAt }) {
  for (const match of source.matchAll(
    /<(?:el-button|button)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
  )) {
    const openingTag = match[0];
    const location = `${path.relative(repoRoot, filePath)}:${lineAt(match.index)}`;
    const staticClass = openingTag.match(/\sclass\s*=\s*(?<quote>["'])(?<value>.*?)\k<quote>/s);
    const flatCount = staticClass?.groups.value
      .split(/\s+/)
      .filter((name) => flatIconVariants.has(name)).length;
    if (flatCount > 1) {
      violations.push(`${location}: choose at most one shared flat icon button variant`);
    }
    const usesVariant = iconButtonVariantClasses.some((className) =>
      openingTag.includes(className),
    );
    const usesElementCircle = /(?:^|\s)circle(?:\s|=|>|\/)/.test(openingTag);
    if (
      (!usesVariant && !usesElementCircle) ||
      /(?<![\w-])noobot-icon-button(?![\w-])/.test(openingTag)
    ) {
      continue;
    }
    violations.push(`${location}: icon-only button must use noobot-icon-button`);
  }
}

function inspectElementPlusStyleContracts(file) {
  const contracts = [
    [
      /<el-select(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
      /noobot-select-popper/,
      "el-select must use the shared select popper",
    ],
    [
      /<el-dropdown(?=[\s>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
      /noobot-dropdown-popper/,
      "el-dropdown must use the shared dropdown popper",
    ],
    [
      /<(?:el-tabs|ElTabs)(?=[\s/>])(?:[^"'<>]|"[^"]*"|'[^']*')*>/g,
      /\sclass\s*=\s*(?<quote>["'])(?:[^"']*\s)?noobot-tabs(?=\s|\k<quote>)/,
      "el-tabs must use the shared noobot-tabs class",
    ],
  ];
  for (const [pattern, requiredClass, message] of contracts) {
    inspectElementPlusStyleContract(file, { pattern, requiredClass, message });
  }
}

function inspectElementPlusStyleContract(
  { filePath, source, lineAt },
  { pattern, requiredClass, message },
) {
  for (const match of source.matchAll(pattern)) {
    if (requiredClass.test(match[0])) continue;
    const lineNumber = lineAt(match.index);
    violations.push(`${path.relative(repoRoot, filePath)}:${lineNumber}: ${message}`);
  }
}

function inspectDirectory(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const filePath = path.join(directory, entry.name);
    if (entry.isDirectory()) inspectDirectory(filePath);
    else if (entry.isFile() && inspectedExtensions.has(path.extname(entry.name).toLowerCase()))
      inspectFile(filePath);
  }
}

function inspectStyleEntry(relativePath, sharedImport) {
  const source = fs.readFileSync(path.join(repoRoot, relativePath), "utf8");
  const css = source.replace(/\/\*[\s\S]*?\*\//g, "").trimStart();
  const imports = Array.from(css.matchAll(/^\s*@import\s+["']([^"']+)["']/gm), (match) => match[1]);
  if (!css.startsWith("@import") || imports[0] !== sharedImport) {
    violations.push(`${relativePath}: first style must import ${sharedImport}`);
  }
  if (imports.lastIndexOf(sharedImport) > 0) {
    violations.push(`${relativePath}: ${sharedImport} must only be loaded once`);
  }
  return imports;
}

sourceRoots.forEach(inspectDirectory);
for (const entry of [
  "client/noobot-chat/src/shared/styles/style.css",
  "client/startup/src/style.css",
]) {
  inspectStyleEntry(entry, "@noobot/client-shared/styles/app.css");
}
const sharedAppEntry = "client/shared/styles/app.css";
const sharedAppImports = inspectStyleEntry(sharedAppEntry, "./theme.css");
if (sharedAppImports.length !== 2 || sharedAppImports[1] !== "./element-plus.css") {
  violations.push(
    `${sharedAppEntry}: load only the shared theme and Element Plus integration in order`,
  );
}
const sharedIntegrationEntry = fs.readFileSync(
  path.join(repoRoot, "client/shared/styles/element-plus.css"),
  "utf8",
);
for (const name of fs.readdirSync(sharedIntegrationRoot).filter((name) => name.endsWith(".css"))) {
  if (sharedIntegrationEntry.includes(`@import "./integrations/${name}";`)) continue;
  violations.push(`client/shared/styles/element-plus.css: missing shared integration ${name}`);
}
const hostIntegrationRoot = path.join(projectRoot, "src/shared/styles/integrations");
if (fs.existsSync(hostIntegrationRoot) && fs.readdirSync(hostIntegrationRoot).length) {
  violations.push(
    "Element Plus integrations must be maintained in client/shared/styles/integrations",
  );
}
for (const { filePath, selectors } of formContractFiles) {
  const source = fs.readFileSync(filePath, "utf8");
  for (const selector of selectors) {
    if (source.includes(selector)) continue;
    violations.push(
      `${path.relative(repoRoot, filePath)}: shared form contract is missing ${selector}`,
    );
  }
}
{
  const source = fs.readFileSync(iconButtonContract.filePath, "utf8");
  for (const { label, pattern } of iconButtonContract.rules) {
    if (pattern.test(source)) continue;
    violations.push(
      `${path.relative(repoRoot, iconButtonContract.filePath)}: icon button contract must keep ${label} circular`,
    );
  }
}
if (violations.length) {
  console.error(`[frontend-styles] ${violations.length} violation(s):`);
  violations.forEach((violation) => console.error(`- ${violation}`));
  process.exitCode = 1;
} else {
  console.log(
    "[frontend-styles] ok: tokens, transitions, overlays, tabs, dropdown poppers and form controls use the shared style contract",
  );
}
