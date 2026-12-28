import { useCallback, useEffect, useRef, useState } from "react";
import { APP } from "../config/app";
import type { Bootstrap, ItemAction, ItemSummary, QueueItem, QueueSummary } from "../shared/types";
import { api } from "./api";
import { Editor } from "./Editor";
import { Lists } from "./Lists";
import { SettingsPage } from "./SettingsPage";

function useRoute() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const update = () => setHash(location.hash);
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return hash.replace(/^#\/?/, "");
}

function loadVisited(): number[] {
  try {
    const value: unknown = JSON.parse(sessionStorage.getItem("visited") ?? "[]");
    return Array.isArray(value) ? value.filter((id) => Number.isInteger(id)) : [];
  } catch {
    return [];
  }
}

const DONE_TEXT: Record<ItemAction, string> = {
  save: "Saved",
  skip: "Skipped",
  ignore: "Ignored",
  restore: "Returned to the queue:",
};

export function App() {
  const route = useRoute();
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [queue, setQueue] = useState<QueueSummary | null>(null);
  const [item, setItem] = useState<QueueItem | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [visited, setVisited] = useState(loadVisited);
  const [toast, setToast] = useState<{ text: string; undoId?: number } | null>(null);
  const moveFocus = useRef(false);

  useEffect(() => {
    void (async () => {
      try {
        const loaded = await api.bootstrap();
        if (loaded.settings.timeZone === null) {
          const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
          loaded.settings = await api.updateSettings({ timeZone });
        }
        setQueue(await api.queue());
        setBoot(loaded);
      } catch (e) {
        setError((e as Error).message);
      }
    })();
  }, []);

  useEffect(() => sessionStorage.setItem("visited", JSON.stringify(visited.slice(-200))), [visited]);

  const onQueuePage = route === "" || route.startsWith("item/");
  const routeId = route.startsWith("item/") ? Number(route.slice(5)) : null;
  const currentId = onQueuePage ? (routeId ?? queue?.pending[0]?.id ?? null) : null;
  const ready = boot !== null && queue !== null;

  useEffect(() => {
    setItem(null);
    setError(null);
    if (!ready || currentId === null) return;
    let stale = false;
    api.item(currentId).then(
      (loaded) => !stale && setItem(loaded),
      (e: Error) => !stale && setError(e.message),
    );
    return () => {
      stale = true;
    };
  }, [ready, currentId]);

  useEffect(() => {
    if (!item || !moveFocus.current) return;
    moveFocus.current = false;
    document.getElementById("film-title")?.focus();
    window.scrollTo(0, 0);
  }, [item]);

  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), toast.undoId === undefined ? 3000 : 8000);
    return () => clearTimeout(timer);
  }, [toast]);

  const goTo = useCallback((id: number | null) => {
    moveFocus.current = true;
    location.hash = id === null ? "#/" : `#/item/${id}`;
  }, []);

  function onDone(done: QueueItem, action: ItemAction, next: QueueSummary) {
    setVisited((ids) => [...ids, done.id]);
    setQueue(next);
    setToast({ text: `${DONE_TEXT[action]} ${done.movie.title}`, ...(action !== "save" && { undoId: done.id }) });
    goTo(null);
  }

  function onBack() {
    const previous = visited.at(-1);
    if (previous === undefined) return;
    setVisited((ids) => ids.slice(0, -1));
    setToast(null);
    goTo(previous);
  }

  async function restore(id: number, open: boolean, title?: string) {
    try {
      setQueue(await api.act(id, "restore"));
      setToast(title ? { text: `${DONE_TEXT.restore} ${title}` } : null);
      if (open) {
        setVisited((ids) => (ids.at(-1) === id ? ids.slice(0, -1) : ids));
        goTo(id);
      }
    } catch (e) {
      setToast({ text: (e as Error).message });
    }
  }

  async function restoreSkipped() {
    try {
      moveFocus.current = true;
      setQueue(await api.restoreSkipped());
    } catch (e) {
      setToast({ text: (e as Error).message });
    }
  }

  function position(q: QueueSummary, current: QueueItem) {
    const left = `${q.pending.length} left in the queue`;
    const status = (["ready", "skipped", "ignored"] as const).find((s) => q[s].some((i) => i.id === current.id));
    if (!status) return left;
    return `${{ ready: "Ready to export", skipped: "Skipped", ignored: "Ignored" }[status]} · ${left}`;
  }

  const readyCount = queue?.ready.length ?? 0;
  const link = (href: string, active: boolean, text: string) => (
    <a href={href} aria-current={active ? "page" : undefined}>
      {text}
    </a>
  );

  return (
    <div className="shell">
      <nav aria-label="Main">
        <a className="brand" href="#/">
          {APP.name}
        </a>
        {link("#/", onQueuePage, "Queue")}
        {link("#/lists", route === "lists", `Saved${readyCount ? ` (${readyCount})` : ""}`)}
        {link("#/settings", route === "settings", "Settings")}
      </nav>

      {error && (
        <main className="page">
          <p className="problem" role="alert">{error}</p>
          <button type="button" onClick={() => location.reload()}>Reload</button>
        </main>
      )}
      {!error && ready && item && item.id === currentId && (
        <Editor
          key={item.id}
          item={item}
          boot={boot}
          position={position(queue, item)}
          canGoBack={visited.length > 0}
          onQueue={setQueue}
          onDone={onDone}
          onBack={onBack}
        />
      )}
      {!error && ready && onQueuePage && currentId === null && (
        <main className="page">
          <h1>You’re all caught up</h1>
          <p>
            {queue.ready.length} ready to export, {queue.skipped.length} skipped.
          </p>
          <p className="buttons">
            {queue.skipped.length > 0 && (
              <button type="button" className="primary" onClick={() => void restoreSkipped()}>
                Go through skipped films
              </button>
            )}
            {visited.length > 0 && <button type="button" onClick={onBack}>Back</button>}
            <a href="#/lists">See saved films</a>
          </p>
        </main>
      )}
      {!error && ready && route === "lists" && (
        <Lists queue={queue} onRestore={(i: ItemSummary) => void restore(i.id, false, i.title)} />
      )}
      {!error && ready && route === "settings" && (
        <SettingsPage settings={boot.settings} onSaved={(settings) => setBoot({ ...boot, settings })} />
      )}

      <div className="toast-area" role="status">
        {toast && (
          <div className="toast">
            <span>{toast.text}</span>
            {toast.undoId !== undefined && (
              <button type="button" onClick={() => void restore(toast.undoId!, true)}>Undo</button>
            )}
          </div>
        )}
      </div>
      <footer>{APP.disclaimer} Showing sample data.</footer>
    </div>
  );
}
