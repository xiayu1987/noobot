/*
 * Copyright (c) 2026 xiayu
 * Contact: 126240622+xiayu1987@users.noreply.github.com
 * SPDX-License-Identifier: MIT
 */
import {
  downloadWorkspaceFileMutationApi,
  getWorkspaceFileMutationDiffApi,
  getWorkspaceFileMutationFileApi,
} from "../chat/chatApi.js";
import { requireAuthenticatedFetcher } from "../../http/authenticatedHttpService.js";
import { saveFileBlob } from "../../downloads/fileDownloadService.js";

async function loadPreview(request, { userId, sessionId, sessionScope, mutationId, signal }) {
  const response = await request(
    { userId, sessionId, sessionScope, mutationId },
    { fetcher: requireAuthenticatedFetcher(), signal },
  );
  if (!response.ok) throw new Error(`failed to load mutation preview: ${response.status}`);
  const data = await response.json();
  if (data?.ok !== true) {
    if (!data?.error) throw new TypeError("invalid mutation preview response");
    throw new Error(data.error);
  }
  return data;
}

export const fileMutationPreviewService = Object.freeze({
  getFile(options) {
    return loadPreview(getWorkspaceFileMutationFileApi, options);
  },
  getDiff(options) {
    return loadPreview(getWorkspaceFileMutationDiffApi, options);
  },

  async downloadFile({ userId, sessionId, mutationRef }) {
    const response = await downloadWorkspaceFileMutationApi(
      {
        userId,
        sessionId,
        sessionScope: mutationRef.sessionScope,
        mutationId: mutationRef.mutationId,
        version: { revision: mutationRef.revision, afterSha256: mutationRef.afterSha256 },
      },
      { fetcher: requireAuthenticatedFetcher() },
    );
    if (!response.ok) {
      const data = await response.json();
      const error = new Error(data.error);
      error.code = data.errorCode;
      error.statusCode = response.status;
      throw error;
    }
    await saveFileBlob(await response.blob(), mutationRef.fileName);
  },
});
