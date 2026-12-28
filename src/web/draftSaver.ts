import type { Draft } from "../shared/types";

export type SaveState = "idle" | "saving" | "saved" | "error";

type Backup = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const backupKey = (id: number) => `draft-backup:${id}`;

/** An unsaved draft left behind when the tab closed before the server confirmed it. */
export function readBackup(id: number, storage: Backup): Draft | null {
  try {
    return JSON.parse(storage.getItem(backupKey(id)) ?? "null") as Draft | null;
  } catch {
    return null;
  }
}

/**
 * Autosaves one film's draft. Each change goes to browser storage straight away, then to
 * the server after a short pause. The stored copy is removed once the server has it, so
 * closing the tab mid-pause loses nothing. Requests never overlap, so an older draft can't
 * overwrite a newer one.
 */
export class DraftSaver {
  private latest: Draft | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | null = null;

  constructor(
    private readonly id: number,
    private readonly send: (draft: Draft) => Promise<void>,
    private readonly onState: (state: SaveState) => void,
    private readonly storage: Backup,
    private readonly delay = 500,
    private readonly retryDelay = 5000,
  ) {}

  change(draft: Draft) {
    this.latest = draft;
    try {
      this.storage.setItem(backupKey(this.id), JSON.stringify(draft));
    } catch {
      // Storage can be full or blocked. The server save still runs.
    }
    this.schedule(this.delay);
  }

  /** Send anything unsaved now. Resolves false if the server didn't accept it. */
  async flush(): Promise<boolean> {
    clearTimeout(this.timer);
    this.running ??= this.drain().finally(() => (this.running = null));
    await this.running;
    return this.latest === null;
  }

  /** Forget pending changes because the server already has them by another route. */
  discard() {
    clearTimeout(this.timer);
    this.latest = null;
    this.clearBackup();
  }

  stop() {
    clearTimeout(this.timer);
  }

  private schedule(delay: number) {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush(), delay);
  }

  private clearBackup() {
    try {
      this.storage.removeItem(backupKey(this.id));
    } catch {
      // Nothing was stored.
    }
  }

  private async drain() {
    if (!this.latest) return;
    while (this.latest) {
      const sending: Draft = this.latest;
      this.onState("saving");
      try {
        await this.send(sending);
      } catch {
        this.onState("error");
        this.schedule(this.retryDelay);
        return;
      }
      if (this.latest === sending) this.discard();
    }
    this.onState("saved");
  }
}
