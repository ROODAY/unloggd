import type { Bootstrap, Draft, ItemAction, QueueItem, QueueSummary, Settings, SyncStatus } from "../shared/types";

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
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? null : JSON.stringify(body),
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
  updateSettings: (patch: Partial<Settings>) => request<Settings>("PATCH", "/settings", patch),
};
