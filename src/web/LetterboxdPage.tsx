import { Fragment, useState, type FormEvent } from "react";
import type { LetterboxdStatus, Settings } from "../shared/types";
import { api } from "./api";

/** Shown above the queue until an export has been added. */
export function LetterboxdNotice({ status }: { status: LetterboxdStatus }) {
  if (status.exportImportedAt === null && !status.api?.lastReadAt) {
    return (
      <p className="banner">
        This queue includes films you may have already logged. <a href="#/letterboxd">Add your Letterboxd export</a> to
        leave them out.
      </p>
    );
  }
  return null;
}

interface Props {
  connectFailed: boolean;
  status: LetterboxdStatus;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onChange: (status: LetterboxdStatus) => Promise<void>;
}

export function LetterboxdPage({ connectFailed, status, settings, onSettings, onChange }: Props) {
  const [member, setMember] = useState(settings.letterboxdUser ?? "");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);

  async function run(action: () => Promise<LetterboxdStatus>) {
    setBusy(true);
    setProblem(null);
    try {
      await onChange(await action());
    } catch (error) {
      setProblem((error as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function connect() {
    setBusy(true);
    try {
      location.href = (await api.connectLetterboxd()).url;
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  function saveMember(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      onSettings(await api.updateSettings({ letterboxdUser: member.trim() || null }));
      return api.refreshFeed();
    });
  }

  const imported = status.exportImportedAt && new Date(status.exportImportedAt * 1000);
  const film = (f: { title: string; year: number | null }) => (
    <>
      {f.title} {f.year && <span className="year">{f.year}</span>}
    </>
  );

  return (
    <main className="page" aria-busy={busy}>
      <h1>What’s already on Letterboxd</h1>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}

      {status.api && (
        <section>
          <h2>Your account</h2>
          {connectFailed && !status.api.username && (
            <p className="problem" role="alert">Your account wasn’t connected. Try again.</p>
          )}
          {status.api.error && <p className="problem">{status.api.error}</p>}
          {status.api.username ? (
            <p>
              Connected as {status.api.username}. Films you save can be sent straight to Letterboxd.
              {status.api.lastReadAt &&
                ` Read ${new Date(status.api.lastReadAt * 1000).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. Films: ${status.films}, diary entries: ${status.diaryEntries}.`}
            </p>
          ) : (
            <p>Connect on Letterboxd’s own page to leave out what you’ve logged and send films without a file.</p>
          )}
          <p className="hint">This is new and hasn’t been tested with real Letterboxd accounts.</p>
          <p className="buttons">
            {(!status.api.username || status.api.error) && (
              <button type="button" className="primary" disabled={busy} onClick={() => void connect()}>
                Connect Letterboxd
              </button>
            )}
            {status.api.username && (
              <>
                <button type="button" disabled={busy} onClick={() => void run(api.readLetterboxd)}>Check for new entries</button>
                <button type="button" disabled={busy} onClick={() => void run(api.disconnectLetterboxd)}>Disconnect</button>
              </>
            )}
          </p>
        </section>
      )}

      <section>
        <h2>Account export</h2>
        <p>
          {imported
            ? `Added ${imported.toLocaleDateString(undefined, { dateStyle: "medium" })}. Letterboxd has ${status.films} of your films and ${status.diaryEntries} diary entries; ${status.matched} of those films are on Plex too.`
            : "Letterboxd can give you a zip file of everything you’ve logged. Films in it are left out of your queue."}
        </p>
        <p>
          Get it from{" "}
          <a href="https://letterboxd.com/settings/data/" target="_blank" rel="noreferrer">
            Letterboxd’s data settings
          </a>
          , then choose the zip here{imported ? " to replace the last one" : ""}.
        </p>
        <input
          type="file"
          accept=".zip,application/zip"
          aria-label="Letterboxd export zip"
          disabled={busy}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void run(() => api.uploadExport(file));
          }}
        />
        <p className="hint">Only your films, dates, ratings and tags are kept. The zip itself isn’t stored.</p>
      </section>

      {status.uncertain.length > 0 && (
        <section>
          <h2>Not sure about {status.uncertain.length === 1 ? "1 film" : `${status.uncertain.length} films`}</h2>
          <p>These might already be on Letterboxd, so they’re left out of your queue for now.</p>
          <details>
            <summary>Show them</summary>
            <ul className="list">
              {status.uncertain.map(({ movie, candidates }) => (
                <li key={movie.id}>
                  <span>
                    {film(movie)} on Plex, maybe{" "}
                    {candidates.map((c, i) => (
                      <Fragment key={i}>
                        {i > 0 && " or "}
                        {film(c)}
                      </Fragment>
                    ))}{" "}
                    on Letterboxd
                  </span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      <section>
        <h2>Recent activity (optional)</h2>
        <form onSubmit={saveMember}>
          <div className="field">
            <label className="label" htmlFor="member">
              Letterboxd username
            </label>
            <input
              id="member"
              type="text"
              autoCapitalize="none"
              autoComplete="off"
              maxLength={40}
              value={member}
              onChange={(e) => setMember(e.target.value)}
            />
            <p className="hint">Checks your public feed for films you’ve logged since the export.</p>
          </div>
          {status.feedError && <p className="problem">{status.feedError}</p>}
          <button type="submit" disabled={busy}>
            {settings.letterboxdUser ? "Save and check feed" : "Use my feed"}
          </button>
        </form>
      </section>
    </main>
  );
}
