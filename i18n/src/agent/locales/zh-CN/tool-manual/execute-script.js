/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { INVOCATION_TOOL_SCHEMA } from "../tool-schema/invocation.js";

export const EXECUTE_SCRIPT_MANUAL = {
  execute_script: {
    summary: "在当前执行隔离视角下运行 shell 脚本，用于必须命令行完成的操作。",
    usage: [
      "{{tool:execute_script}}({ command, riskLevel, executionMode, includeLineNumbers, outputFiles })",
    ],
    params: {
      command: "shell 命令。必须使用当前运行时声明的解释器语法。",
      riskLevel:
        "脚本风险等级：low、medium、high 或 critical。具有破坏性的脚本必须标记为 critical。",
      executionMode:
        "foreground 返回 stdout/stderr；超长输出和 background 输出通过 transfers 返回附件，均等待命令结束。",
      includeLineNumbers: "输出是否按 cat -n 格式（行号\\t原文）带行号，默认关闭。",
      outputFiles: INVOCATION_TOOL_SCHEMA.execute_script.params.outputFiles.text,
    },
    notes: [
      "有专用工具时不要用命令替代：读文件用 {{tool:read_file}}，改文件用 {{tool:patch_file}}，搜索用 {{tool:search}}。",
      "解释器、工作目录和可用路径以当前工具声明为准。检查 artifactPublication.status 确认交付结果。",
      "background 不会提前返回，也不要在命令里再使用后台符号、nohup 或 disown。",
      "overflowed 表示内联输出超限；用 transfers 中的 attachmentRef 读取完整结果。",
      "ok 只表示进程正常退出；命令成败以 exitCode 判定，非 0 即命令失败。",
      "构建、测试、lint 与类型检查是这个工具的主要用途，改完代码应立即用它验证。",
    ],
    pitfalls: [
      "破坏性操作必须如实标注风险等级，高风险默认拦截且不可静默降级。",
      "递归删除、批量覆盖、生产配置改动等操作需要先取得用户确认，不要直接执行。",
      "命令里拼接外部取得的值时必须正确引用转义，防止命令注入。",
    ],
  },
};
