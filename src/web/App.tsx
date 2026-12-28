import { useCallback, useEffect, useRef, useState } from "react";
import { APP } from "../config/app";
import type { Bootstrap, ItemAction, ItemSummary, LetterboxdStatus, QueueItem, QueueSummary, SyncStatus } from "../shared/types";
import { api, ApiError } from "./api";
import { Editor } from "./Editor";
import { LetterboxdNotice, LetterboxdPage } from "./LetterboxdPage";
import { Lists } from "./Lists";
import { SettingsPage } from "./SettingsPage";
import { SignIn } from "./SignIn";
import { SyncBar } from "./SyncBar";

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
  const [signedOut, setSignedOut] = useState(false);
  const [sync, setSync] = useState<SyncStatus | null>(null);
  const [letterboxd, setLetterboxd] = useState<LetterboxdStatus | null>(null);
  const [pinnedId, setPinnedId] = useState<number | null>(null);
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
        // Sync status comes before the queue, so a sync that has finished is fully in the queue.
        if (!loaded.demo) {
          setSync(await api.syncStatus());
          setLetterboxd(await api.letterboxd());
        }
        setQueue(await api.queue());
        setBoot(loaded);
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) return setSignedOut(true);
        setError((e as Error).message);
      }
    })();
  }, []);

  useEffect(() => sessionStorage.setItem("visited", JSON.stringify(visited.slice(-200))), [visited]);

  const onDatesPage = route === "dates";
  const onLetterboxdPage = route === "letterboxd" || route === "letterboxd/failed";
  const onQueuePage = route === "" || onDatesPage || route.startsWith("item/");
  const activeList = queue ? (onDatesPage ? queue.addDates : queue.pending) : [];
  const routeId = route.startsWith("item/") ? Number(route.slice(5)) : null;
  // A sync can add newer films to the front. Stay on the film being worked on until it's done.
  const pinned = activeList.find((i) => i.id === pinnedId)?.id;
  // Servers arrive one by one in the first sync, so the order isn't right until it ends.
  const firstSync = sync !== null && sync.running && sync.lastSyncedAt === null;
  const currentId = onQueuePage && !firstSync ? (routeId ?? pinned ?? activeList[0]?.id ?? null) : null;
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

  useEffect(() => setPinnedId(currentId), [currentId]);

  // While a sync runs, check on it and pick up films as they arrive.
  useEffect(() => {
    if (!sync?.running) return;
    const timer = setTimeout(async () => {
      try {
        const next = await api.syncStatus();
        if (!next.running) {
          setQueue(await api.queue());
          setLetterboxd(await api.letterboxd());
        }
        setSync(next);
      } catch {
        setSync({ ...sync });
      }
    }, 1500);
    return () => clearTimeout(timer);
  }, [sync]);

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

  const goTo = useCallback((page: string) => {
    moveFocus.current = true;
    location.hash = `#/${page}`;
  }, []);

  function onDone(done: QueueItem, action: ItemAction, next: QueueSummary) {
    setVisited((ids) => [...ids, done.id]);
    setQueue(next);
    setToast({ text: `${DONE_TEXT[action]} ${done.movie.title}`, ...(action !== "save" && { undoId: done.id }) });
    goTo(done.kind === "add-dates" ? "dates" : "");
  }

  function onBack() {
    const previous = visited.at(-1);
    if (previous === undefined) return;
    setVisited((ids) => ids.slice(0, -1));
    setToast(null);
    goTo(`item/${previous}`);
  }

  async function restore(id: number, open: boolean, title?: string) {
    try {
      setQueue(await api.act(id, "restore"));
      setToast(title ? { text: `${DONE_TEXT.restore} ${title}` } : null);
      if (open) {
        setVisited((ids) => (ids.at(-1) === id ? ids.slice(0, -1) : ids));
        goTo(`item/${id}`);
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
    const left =
      current.kind === "add-dates" ? `${q.addDates.length} left without a date` : `${q.pending.length} left in the queue`;
    const status = (["ready", "skipped", "ignored"] as const).find((s) => q[s].some((i) => i.id === current.id));
    if (!status) return left;
    return `${{ ready: "Saved", skipped: "Skipped", ignored: "Ignored" }[status]} · ${left}`;
  }

  const readyCount = queue?.ready.length ?? 0;
  const link = (href: string, active: boolean, text: string) => (
    <a href={href} aria-current={active ? "page" : undefined}>
      {text}
    </a>
  );

  /** Shows the change at once, and puts it back if the server refuses. */
  function setLibrary(id: number, included: boolean) {
    const before = sync;
    if (!before) return;
    setSync({ ...before, libraries: before.libraries.map((l) => (l.id === id ? { ...l, included } : l)) });
    void changeSync(api.setLibrary(id, included), before);
  }

  async function changeSync(action: Promise<SyncStatus>, before = sync) {
    try {
      setSync(await action);
      setQueue(await api.queue());
      setLetterboxd(await api.letterboxd());
    } catch (e) {
      setSync(before);
      setToast({ text: (e as Error).message });
    }
  }

  if (signedOut) return <SignIn failed={route === "sign-in-failed"} />;

  return (
    <div className="shell">
      <nav aria-label="Main">
        <a className="brand" href="#/">
          {APP.name}
        </a>
        {link("#/", onQueuePage && !onDatesPage, "Queue")}
        {queue && (queue.addDates.length > 0 || onDatesPage) && link("#/dates", onDatesPage, `Add dates (${queue.addDates.length})`)}
        {link("#/lists", route === "lists", `Saved${readyCount ? ` (${readyCount})` : ""}`)}
        {boot && !boot.demo && link("#/letterboxd", onLetterboxdPage, "Letterboxd")}
        {link("#/settings", route === "settings", "Settings")}
      </nav>

      {ready && sync && onQueuePage && <SyncBar sync={sync} onSync={() => void changeSync(api.sync())} />}

      {ready && letterboxd && onQueuePage && !firstSync && <LetterboxdNotice status={letterboxd} />}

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
      {!error && ready && onQueuePage && currentId === null && !firstSync && (
        <main className="page">
          <h1>{onDatesPage ? "No dates left to add" : "You’re all caught up"}</h1>
          <p>
            {queue.ready.length} saved, {queue.skipped.length} skipped.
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
        <Lists queue={queue} onQueue={setQueue} onRestore={(i: ItemSummary) => void restore(i.id, false, i.title)} />
      )}
      {!error && ready && onLetterboxdPage && letterboxd && (
        <LetterboxdPage
          connectFailed={route === "letterboxd/failed"}
          status={letterboxd}
          settings={boot.settings}
          onSettings={(settings) => setBoot({ ...boot, settings })}
          onChange={async (status) => {
            setLetterboxd(status);
            setQueue(await api.queue());
            setBoot(await api.bootstrap());
          }}
        />
      )}
      {!error && ready && route === "settings" && (
        <SettingsPage
          boot={boot}
          sync={sync}
          onSaved={async (settings) => {
            setBoot({ ...boot, settings });
            setQueue(await api.queue());
          }}
          onLibrary={setLibrary}
        />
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
      <footer>
        {APP.disclaimer}
        {boot?.demo && " Showing sample data."}
      </footer>
    </div>
  );
}
