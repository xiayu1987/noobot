/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
const PANEL_BREAKPOINT = 960;

export const MOBILE_MEDIA_QUERY = "(max-width: 768px)";

export const RESPONSIVE_MEDIA = Object.freeze({
  "--noobot-extra-narrow": "(max-width: 480px)",
  "--noobot-narrow": "(max-width: 640px)",
  "--noobot-mobile": MOBILE_MEDIA_QUERY,
  "--noobot-panel-narrow": `(max-width: ${PANEL_BREAKPOINT}px)`,
  "--noobot-panel-wide": `(width > ${PANEL_BREAKPOINT}px)`,
  "--noobot-header-narrow": "(max-width: 1080px)",
});
