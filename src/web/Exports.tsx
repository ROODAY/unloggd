import { useEffect, useState } from "react";
import { formatDate } from "../shared/dates";
import type { Batch, BatchItem, ExportStatus, ItemSummary, QueueSummary } from "../shared/types";
import { api } from "./api";

interface Props {
  ready: ItemSummary[];
  onQueue: (queue: QueueSummary) => void;
  onRestore: (item: ItemSummary) => void;
}

const films = (count: number) => (count === 1 ? "1 film" : `${count} films`);
const toggled = (set: Set<number>, id: number) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};

/** Saved films, and the exports made from them. */
export function Exports({ ready, onQueue, onRestore }: Props) {
  const [status, setStatus] = useState<ExportStatus | null>(null);
  /** Films the user has switched from their starting state. */
  const [switched, setSwitched] = useState<Set<number>>(new Set());
  const [includeSpoilers, setIncludeSpoilers] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(action: () => Promise<ExportStatus>) {
    setBusy(true);
    setProblem(null);
    try {
      const next = await action();
      onQueue(await api.queue());
      setStatus(next);
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  // While films are being sent, keep the list up to date.
  useEffect(() => {
    if (!status?.sending) return;
    const timer = setTimeout(async () => {
      try {
        const next = await api.exports();
        if (!next.sending) onQueue(await api.queue());
        setStatus(next);
      } catch {
        setStatus({ ...status });
      }
    }, 1000);
    return () => clearTimeout(timer);
  }, [status, onQueue]);

  // Returning a film to the queue can clear a warning, so check again when the list changes.
  const readyIds = ready.map((i) => i.id).join();
  useEffect(() => {
    api.exports().then(setStatus, (error: Error) => setProblem(error.message));
  }, [readyIds]);

  const sends = status?.method === "api";
  const refused = new Map(status?.refused.map((r) => [r.id, r.error]));
  const conflicts = new Set(status?.conflicts);
  // Films already in the diary, or that Letterboxd refused, start unticked.
  const startsOff = (id: number) => conflicts.has(id) || refused.has(id);
  const isChosen = (id: number) => startsOff(id) === switched.has(id);
  const chosen = ready.filter((i) => isChosen(i.id)).map((i) => i.id);
  const allChosen = chosen.length === ready.length;
  const open = status?.batches.filter((b) => b.status === "open") ?? [];
  const done = status?.batches.filter((b) => b.items.some((i) => i.result === "logged")) ?? [];

  return (
    <>
      {problem && <p className="problem" role="alert">{problem}</p>}
      {open.map((batch) =>
        batch.method === "api" ? (
          <Sending
            key={batch.id}
            batch={batch}
            running={status!.sending}
            stopped={status!.stopped}
            busy={busy}
            onContinue={() => void run(() => api.continueSending(batch.id))}
            onReturn={() => void run(() => api.returnExport(batch.id))}
          />
        ) : (
          <OpenBatch
            key={batch.id}
            batch={batch}
            busy={busy}
            onConfirm={(failed) => void run(() => api.confirmExport(batch.id, failed))}
            onReturn={() => void run(() => api.returnExport(batch.id))}
          />
        ),
      )}

      <section>
        <h2>
          {sends ? "Ready to send" : "Ready to export"} <span className="count">{ready.length}</span>
        </h2>
        {ready.length === 0 && <p className="muted">Films you save from the queue collect here.</p>}
        {ready.length > 1 && (
          <button
            type="button"
            className="quiet"
            onClick={() => setSwitched(new Set(ready.map((i) => i.id).filter((id) => startsOff(id) !== allChosen)))}
          >
            {allChosen ? "Choose none" : "Choose all"}
          </button>
        )}
        <ul className="list">
          {ready.map((item) => (
            <li key={item.id}>
              <span className="pick">
                <input
                  type="checkbox"
                  aria-label={`${sends ? "Send" : "Export"} ${item.title}`}
                  checked={isChosen(item.id)}
                  onChange={() => setSwitched(toggled(switched, item.id))}
                />
                <a href={`#/item/${item.id}`}>
                  {item.title} {item.year && <span className="year">{item.year}</span>}
                </a>
              </span>
              <span className="muted">
                {item.watchDate ? formatDate(item.watchDate) : "No date"}
                {item.rating !== null && ` · ${item.rating} ★`}
              </span>
              <button type="button" onClick={() => onRestore(item)}>
                Return to queue<span className="sr-only">: {item.title}</span>
              </button>
              {conflicts.has(item.id) && (
                <p className="warning">
                  Already in your diary on this date. {sends ? "It won’t be sent again." : "Importing it would change that entry."}
                </p>
              )}
              {refused.has(item.id) && <p className="warning">Not sent. {refused.get(item.id)}</p>}
            </li>
          ))}
        </ul>
        {ready.length > 0 && (
          <>
            {sends ? (
              <p className="hint">These go straight to your Letterboxd account.</p>
            ) : (
              <>
                <label className="check">
                  <input type="checkbox" checked={includeSpoilers} onChange={(e) => setIncludeSpoilers(e.target.checked)} />
                  Include spoiler reviews
                </label>
                <p className="hint">
                  The file can’t mark a review as having spoilers. Left unticked, the film is still exported and its review is
                  held back for you to add by hand.
                </p>
              </>
            )}
            <button
              type="button"
              className="primary"
              disabled={busy || status === null || chosen.length === 0 || (sends && open.some((b) => b.method === "api"))}
              onClick={() => void run(() => api.createExport(chosen, includeSpoilers))}
            >
              {sends ? `Send ${films(chosen.length)} to Letterboxd` : `Export ${films(chosen.length)}`}
            </button>
          </>
        )}
      </section>

      {done.length > 0 && (
        <section>
          <h2>Logged</h2>
          {done.map((batch) => {
            const logged = batch.items.filter((i) => i.result === "logged");
            return (
              <details key={batch.id}>
                <summary>
                  {new Date(batch.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}: {films(logged.length)}
                </summary>
                <ul className="list">
                  {logged.map((item) => (
                    <li key={item.id}>
                      <Film item={item} />
                      <span className="muted">{item.watchDate ? formatDate(item.watchDate) : "No date"}</span>
                    </li>
                  ))}
                </ul>
                {batch.method === "file" && <ByHand items={logged} />}
              </details>
            );
          })}
        </section>
      )}
    </>
  );
}

interface SendingProps {
  batch: Batch;
  running: boolean;
  stopped: string | null;
  busy: boolean;
  onContinue: () => void;
  onReturn: () => void;
}

function Sending({ batch, running, stopped, busy, onContinue, onReturn }: SendingProps) {
  const left = batch.items.filter((i) => i.result === null);
  const done = batch.items.length - left.length;
  if (running) {
    return (
      <section className="batch">
        <h2>Sending to Letterboxd</h2>
        <p role="status">{done} of {films(batch.items.length)} done.</p>
      </section>
    );
  }
  return (
    <section className="batch">
      <h2>Sending stopped</h2>
      <p className="problem" role="alert">{stopped ?? "Sending was interrupted."}</p>
      <p>
        {done} of {films(batch.items.length)} done. If you continue, the app checks your diary before sending, to avoid
        logging anything twice.
      </p>
      <p className="buttons">
        <button type="button" className="primary" disabled={busy} onClick={onContinue}>Continue</button>
        <button type="button" disabled={busy} onClick={onReturn}>Put the rest back</button>
      </p>
    </section>
  );
}

function Film({ item }: { item: BatchItem }) {
  const name = (
    <>
      {item.title} {item.year && <span className="year">{item.year}</span>}
    </>
  );
  return item.link ? <a href={item.link} target="_blank" rel="noreferrer">{name}</a> : <span>{name}</span>;
}

/** What the file couldn't carry. */
function ByHand({ items }: { items: BatchItem[] }) {
  const left = items.filter((i) => i.like || i.spoilerReview !== null);
  if (left.length === 0) return null;
  return (
    <div className="by-hand">
      <h3>Add these by hand on Letterboxd</h3>
      <ul className="list">
        {left.map((item) => (
          <li key={item.id}>
            <Film item={item} />
            {item.like && <span className="muted">Like</span>}
            {item.spoilerReview !== null && (
              <span className="muted">{item.holdReview ? "Review with spoilers" : "Mark the review as having spoilers"}</span>
            )}
            {item.holdReview && (
              <details>
                <summary>Show review</summary>
                <p className="review-text">{item.spoilerReview}</p>
              </details>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

interface OpenBatchProps {
  batch: Batch;
  busy: boolean;
  onConfirm: (failed: number[]) => void;
  onReturn: () => void;
}

function OpenBatch({ batch, busy, onConfirm, onReturn }: OpenBatchProps) {
  const [failed, setFailed] = useState<Set<number>>(new Set());
  const guesses = batch.items.filter((i) => !i.hasId);
  return (
    <section className="batch">
      <h2>
        Waiting for you to import <span className="count">{films(batch.items.length)}</span>
      </h2>
      <ol>
        <li>
          Download{" "}
          {batch.files.map((name, i) => (
            <a key={name} className="file" href={api.exportFileUrl(batch.id, i + 1)} download={name}>
              {name}
            </a>
          ))}
        </li>
        <li>
          Choose {batch.files.length === 1 ? "it" : "each file"} on{" "}
          <a href="https://letterboxd.com/import/" target="_blank" rel="noreferrer">Letterboxd’s import page</a>, and check
          the list it shows. Letterboxd can’t undo an import.
          {guesses.length > 0 && (
            <p className="warning">
              Letterboxd will guess these from their titles, so check them closely: {guesses.map((i) => i.title).join("; ")}.
            </p>
          )}
        </li>
        <li>
          Come back here and untick anything that didn’t import.
          <details>
            <summary>Show films</summary>
            <ul className="list">
              {batch.items.map((item) => (
                <li key={item.id}>
                  <label className="check">
                    <input
                      type="checkbox"
                      checked={!failed.has(item.id)}
                      onChange={() => setFailed(toggled(failed, item.id))}
                    />
                    {item.title} {item.year && <span className="year">{item.year}</span>}
                  </label>
                  <span className="muted">{item.watchDate ? formatDate(item.watchDate) : "No date"}</span>
                </li>
              ))}
            </ul>
          </details>
        </li>
      </ol>
      <ByHand items={batch.items} />
      <p className="buttons">
        <button
          type="button"
          className="primary"
          disabled={busy || failed.size === batch.items.length}
          onClick={() => onConfirm([...failed])}
        >
          {failed.size === 0 ? "It’s all on Letterboxd" : `${films(batch.items.length - failed.size)} imported`}
        </button>
        <button type="button" disabled={busy} onClick={onReturn}>
          I didn’t import it
        </button>
      </p>
    </section>
  );
}
