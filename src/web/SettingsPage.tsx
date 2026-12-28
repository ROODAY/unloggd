import { useState, type FormEvent } from "react";
import type { Bootstrap, Settings, SyncStatus } from "../shared/types";
import { api } from "./api";

interface Props {
  boot: Bootstrap;
  sync: SyncStatus | null;
  onSaved: (settings: Settings) => void;
  onLibrary: (id: number, included: boolean) => void;
}

async function signOut() {
  await api.signOut();
  // Unsent drafts belong to this account, so don't leave them for the next person.
  localStorage.clear();
  sessionStorage.clear();
  location.assign("/");
}

export function SettingsPage({ boot, sync, onSaved, onLibrary }: Props) {
  const [form, setForm] = useState(boot.settings);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const zones = [...new Set([form.timeZone ?? "UTC", "UTC", ...Intl.supportedValuesOf("timeZone")])].sort();

  function edit(patch: Partial<Settings>) {
    setForm({ ...form, ...patch });
    setMessage(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const { timeZone, tagEnabled, tagName, rewatchOffers } = form;
      const saved = await api.updateSettings({ timeZone: timeZone ?? "UTC", tagEnabled, tagName, rewatchOffers });
      setForm(saved);
      onSaved(saved);
      setMessage({ ok: true, text: "Settings saved." });
    } catch (error) {
      setMessage({ ok: false, text: (error as Error).message });
    }
  }

  return (
    <main className="page">
      <h1>Settings</h1>
      <form onSubmit={submit}>
        <div className="field">
          <label className="label" htmlFor="zone">
            Time zone
          </label>
          <select id="zone" value={form.timeZone ?? "UTC"} onChange={(e) => edit({ timeZone: e.target.value })}>
            {zones.map((zone) => (
              <option key={zone}>{zone}</option>
            ))}
          </select>
          <p className="hint">Decides which day a late-night watch lands on.</p>
        </div>
        <div className="field">
          <label className="check">
            <input type="checkbox" checked={form.tagEnabled} onChange={(e) => edit({ tagEnabled: e.target.checked })} />
            Add a tag to every entry
          </label>
          <input
            type="text"
            aria-label="Tag name"
            disabled={!form.tagEnabled}
            value={form.tagName}
            maxLength={200}
            onChange={(e) => edit({ tagName: e.target.value })}
          />
          <p className="hint">
            Makes everything logged from here easy to find. Others may see it on your Letterboxd entries. Films you’ve
            already edited keep the tags they have.
          </p>
        </div>
        <div className="field">
          <label className="check">
            <input
              type="checkbox"
              checked={form.rewatchOffers}
              onChange={(e) => edit({ rewatchOffers: e.target.checked })}
            />
            Offer rewatches
          </label>
          <p className="hint">Brings back a film from your diary when Plex shows you played it again later.</p>
        </div>
        <button type="submit" className="primary">
          Save settings
        </button>
        <p role="status" className={message?.ok === false ? "problem" : "muted"}>
          {message?.text}
        </p>
      </form>

      {sync && (
        <section>
          <h2>Movie libraries</h2>
          <p className="hint">Only films from ticked libraries join the queue.</p>
          <ul className="list">
            {sync.libraries.map((library) => (
              <li key={library.id}>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={library.included}
                    onChange={(e) => onLibrary(library.id, e.target.checked)}
                  />
                  {library.title} <span className="muted">on {library.server}</span>
                </label>
              </li>
            ))}
          </ul>
          {sync.libraries.length === 0 && <p className="muted">No movie libraries found yet.</p>}
        </section>
      )}

      {!boot.demo && (
        <section>
          <h2>Account</h2>
          <p>Signed in with Plex as {boot.userName}.</p>
          <p className="buttons">
            <button type="button" onClick={() => void signOut()}>
              Sign out
            </button>
          </p>
        </section>
      )}
    </main>
  );
}
