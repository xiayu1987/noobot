/* Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { MIN_POSITIVE_INTEGER, text } from "@noobot/shared/value";
import { MODEL_GENERATION_API_TYPE } from "../model/model-capabilities.js";

const IMAGE_OUTPUT_TYPE = "image";
const PIXEL_SIZE = Object.freeze({
  fields: Object.freeze(["size"]),
  pattern: /^(auto|[1-9]\d*x[1-9]\d*)$/,
  description: "auto or an explicit pixel size such as 1024x1024",
});
const ASPECT_RATIO_SIZE = Object.freeze({
  fields: Object.freeze(["size"]),
  pattern: /^[1-9]\d*:[1-9]\d*$/,
  description: "an aspect ratio such as 16:9",
});
const DASHSCOPE_SIZE = Object.freeze({
  fields: Object.freeze(["size", "resolution"]),
  pattern: /^([1-9]\d*[x*][1-9]\d*|[124]K)$/,
  description: "pixels such as 1024x1024 or a resolution such as 2K",
});
const IMAGE_SIZE_RULES = Object.freeze({
  [MODEL_GENERATION_API_TYPE.OPENAI_IMAGES]: PIXEL_SIZE,
  [MODEL_GENERATION_API_TYPE.XAI_IMAGES]: ASPECT_RATIO_SIZE,
  [MODEL_GENERATION_API_TYPE.GEMINI_INTERACTIONS]: ASPECT_RATIO_SIZE,
  [MODEL_GENERATION_API_TYPE.GEMINI_GENERATE_CONTENT]: ASPECT_RATIO_SIZE,
  [MODEL_GENERATION_API_TYPE.DASHSCOPE_MULTIMODAL]: DASHSCOPE_SIZE,
});

export function requireModelGenerationSize(apiType, operation) {
  if (operation.input.outputType !== IMAGE_OUTPUT_TYPE) return;
  const rule = IMAGE_SIZE_RULES[apiType];
  if (!rule) throw new TypeError(`unsupported image generation API type: ${apiType}`);
  const values = rule.fields.map((field) => operation.options[field]).filter(Boolean);
  if (values.length > 1)
    throw new TypeError(`${apiType} accepts ${rule.fields.join(" or ")}, not both`);
  const [value] = values;
  if (value && !rule.pattern.test(value))
    throw new TypeError(`${apiType} size must be ${rule.description}`);
}

export const MODEL_GENERATION_OPTION_FIELDS = Object.freeze({
  [IMAGE_OUTPUT_TYPE]: Object.freeze({
    size: "size",
    resolution: "resolution",
    n: "n",
    quality: "quality",
    image_urls: "imageUrls",
    complexity: "complexity",
  }),
  video: Object.freeze({
    duration: "duration",
    aspect_ratio: "aspectRatio",
    resolution: "resolution",
    image_urls: "imageUrls",
  }),
});
export const MODEL_GENERATION_OUTPUT_TYPES = Object.freeze(
  Object.keys(MODEL_GENERATION_OPTION_FIELDS),
);

const OPTION_KEYS = new Map(
  MODEL_GENERATION_OUTPUT_TYPES.map((type) => [
    type,
    new Set(Object.values(MODEL_GENERATION_OPTION_FIELDS[type])),
  ]),
);

export function requireGenerationOptionKeys(source, outputType) {
  const allowed = OPTION_KEYS.get(outputType);
  if (!allowed) throw new TypeError(`unsupported generation output type: ${outputType}`);
  for (const key of Object.keys(source)) {
    if (!allowed.has(key))
      throw new TypeError(`unsupported ${outputType} generation option: ${key}`);
    if (
      source[key] !== undefined &&
      !["n", "duration", "imageUrls"].includes(key) &&
      typeof source[key] !== "string"
    )
      throw new TypeError(`model operation.options.${key} must be a string`);
  }
}

export const GENERATION_IMAGE_COUNT = Object.freeze({ min: 1, max: 10 });
export const GENERATION_COMPLEXITIES = Object.freeze(["low", "medium", "high"]);
export const GENERATION_MIN_DURATION = MIN_POSITIVE_INTEGER;

export function isGenerationImageUrl(value) {
  return typeof value === "string" && Boolean(value.trim());
}

export function isVideoAspectRatio(value) {
  return typeof value === "string" && ASPECT_RATIO_SIZE.pattern.test(value.trim());
}

export function normalizeGenerationImageUrls(value = []) {
  if (!Array.isArray(value) || !value.every(isGenerationImageUrl))
    throw new TypeError("model operation.options.imageUrls must contain non-empty strings");
  return Object.freeze(value.map((item) => text(item)));
}

export function normalizeVideoGenerationOptions(source) {
  requireGenerationOptionKeys(source, "video");
  const duration = source.duration;
  if (
    duration !== undefined &&
    (!Number.isSafeInteger(duration) || duration < GENERATION_MIN_DURATION)
  )
    throw new TypeError("video duration must be a positive integer");
  const { aspectRatio } = source;
  if (aspectRatio !== undefined && !isVideoAspectRatio(aspectRatio))
    throw new TypeError("video aspectRatio must use width:height notation");
  return Object.freeze({
    ...(duration === undefined ? {} : { duration }),
    ...(aspectRatio === undefined ? {} : { aspectRatio: aspectRatio.trim() }),
    resolution: text(source.resolution),
    imageUrls: normalizeGenerationImageUrls(source.imageUrls),
  });
}
