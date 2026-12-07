/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { RESPONSIVE_MEDIA } from "./shared/styles/responsive-breakpoints.js";

export default {
  plugins: [
    {
      postcssPlugin: "noobot-responsive-media",
      AtRule: {
        media(rule) {
          rule.params = rule.params.replace(/\(\s*(--noobot-[\w-]+)\s*\)/g, (_, name) => {
            if (!Object.hasOwn(RESPONSIVE_MEDIA, name)) {
              throw rule.error(`Unknown Noobot responsive media: ${name}`);
            }
            return RESPONSIVE_MEDIA[name];
          });
        },
      },
    },
  ],
};
