/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { FILE_TOOL_SCHEMA } from "../tool-schema/files.js";

export const WRITE_FILE_MANUAL = {
  write_file: {
    summary: "写入工作区文本文件，返回文件路径与写入时的变更快照。",
    usage: ["{{tool:write_file}}({ filePath, content, encoding, overwrite, publish, riskLevel })"],
    params: {
      encoding: FILE_TOOL_SCHEMA.read_file.texts["tools.file.fieldEncoding"],
      filePath: "文件路径。相对路径基于当前用户工作区根目录。",
      content: "写入内容，全量覆盖语义。",
      overwrite: "文件存在时是否覆盖，默认 true。设为 false 时目标已存在会失败。",
      publish: FILE_TOOL_SCHEMA.write_file.params.publish.text,
      riskLevel: "操作风险等级，按与脚本执行相同的影响与破坏性标准分级。",
    },
    notes: [
      "写入是全量覆盖，不是追加。修改既有文件优先用 {{tool:patch_file}}，避免整文件重写丢失未读内容。",
      "返回的变更快照是写入那一刻的副本，后续再改同一文件不会改变已有快照。回复中链接该文件时照抄结果里的路径。",
      "仅 publish: true 请求登记会话产物。用 artifactPublication.status 确认发布；写入成功不代表发布成功。",
      "单次调用需控制输出规模。大文件先写骨架，再分批补充，每批不超过约 50 行。",
    ],
    pitfalls: [
      "对已存在且未完整读过的文件直接 {{tool:write_file}}，会静默丢掉你没读到的部分。",
      "补丁连续失败时才回落到 {{tool:write_file}}，不要把它当默认修改手段。",
    ],
  },
};
