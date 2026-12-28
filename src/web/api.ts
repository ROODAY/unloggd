import type { Bootstrap, Draft, ExportStatus, ItemAction, LetterboxdStatus, QueueItem, QueueSummary, Settings, SyncStatus } from "../shared/types";

export class ApiError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers:
        body === undefined ? {} : { "Content-Type": body instanceof Blob ? "application/zip" : "application/json" },
      body: body === undefined ? null : body instanceof Blob ? body : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, "Can't reach the server.");
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new ApiError(response.status, data?.error ?? "Something went wrong.");
  return data as T;
}

export const api = {
  bootstrap: () => request<Bootstrap>("GET", "/bootstrap"),
  queue: () => request<QueueSummary>("GET", "/queue"),
  item: (id: number) => request<QueueItem>("GET", `/items/${id}`),
  saveDraft: (id: number, draft: Draft) => request<QueueSummary>("PUT", `/items/${id}/draft`, draft),
  act: (id: number, action: ItemAction, draft?: Draft) =>
    request<QueueSummary>("POST", `/items/${id}/action`, { action, draft }),
  restoreSkipped: () => request<QueueSummary>("POST", "/queue/restore-skipped"),
  signIn: () => request<{ url: string }>("POST", "/auth/plex"),
  signOut: () => request<unknown>("POST", "/auth/sign-out"),
  syncStatus: () => request<SyncStatus>("GET", "/sync"),
  sync: () => request<SyncStatus>("POST", "/sync"),
  setLibrary: (id: number, included: boolean) => request<SyncStatus>("PATCH", `/libraries/${id}`, { included }),
  letterboxd: () => request<LetterboxdStatus>("GET", "/letterboxd"),
  uploadExport: (file: Blob) => request<LetterboxdStatus>("POST", "/letterboxd/export", file),
  connectLetterboxd: () => request<{ url: string }>("POST", "/letterboxd/connect"),
  disconnectLetterboxd: () => request<LetterboxdStatus>("POST", "/letterboxd/disconnect"),
  readLetterboxd: () => request<LetterboxdStatus>("POST", "/letterboxd/read"),
  refreshFeed: () => request<LetterboxdStatus>("POST", "/letterboxd/feed"),
  exports: () => request<ExportStatus>("GET", "/exports"),
  createExport: (ids: number[], includeSpoilers: boolean) => request<ExportStatus>("POST", "/exports", { ids, includeSpoilers }),
  confirmExport: (id: number, failed: number[]) => request<ExportStatus>("POST", `/exports/${id}/confirm`, { failed }),
  returnExport: (id: number) => request<ExportStatus>("POST", `/exports/${id}/return`),
  continueSending: (id: number) => request<ExportStatus>("POST", `/exports/${id}/continue`),
  exportFileUrl: (id: number, file: number) => `/api/exports/${id}/files/${file}`,
  updateSettings: (patch: Partial<Settings>) => request<Settings>("PATCH", "/settings", patch),
};
