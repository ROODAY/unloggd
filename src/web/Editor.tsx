import { useLayoutEffect, useRef, useState } from "react";
import { formatDate, toLocalDate } from "../shared/dates";
import { MAX_REVIEW_LENGTH, draftProblem, withDate } from "../shared/draft";
import { addTags } from "../shared/tags";
import type { Bootstrap, Draft, ItemAction, QueueItem, QueueSummary } from "../shared/types";
import { api } from "./api";
import { DraftSaver, readBackup, type SaveState } from "./draftSaver";
import { Poster } from "./Poster";
import { StarRating } from "./StarRating";
import { TagInput } from "./TagInput";

interface Props {
  item: QueueItem;
  boot: Bootstrap;
  position: string;
  canGoBack: boolean;
  onQueue: (queue: QueueSummary) => void;
  onDone: (item: QueueItem, action: ItemAction, queue: QueueSummary) => void;
  onBack: () => void;
}

const SAVE_TEXT: Record<SaveState, string> = {
  idle: "",
  saving: "Saving draft…",
  saved: "Draft saved",
  error: "Draft not saved to the server. Trying again; it's kept in this browser.",
};

function isTyping(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  if (target instanceof HTMLInputElement) return target.type !== "checkbox";
  return target.matches("textarea, select");
}

