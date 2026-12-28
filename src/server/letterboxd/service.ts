import { and, eq, isNotNull } from "drizzle-orm";
import { addTags } from "../../shared/tags";
import { titleKey } from "../../shared/titles";
import type { LetterboxdStatus, UncertainMatch } from "../../shared/types";
import type { Db } from "../db";
import { rebuildQueue } from "../queue";
import { letterboxdEntries, settings, tags } from "../schema";
import { readExport, type LetterboxdEntry } from "./export";
import { fetchFeed, FeedError } from "./feed";

/** What the user already has on Letterboxd, from their export and public feed. */
export class LetterboxdService {
  private readonly uncertain = new Map<number, UncertainMatch[]>();
  private readonly feedErrors = new Map<number, string>();

  constructor(
    private readonly db: Db,
    private readonly feedBase?: string,
  ) {}

  rebuild(userId: number) {
    this.uncertain.set(userId, rebuildQueue(this.db, userId).uncertain);
  }

  /** Replaces what the API gave last time. */
  saveApiEntries(userId: number, entries: LetterboxdEntry[]) {
    this.replace(userId, "api", entries);
    this.rebuild(userId);
  }

  /** Replaces anything from an earlier export. */
  importExport(userId: number, zip: Buffer) {
    const data = readExport(zip);
    this.replace(userId, "export", data.entries, () => {
      this.db.delete(tags).where(eq(tags.userId, userId)).run();
      const merged = [...data.tags.keys()].reduce<string[]>((all, tag) => addTags(all, tag), []);
      for (const name of merged) {
        this.db.insert(tags).values({ userId, name, uses: data.tags.get(name) ?? 1 }).run();
      }
      this.db.update(settings).set({ exportImportedAt: Math.floor(Date.now() / 1000) }).where(eq(settings.userId, userId)).run();
    });
    this.rebuild(userId);
  }

  async refreshFeed(userId: number) {
    const member = this.db.select().from(settings).where(eq(settings.userId, userId)).get()?.letterboxdUser;
    this.feedErrors.delete(userId);
    if (!member) {
      this.replace(userId, "feed", []);
    } else {
      try {
        this.replace(userId, "feed", await fetchFeed(member, this.feedBase));
      } catch (error) {
        if (!(error instanceof FeedError)) throw error;
        this.feedErrors.set(userId, error.message);
      }
    }
    this.rebuild(userId);
  }

  async refreshAll() {
    const members = this.db.select({ id: settings.userId }).from(settings).where(isNotNull(settings.letterboxdUser)).all();
    for (const { id } of members) await this.refreshFeed(id);
  }

  status(userId: number): Omit<LetterboxdStatus, "api"> {
    const config = this.db.select().from(settings).where(eq(settings.userId, userId)).get();
    const rows = this.db.select().from(letterboxdEntries).where(eq(letterboxdEntries.userId, userId)).all();
    const films = (list: typeof rows) => new Set(list.map((r) => `${r.titleKey}|${r.year}`)).size;
    return {
      exportImportedAt: config?.exportImportedAt ?? null,
      films: films(rows),
      diaryEntries: new Set(rows.filter((r) => r.watchedDate).map((r) => `${r.titleKey}|${r.year}|${r.watchedDate}`)).size,
      matched: this.db
        .selectDistinct({ id: letterboxdEntries.movieId })
        .from(letterboxdEntries)
        .where(and(eq(letterboxdEntries.userId, userId), isNotNull(letterboxdEntries.movieId)))
        .all().length,
      feedError: this.feedErrors.get(userId) ?? null,
      uncertain: this.uncertainFor(userId),
    };
  }

  private uncertainFor(userId: number): UncertainMatch[] {
    if (!this.uncertain.has(userId)) this.rebuild(userId);
    return this.uncertain.get(userId)!;
  }

  private replace(userId: number, source: "export" | "feed" | "api", entries: LetterboxdEntry[], also?: () => void) {
    this.db.transaction((tx) => {
      tx.delete(letterboxdEntries).where(and(eq(letterboxdEntries.userId, userId), eq(letterboxdEntries.source, source))).run();
      for (const entry of entries) {
        tx.insert(letterboxdEntries).values({ userId, source, ...entry, titleKey: titleKey(entry.title) }).run();
      }
      also?.();
    });
  }
}
