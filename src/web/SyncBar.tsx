import type { SyncStatus } from "../shared/types";

export function SyncBar({ sync, onSync }: { sync: SyncStatus; onSync: () => void }) {
  const problems = [
    ...(sync.error ? [sync.error] : []),
    ...sync.servers.filter((s) => s.error).map((s) => `${s.name}: ${s.error}`),
  ];
  const last = sync.lastSyncedAt && new Date(sync.lastSyncedAt * 1000);
  const text = sync.running
    ? last
      ? "Checking Plex…"
      : "Reading your Plex history. The first time can take a few minutes."
    : last
      ? `Checked Plex ${last.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
      : "Plex hasn’t been checked yet.";

  return (
    <div className="sync">
      <span role="status">{text}</span>
      {!sync.running && (
        <button type="button" className="quiet" onClick={onSync}>
          Check now
        </button>
      )}
      {!sync.running && problems.length > 0 && (
        <details>
          <summary>{problems.length === 1 ? "1 problem" : `${problems.length} problems`}</summary>
          <ul>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