export function Editor({ item, boot, position, canGoBack, onQueue, onDone, onBack }: Props) {
  const { movie, watchOptions, letterboxdDates } = item;
  const { fieldNotes } = boot;
  const [draft, setDraft] = useState<Draft>(() => readBackup(item.id, localStorage) ?? item.draft);
  const [custom, setCustom] = useState(
    () => draft.addToDiary && !watchOptions.some((o) => o.date === draft.watchDate),
  );
  const [tagText, setTagText] = useState("");
  const [saveState, setSaveState] = useState<SaveState>("idle");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const saver = useRef<DraftSaver | null>(null);
  const today = toLocalDate(Math.floor(Date.now() / 1000), boot.settings.timeZone ?? "UTC");

  useLayoutEffect(() => {
    const current = new DraftSaver(
      item.id,
      async (d) => onQueue(await api.saveDraft(item.id, d)),
      setSaveState,
      localStorage,
    );
    saver.current = current;
    const backup = readBackup(item.id, localStorage);
    if (backup) current.change(backup);
    const flush = () => void current.flush();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
    // The parent remounts this component for each film.
  }, []);

  function change(next: Draft) {
    setDraft(next);
    setProblem(null);
    saver.current?.change(next);
  }
  const update = (patch: Partial<Draft>) => change({ ...draft, ...patch });
  const setDate = (date: string | null) => change(withDate(draft, date, item));

  function chooseDate(value: string) {
    setCustom(value === "custom");
    if (value === "none") update({ addToDiary: false });
    else setDate(value === "custom" ? null : value);
  }

  function toggleDiary(on: boolean) {
    if (!on) return chooseDate("none");
    const latest = watchOptions.find((o) => o.kind === "played");
    chooseDate(latest?.date ?? "custom");
  }

  async function run(action: ItemAction) {
    if (busyRef.current) return;
    const final = { ...draft, tags: addTags(draft.tags, tagText) };
    const issue = action === "save" ? draftProblem(final, today) : null;
    if (issue) {
      setProblem(issue);
      document.getElementById(custom ? "custom-date" : draft.addToDiary ? "watch-date" : "review")?.focus();
      return;
    }
    busyRef.current = true;
    setBusy(true);
    setProblem(null);
    try {
      if (!(await saver.current!.flush())) throw new Error("Your changes haven't reached the server yet. Try again.");
      onDone(item, action, await api.act(item.id, action, action === "save" ? final : undefined));
    } catch (error) {
      setProblem((error as Error).message);
      busyRef.current = false;
      setBusy(false);
    }
  }

  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      if (!event.repeat) void run("save");
      return;
    }
    if (event.key === "Escape" && event.target instanceof HTMLElement && isTyping(event.target)) {
      event.target.blur();
      return;
    }
    if (event.ctrlKey || event.metaKey || event.altKey || event.repeat || isTyping(event.target)) return;
    const key = event.key.toLowerCase();
    const actions: Record<string, () => void> = {
      s: () => void run("skip"),
      i: () => void run("ignore"),
      b: () => canGoBack && onBack(),
      l: () => update({ like: !draft.like }),
      d: () => document.getElementById("watch-date")?.focus(),
      r: () => document.getElementById("review")?.focus(),
      t: () => document.getElementById("tags")?.focus(),
      "0": () => update({ rating: null }),
    };
    const star = Number(key);
    if (star >= 1 && star <= 5) {
      event.preventDefault();
      update({ rating: draft.rating === star ? star - 0.5 : star });
    } else if (actions[key]) {
      event.preventDefault();
      actions[key]();
    }
  };
  const latestOnKey = useRef(onKey);
  useLayoutEffect(() => {
    latestOnKey.current = onKey;
  });
  useLayoutEffect(() => {
    const listener = (event: KeyboardEvent) => latestOnKey.current(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const hasReview = draft.review.trim() !== "";
  const earlier = [...watchOptions.filter((o) => o.kind === "played").map((o) => o.date), ...letterboxdDates]
    .filter((date) => draft.watchDate !== null && date < draft.watchDate)
    .sort()
    .at(-1);
  const unsure = watchOptions.find((o) => o.kind === "unsure")?.date;
  const toolTag = boot.settings.tagName;

  return (
    <main className="editor">
      <div className="panel-title">
        <h2>I watched…</h2>
        <span className="muted">{position}</span>
      </div>
      <form className="panel-body" onSubmit={(e) => e.preventDefault()} aria-busy={busy}>
        <Poster item={item} />
        <header>
          <h1 id="film-title" tabIndex={-1}>
            {movie.title} {movie.year && <span className="year">{movie.year}</span>}
          </h1>
          {item.kind === "add-dates" && (
            <p className="hint">Already on Letterboxd with no date. Saving this adds a diary entry.</p>
          )}
          {letterboxdDates.length > 0 && (
            <p className="hint">On Letterboxd since {formatDate(letterboxdDates.at(-1)!)}. Plex shows a newer watch.</p>
          )}
        </header>

        <div className="when">
          <div className="watched">
            <label className="check">
              <input type="checkbox" checked={draft.addToDiary} onChange={(e) => toggleDiary(e.target.checked)} />
              {draft.addToDiary ? "Watched on" : "Add to your diary?"}
            </label>
            {draft.addToDiary && (
              <select
                id="watch-date"
                aria-label="Watch date"
                value={custom ? "custom" : (draft.watchDate ?? "custom")}
                onChange={(e) => chooseDate(e.target.value)}
              >
                {watchOptions.map((o) => (
                  <option key={o.date} value={o.date}>
                    {formatDate(o.date)}
                    {o.kind === "unsure" ? " (not certain)" : ""}
                  </option>
                ))}
                <option value="custom">Custom date…</option>
                <option value="none">No date</option>
              </select>
            )}
            {draft.addToDiary && custom && (
              <input
                type="date"
                id="custom-date"
                aria-label="Custom watch date"
                max={today}
                value={draft.watchDate ?? ""}
                onChange={(e) => setDate(e.target.value || null)}
              />
            )}
          </div>
          {draft.addToDiary && (
            <label className="check">
              <input
                type="checkbox"
                checked={draft.rewatch}
                onChange={(e) => update({ rewatch: e.target.checked, rewatchTouched: true })}
              />
              I’ve watched this before
            </label>
          )}
          {draft.addToDiary && earlier && <p className="hint">Earlier watch: {formatDate(earlier)}</p>}
          {!draft.addToDiary && unsure && (
            <p className="hint">
              Plex shows {formatDate(unsure)}, but that may be when it was marked watched, not when you saw it.{" "}
              <button type="button" className="quiet" onClick={() => chooseDate(unsure)}>
                Use that date
              </button>
            </p>
          )}
          {!draft.addToDiary && fieldNotes.undated && <p className="hint">{fieldNotes.undated}</p>}
        </div>

        <div className={hasReview ? "review has-text" : "review"}>
          <textarea
            id="review"
            aria-label="Review"
            rows={4}
            maxLength={MAX_REVIEW_LENGTH}
            placeholder="Add a review…"
            value={draft.review}
            onChange={(e) =>
              update({ review: e.target.value, spoilers: e.target.value.trim() ? draft.spoilers : false })
            }
          />
          {hasReview && (
            <label className="check spoiler-bar">
              <input
                type="checkbox"
                checked={draft.spoilers}
                onChange={(e) => update({ spoilers: e.target.checked })}
              />
              Contains spoilers
            </label>
          )}
          {draft.spoilers && fieldNotes.spoilers && <p className="hint">{fieldNotes.spoilers}</p>}
        </div>

        <div className="details">
          <div className="field tag-field">
            <div className="label-row">
              <label className="label" htmlFor="tags">
                Tags
              </label>
              <span className="hint wide">Press Tab to complete, Enter to create</span>
            </div>
            <TagInput
              tags={draft.tags}
              known={boot.knownTags}
              text={tagText}
              onText={setTagText}
              onChange={(tags) => update({ tags })}
            />
            {draft.tags.includes(toolTag) && (
              <p className="hint">Others may see “{toolTag}” on your Letterboxd entry.</p>
            )}
          </div>
          <div className="field">
            <div className="label-row">
              <span className="label">Rating</span>
              <span className="hint">{draft.rating ?? 0} out of 5</span>
            </div>
            <StarRating value={draft.rating} onChange={(rating) => update({ rating })} />
          </div>
          <div className="field like-field">
            <span className="label" aria-hidden="true">
              Like
            </span>
            <button
              type="button"
              className="like"
              aria-label="Like"
              aria-pressed={draft.like}
              onClick={() => update({ like: !draft.like })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M12 21C5 15.5 2 12 2 8.200 2 5.300 4.200 3 7 3c2 0 3.900 1.100 5 3 1.100-1.900 3-3 5-3 2.800 0 5 2.300 5 5.200 0 3.800-3 7.300-10 12.800z" />
              </svg>
            </button>
          </div>
          {draft.like && fieldNotes.like && <p className="hint like-note">{fieldNotes.like}</p>}
        </div>

        <p className={`save-state ${saveState}`} role="status">
          {SAVE_TEXT[saveState]}
        </p>

        <div className="actions">
          <p className="problem" role="alert">
            {problem}
          </p>
          <button type="button" disabled={busy || !canGoBack} onClick={onBack}>
            Back
          </button>
          <button type="button" disabled={busy} onClick={() => void run("ignore")}>
            Ignore<span className="wide"> permanently</span>
          </button>
          <button type="button" disabled={busy} onClick={() => void run("skip")}>
            Skip for now
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => void run("save")}>
            Save and next
          </button>
        </div>
      </form>

      <details className="shortcuts">
        <summary>Keyboard shortcuts</summary>
        <dl>
          <dt><kbd>Ctrl</kbd> <kbd>Enter</kbd></dt><dd>Save and next</dd>
          <dt><kbd>1</kbd>–<kbd>5</kbd></dt><dd>Rate; press again for half a star less</dd>
          <dt><kbd>0</kbd></dt><dd>Clear the rating</dd>
          <dt><kbd>L</kbd></dt><dd>Like</dd>
          <dt><kbd>D</kbd> <kbd>R</kbd> <kbd>T</kbd></dt><dd>Go to date, review or tags</dd>
          <dt><kbd>Esc</kbd></dt><dd>Leave a text box</dd>
          <dt><kbd>S</kbd> <kbd>I</kbd> <kbd>B</kbd></dt><dd>Skip, ignore or go back</dd>
        </dl>
      </details>
    </main>
  );
}
