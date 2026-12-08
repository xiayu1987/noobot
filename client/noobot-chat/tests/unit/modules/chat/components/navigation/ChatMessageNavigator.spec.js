/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { readFileSync } from "node:fs";
import { clientFilePath as path } from "@noobot/client-shared/path-resolver";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const navigatorSource = readFileSync(
  path.resolve(
    __dirname,
    "../../../../../../src/modules/chat/components/navigation/ChatMessageNavigator.vue",
  ),
  "utf8",
);
const itemSource = readFileSync(
  path.resolve(
    __dirname,
    "../../../../../../src/modules/chat/components/navigation/ChatMessageNavigatorItem.vue",
  ),
  "utf8",
);
const sharedStyles = readFileSync(
  path.resolve(
    __dirname,
    "../../../../../../../shared/styles/integrations/element-plus-navigation.css",
  ),
  "utf8",
);

describe("ChatMessageNavigator theme colors", () => {
  it("uses role colors without prefix badges, icons or asymmetric item insets", () => {
    expect(itemSource).not.toContain("chat-message-navigator__role");
    expect(itemSource).not.toContain("noobotIcon");
    expect(itemSource).toContain(".chat-message-navigator__item.is-user");
    expect(itemSource).toContain("color: var(--noobot-msg-user-text);");
    expect(itemSource).toContain(".chat-message-navigator__item.is-assistant");
    expect(itemSource).toContain("color: var(--noobot-accent);");
    expect(itemSource).toContain(':aria-label="`${roleLabel || role}:');
    expect(sharedStyles).toContain("padding: var(--noobot-space-xs) var(--noobot-space-lg);");
  });

  it("disables hover details on mobile", () => {
    expect(itemSource).toContain(':disabled="isMobile"');
  });

  it("uses theme-aware item container colors for base, hover, and current states", () => {
    expect(navigatorSource).toContain("noobot-subtle-list");
    expect(navigatorSource).toContain("color: var(--noobot-text-secondary);");
    expect(sharedStyles).toContain(".noobot-subtle-list .el-anchor__link:hover");
    expect(sharedStyles).toContain("background: var(--noobot-panel-muted);");
    expect(sharedStyles).toContain(
      ".noobot-subtle-list .el-anchor__item.is-current .el-anchor__link",
    );
    expect(sharedStyles).toContain(
      "background: color-mix(in srgb, var(--noobot-surface-primary-soft) 68%, var(--noobot-panel-bg));",
    );
    expect(navigatorSource).not.toContain(":deep(.el-anchor__link:hover)");
  });

  it("keeps the current state restrained without markers or position shifts", () => {
    expect(navigatorSource).toContain(':marker="false"');
    expect(sharedStyles).toMatch(
      /\.noobot-subtle-list \.el-anchor__link:focus-visible\s*\{[^}]*outline-offset: var\(--noobot-focus-outline-inset\);/,
    );
    expect(navigatorSource).not.toContain(":deep(.el-anchor__link::before)");
    expect(navigatorSource).not.toContain("transform: translateX(");
  });

  it("shares the details popover surface and scrolling contract", () => {
    expect(itemSource).toContain(
      'popper-class="chat-message-navigator-popover noobot-navigation-popover"',
    );
    expect(itemSource).toContain('class="chat-nav-popover noobot-navigation-popover__body"');
    expect(itemSource).not.toContain(".chat-message-navigator-popover.el-popover.el-popper");
  });
});
