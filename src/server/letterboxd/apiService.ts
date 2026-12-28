import { eq } from "drizzle-orm";
import type { LetterboxdApiStatus } from "../../shared/types";
import type { Batches, PendingItem } from "../batches";
import type { Db } from "../db";
import { StoreError } from "../errors";
import { letterboxdConnections as connections } from "../schema";
import type { Vault } from "../secrets";
import { apiSubmit, csvSubmit, type SubmitMethod } from "../submit";
import { LetterboxdApiError, type ApiFilm, type LetterboxdApiClient, type Tokens } from "./apiClient";
import type { LetterboxdEntry } from "./export";
import type { LetterboxdService } from "./service";

const seconds = () => Math.floor(Date.now() / 1000);
const READ_EVERY = 24 * 60 * 60;
/** How long to wait before each look for an entry Letterboxd didn't confirm. */
const LOOK_AGAIN_MS = [2_000, 5_000, 10_000];

const RECONNECT = "Letterboxd no longer accepts this connection. Connect your account again.";

/** Users' Letterboxd accounts: connecting them, reading what's logged, and sending entries. */
export class LetterboxdApiService {
  private readonly refreshing = new Map<number, Promise<string>>();
  private readonly sending = new Map<number, Promise<void>>();
  private readonly stopped = new Map<number, string>();

  constructor(
    private readonly db: Db,
    private readonly vault: Vault,
    private readonly client: LetterboxdApiClient,
    private readonly letterboxd: LetterboxdService,
    private readonly wait: (ms: number) => Promise<void> = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  ) {}

  methodFor(userId: number): SubmitMethod {
    return this.row(userId) ? apiSubmit : csvSubmit;
  }

  status(userId: number): LetterboxdApiStatus {
    const row = this.row(userId);
    return { username: row?.username ?? null, lastReadAt: row?.lastReadAt ?? null, error: row?.error ?? null };
  }

  sendStatus(userId: number) {
    return { sending: this.sending.has(userId), stopped: this.stopped.get(userId) ?? null };
  }

  requireIdle(userId: number) {
    if (this.sending.has(userId)) throw new StoreError(409, "Wait until your films have been sent.");
  }

  connectUrl(state: string, redirectUri: string): string {
    return this.client.authorizeUrl(state, redirectUri);
  }

  async connect(userId: number, code: string, redirectUri: string) {
    const tokens = await this.client.exchangeCode(code, redirectUri);
    const member = await this.client.me(tokens.accessToken);
    this.requireIdle(userId);
    const saved = { memberId: member.id, username: member.username, ...this.seal(tokens), lastReadAt: null, error: null };
    this.db
      .insert(connections)
      .values({ userId, ...saved })
      .onConflictDoUpdate({ target: connections.userId, set: saved })
      .run();
    this.stopped.delete(userId);
    await this.read(userId);
  }

  disconnect(userId: number) {
    this.requireIdle(userId);
    this.db.delete(connections).where(eq(connections.userId, userId)).run();
    this.stopped.delete(userId);
  }

  /** Reads every film and diary entry. Problems are kept for the user to see. */
  async read(userId: number) {
    const memberId = this.row(userId)?.memberId;
    if (memberId === undefined) return;
    try {
      const films = await this.withToken(userId, (token) => this.client.watchedFilms(token, memberId));
      const diary = await this.withToken(userId, (token) => this.client.diary(token, memberId));
      // The user may have disconnected or switched accounts in the meantime.
      if (this.row(userId)?.memberId !== memberId) return;

      const ratings = new Map(films.map((f) => [f.id, ratingBy(f, memberId)]));
      const dated = new Set(diary.map((e) => e.film.id));
      this.letterboxd.saveApiEntries(userId, [
        ...diary.map((e) => toEntry(e.film, e.diaryDetails?.diaryDate ?? null, e.rating ?? ratings.get(e.film.id) ?? null)),
        ...films.filter((f) => !dated.has(f.id)).map((f) => toEntry(f, null, ratings.get(f.id) ?? null)),
      ]);
      this.update(userId, { lastReadAt: seconds(), error: null });
    } catch (error) {
      if (!(error instanceof LetterboxdApiError)) throw error;
      if (this.row(userId)?.memberId === memberId) this.update(userId, { error: error.kind === "auth" ? RECONNECT : error.message });
    }
  }

  /** Reads accounts that haven't been read for a day. */
  async readAll() {
    for (const { userId, lastReadAt } of this.db.select().from(connections).all()) {
      if ((lastReadAt ?? 0) < seconds() - READ_EVERY) await this.read(userId);
    }
  }

  /** Sends what's left of a batch in the background. The user approved every entry in it. */
  send(userId: number, batches: Batches, batchId: number) {
    this.requireIdle(userId);
    if (!this.row(userId)) throw new StoreError(409, "Connect your Letterboxd account first.");
    const items = batches.unsent(batchId);
    this.stopped.delete(userId);
    const job = this.sendItems(userId, batches, items)
      .catch((error: unknown) => {
        if (!(error instanceof LetterboxdApiError)) console.error("Sending failed:", error);
        this.stopped.set(userId, error instanceof LetterboxdApiError ? error.message : "Something went wrong while sending.");
      })
      .finally(() => {
        this.sending.delete(userId);
        this.letterboxd.rebuild(userId);
      })
      .catch((error: unknown) => console.error("Updating the queue failed:", error));
    this.sending.set(userId, job);
    return job;
  }

