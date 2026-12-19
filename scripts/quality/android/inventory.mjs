/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import { listRepositoryFiles, repositoryRoot } from "../repository-files.mjs";
import { isAndroidSource } from "./comments.mjs";

console.log(JSON.stringify(listRepositoryFiles(repositoryRoot, { test: isAndroidSource })));
