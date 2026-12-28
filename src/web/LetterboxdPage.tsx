import { useState, type FormEvent } from "react";
import type { LetterboxdStatus, Settings } from "../shared/types";
import { api } from "./api";

/** Shown above the queue while something on the Letterboxd page needs doing. */
export function LetterboxdNotice({ status }: { status: LetterboxdStatus }) {
  if (status.exportImportedAt === null) {
    return (
      <p className="banner">
        This queue includes films you may have already logged. <a href="#/letterboxd">Add your Letterboxd export</a> to
        leave them out.
      </p>
    );
  }
  const count = status.questions.length;
  if (count === 0) return null;
  return (
    <p className="banner">
      {count === 1 ? "1 film might" : `${count} films might`} already be on Letterboxd.{" "}
      <a href="#/letterboxd">Check {count === 1 ? "it" : "them"}</a>
    </p>
  );
}

interface Props {
  status: LetterboxdStatus;
  settings: Settings;
  onSettings: (settings: Settings) => void;
  onChange: (status: LetterboxdStatus) => Promise<void>;
}

export function LetterboxdPage({ status, settings, onSettings, onChange }: Props) {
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

  function saveMember(event: FormEvent) {
    event.preventDefault();
    void run(async () => {
      onSettings(await api.updateSettings({ letterboxdUser: member.trim() || null }));
      return api.refreshFeed();
    });
  }

  const imported = status.exportImportedAt && new Date(status.exportImportedAt * 1000);
  const question = status.questions[0];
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

      {question && (
        <section className="question">
          <h2>
            Is this the same film? <span className="count">{status.questions.length} to check</span>
          </h2>
          <p>
            On Plex: <strong>{film(question.movie)}</strong>
          </p>
          <ul className="list">
            {question.candidates.map((candidate) => (
              <li key={candidate.filmKey}>
                <span>
                  On Letterboxd:{" "}
                  {candidate.uri ? (
                    <a href={candidate.uri} target="_blank" rel="noreferrer">
                      {film(candidate)}
                    </a>
                  ) : (
                    film(candidate)
                  )}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => api.answerMatch(question.movie.id, candidate.filmKey, true))}
                >
                  Same film
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void run(() => api.answerMatch(question.movie.id, candidate.filmKey, false))}
                >
                  Different film
                </button>
              </li>
            ))}
          </ul>
          <p className="hint">Films waiting for an answer stay out of the queue.</p>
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