  private async sendItems(userId: number, batches: Batches, items: PendingItem[]) {
    for (const item of items) {
      let refusal: string | null;
      try {
        refusal = await this.sendItem(userId, batches, item);
      } catch (error) {
        if (!(error instanceof LetterboxdApiError) || error.kind !== "refused") throw error;
        refusal = error.message;
      }
      batches.finish(item.id, refusal);
    }
  }

  /** Returns null once the entry is on Letterboxd, or why it was refused. */
  private async sendItem(userId: number, batches: Batches, item: PendingItem): Promise<string | null> {
    const { data } = item;
    const { memberId } = this.row(userId)!;
    if (data.tmdbId === null && data.imdbId === null) {
      return "Plex has no TMDB or IMDb ID for this film, so the app can't be sure which one it is on Letterboxd.";
    }
    const film = await this.withToken(userId, (token) => this.client.findFilm(token, data));
    if (!film) return "Letterboxd didn't find a film with this TMDB or IMDb ID.";

    const date = data.draft.addToDiary ? data.draft.watchDate : null;
    if (date === null && !data.draft.review.trim()) {
      await this.withToken(userId, (token) => this.client.markWatched(token, film.id, data.draft));
      return null;
    }

    const isThere = async () => (await this.withToken(userId, (token) => this.client.findEntry(token, memberId, film.id, date))) !== null;
    const mayHaveArrived = item.attemptedAt !== null;
    if (await isThere()) {
      if (mayHaveArrived) return null;
      return date === null
        ? "You already have a review of this film with no date, so this wasn't sent."
        : "This film is already in your diary on this date, so it wasn't sent.";
    }

    batches.setAttempted(item.id, true);
    try {
      await this.withToken(userId, (token) => this.client.createEntry(token, film.id, data.draft));
      return null;
    } catch (error) {
      if (!(error instanceof LetterboxdApiError)) throw error;
      if (error.kind !== "unclear") {
        if (!mayHaveArrived) batches.setAttempted(item.id, false);
        throw error;
      }
      // Sending again could create a second entry, so only look for the first one.
      for (const ms of LOOK_AGAIN_MS) {
        await this.wait(ms);
        if (await isThere().catch(() => false)) return null;
      }
      throw new LetterboxdApiError(`Letterboxd didn't confirm “${data.title}”, so it may or may not be in your account.`, "unclear");
    }
  }

  private row(userId: number) {
    return this.db.select().from(connections).where(eq(connections.userId, userId)).get();
  }

  private update(userId: number, values: Partial<typeof connections.$inferInsert>) {
    this.db.update(connections).set(values).where(eq(connections.userId, userId)).run();
  }

  private seal(tokens: Tokens) {
    return {
      accessToken: this.vault.seal(tokens.accessToken),
      refreshToken: tokens.refreshToken === null ? null : this.vault.seal(tokens.refreshToken),
      expiresAt: tokens.expiresIn === null ? null : seconds() + tokens.expiresIn,
    };
  }

  /** Runs a call with a current token, refreshing once if Letterboxd turns it down. */
  private async withToken<T>(userId: number, call: (token: string) => Promise<T>): Promise<T> {
    const row = this.row(userId);
    if (!row) throw new LetterboxdApiError(RECONNECT, "auth");
    let token = this.vault.open(row.accessToken);
    if (row.expiresAt !== null && row.expiresAt < seconds() + 60) token = await this.refresh(userId, token);
    try {
      return await call(token);
    } catch (error) {
      if (!(error instanceof LetterboxdApiError) || error.kind !== "auth") throw error;
      return call(await this.refresh(userId, token));
    }
  }

  /** Shared between callers, because a refresh token may only work once. */
  private refresh(userId: number, stale: string): Promise<string> {
    let job = this.refreshing.get(userId);
    if (!job) {
      job = this.runRefresh(userId, stale).finally(() => this.refreshing.delete(userId));
      this.refreshing.set(userId, job);
    }
    return job;
  }

  private async runRefresh(userId: number, stale: string): Promise<string> {
    const row = this.row(userId);
    const current = row && this.vault.open(row.accessToken);
    if (current !== undefined && current !== stale) return current;
    try {
      if (!row?.refreshToken) throw new LetterboxdApiError(RECONNECT, "auth");
      const tokens = await this.client.refresh(this.vault.open(row.refreshToken));
      const sealed = this.seal(tokens);
      // Leave the row alone if the user connected again while this was running.
      if (this.row(userId)?.accessToken === row.accessToken) {
        this.update(userId, { ...sealed, refreshToken: sealed.refreshToken ?? row.refreshToken });
      }
      return tokens.accessToken;
    } catch (error) {
      if (!(error instanceof LetterboxdApiError) || error.kind !== "auth") throw error;
      this.update(userId, { error: RECONNECT });
      throw new LetterboxdApiError(RECONNECT, "auth");
    }
  }
}

function ratingBy(film: ApiFilm, memberId: string): number | null {
  return film.relationships?.find((r) => r.member.id === memberId)?.relationship.rating ?? null;
}

function toEntry(film: ApiFilm, watchedDate: string | null, rating: number | null): LetterboxdEntry {
  // TMDB numbers films and TV series separately, so a series ID could belong to another film.
  const tmdb = film.links.find((l) => l.type === "tmdb" && !l.url.includes("/tv/"));
  return {
    title: film.name,
    year: film.releaseYear ?? null,
    tmdbId: Number(tmdb?.id) || null,
    uri: film.link.startsWith("https://letterboxd.com/") ? film.link : null,
    watchedDate,
    rating,
  };
}
