/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */

import { FILE_TOOL_SCHEMA } from "../tool-schema/files.js";

export const WRITE_FILE_MANUAL = {
  write_file: {
    summary: "Write a workspace text file, returning its path and a write-time mutation snapshot.",
    usage: ["{{tool:write_file}}({ filePath, content, encoding, overwrite, publish, riskLevel })"],
    params: {
      encoding: FILE_TOOL_SCHEMA.read_file.texts["tools.file.fieldEncoding"],
      filePath: "File path. Relative paths resolve against the current user workspace root.",
      content: "Content to write, with full-replacement semantics.",
      overwrite:
        "Whether to overwrite an existing file, default true. With false, an existing target fails the call.",
      publish: FILE_TOOL_SCHEMA.write_file.params.publish.text,
      riskLevel:
        "Operation risk level, classified by the same impact and destructiveness standard as script execution.",
    },
    notes: [
      "Writing replaces the whole file rather than appending. Prefer {{tool:patch_file}} for existing files so unread content is not lost.",
      "The returned mutation snapshot is a copy taken at write time; later edits to the same file leave existing snapshots untouched. To link the file in a reply, copy the result path verbatim.",
      "Only publish: true requests session artifact registration. Check artifactPublication.status; a successful write does not confirm publication.",
      "Keep each call modest in size. For large files, write a skeleton first and then extend in batches of about 50 lines.",
    ],
    pitfalls: [
      "Calling {{tool:write_file}} on an existing file you have not fully read silently drops the parts you never saw.",
      "Fall back to {{tool:write_file}} only after patches keep failing; it is not the default editing tool.",
    ],
  },
};
