/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

export function generationManual(schema) {
  return Object.fromEntries(
    ["multimodal_gen_img", "multimodal_gen_vid"].map((name) => {
      const { description, params } = schema[name];
      return [
        name,
        {
          summary: description.text,
          usage: [`{{tool:${name}}}({ ${Object.keys(params).join(", ")} })`],
          params: Object.fromEntries(
            Object.entries(params).map(([key, field]) => [key, field.text]),
          ),
        },
      ];
    }),
  );
}
