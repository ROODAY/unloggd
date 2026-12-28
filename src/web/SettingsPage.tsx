import { useState, type FormEvent } from "react";
import type { Settings } from "../shared/types";
import { api } from "./api";

export function SettingsPage({ settings, onSaved }: { settings: Settings; onSaved: (settings: Settings) => void }) {
  const [form, setForm] = useState(settings);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const zones = [...new Set([form.timeZone ?? "UTC", "UTC", ...Intl.supportedValuesOf("timeZone")])].sort();

  function edit(patch: Partial<Settings>) {
    setForm({ ...form, ...patch });
    setMessage(null);
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    try {
      const saved = await api.updateSettings({ ...form, timeZone: form.timeZone ?? "UTC" });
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
        <button type="submit" className="primary">
          Save settings
        </button>
        <p role="status" className={message?.ok === false ? "problem" : "muted"}>
          {message?.text}
        </p>
      </form>
    </main>
  );
}
