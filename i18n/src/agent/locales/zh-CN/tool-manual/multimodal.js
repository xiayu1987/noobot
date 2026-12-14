/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { generationManual } from "../../generation-manual.js";
import { ASSISTANCE_TOOL_SCHEMA } from "../tool-schema/assistance.js";

export const MULTIMODAL_MANUAL = {
  ...generationManual(ASSISTANCE_TOOL_SCHEMA),
  multimodal_parse: {
    summary: "解析图片、音频、视频与二进制文档并返回结构化内容。",
    usage: ["{{tool:multimodal_parse}}({ inputs, prompt, model_name })"],
    params: {
      inputs: "待解析项数组，每项为 { source: 逻辑路径或 attachmentRef }，至少一项。",
      prompt: "解析要求，可选。用于指定提取重点与输出结构。",
      model_name: "承担解析的模型名，可选。",
    },
    notes: [
      "文本类文件请用 {{tool:read_file}}，这个工具面向图片、音频、视频与二进制文档。",
      "解析文档或需求时应完整保留原始结构、顺序与逐字文本，含标题、表格、列表、页眉页脚与图示文字。",
      "图片需自顶向下、自左向右逐区识别，并复核边界、底部、侧边、表格单元格、连线标签与小字号文字。",
    ],
    pitfalls: [
      "无法辨认的区域必须明确标注，禁止臆测、擅自修正或用总结替代原文提取。",
      "需明确说明最后一项可见文字与是否存在裁切遮挡，不要给出无法核对的完整性断言。",
    ],
  },
};
