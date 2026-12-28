import { useState } from "react";
import { APP } from "../config/app";
import { api } from "./api";

export function SignIn({ failed }: { failed: boolean }) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(failed ? "Plex didn’t confirm the sign-in. Try again." : null);

  async function start() {
    setBusy(true);
    setProblem(null);
    try {
      location.assign((await api.signIn()).url);
    } catch (error) {
      setProblem((error as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="shell">
      <nav aria-label="Main">
        <span className="brand">{APP.name}</span>
      </nav>
      <main className="page">
        <h1>Log what you’ve watched on Plex</h1>
        <p>
          {APP.name} finds films you’ve watched on any Plex server you can use, then lets you add them to Letterboxd one
          at a time.
        </p>
        <p className="muted">
          Plex will ask you to approve access to your account. {APP.name} only reads your watch history, ratings and
          libraries. It never changes anything on Plex.
        </p>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        <button type="button" className="primary" disabled={busy} onClick={() => void start()}>
          Sign in with Plex
        </button>
      </main>
      <footer>{APP.disclaimer}</footer>
    </div>
  );
}
