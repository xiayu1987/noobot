/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { isPlainObject } from "@noobot/shared/value";
import openai from "./conversation/openai.json" with { type: "json" };
import anthropic from "./conversation/anthropic.json" with { type: "json" };
import google from "./conversation/google.json" with { type: "json" };
import deepseek from "./conversation/deepseek.json" with { type: "json" };
import xai from "./conversation/xai.json" with { type: "json" };
import alibaba from "./conversation/alibaba.json" with { type: "json" };
import zhipu from "./conversation/zhipu.json" with { type: "json" };
import gptImage25 from "./generation/gpt-image-2-5.json" with { type: "json" };
import moonshot from "./conversation/moonshot.json" with { type: "json" };
import minimax from "./conversation/minimax.json" with { type: "json" };
import image from "./generation/image.json" with { type: "json" };
import video from "./generation/video.json" with { type: "json" };

export const providerGroups = [
  openai,
  anthropic,
  google,
  deepseek,
  xai,
  alibaba,
  zhipu,
  gptImage25,
  moonshot,
  minimax,
  image,
  video,
];

export function createModelProviderIndex(groups) {
  const providers = Object.create(null);
  for (const group of groups) {
    if (!isPlainObject(group)) throw new TypeError("invalid model library provider group");
    for (const [alias, provider] of Object.entries(group)) {
      if (Object.hasOwn(providers, alias)) {
        throw new TypeError(`duplicate model library provider: ${alias}`);
      }
      providers[alias] = provider;
    }
  }
  return providers;
}
