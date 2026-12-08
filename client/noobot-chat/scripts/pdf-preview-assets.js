/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { fileURLToPath } from "node:url";
import { normalizePath } from "vite";
import { viteStaticCopy } from "vite-plugin-static-copy";
import {
  PDF_PREVIEW_ASSET_DIRECTORY,
  PDF_PREVIEW_ASSET_SUBDIRECTORIES,
} from "../src/shared/utils/pdf-preview-assets.js";

export function createPdfPreviewAssetsPlugin() {
  const root = new URL("../", import.meta.resolve("pdfjs-dist"));
  return viteStaticCopy({
    targets: [
      ...Object.values(PDF_PREVIEW_ASSET_SUBDIRECTORIES).map((directory) => ({
        src: normalizePath(fileURLToPath(new URL(directory, root))),
        dest: `${PDF_PREVIEW_ASSET_DIRECTORY}/${directory}`,
        rename: { stripBase: true },
      })),
      {
        src: normalizePath(fileURLToPath(new URL("LICENSE", root))),
        dest: PDF_PREVIEW_ASSET_DIRECTORY,
        rename: { stripBase: true },
      },
    ],
  });
}
