import { and, asc, eq, lt } from "drizzle-orm";
import { APP } from "../../config/app";
import type { SyncStatus } from "../../shared/types";
import type { Db } from "../db";
import { libraries, loginAttempts, plexConnections, plexServers, settings, users } from "../schema";
import { hashToken, newToken, type Vault } from "../secrets";
import {
  createIdentity, findConnection, PlexError, PlexServerClient, tokenExpiry,
  type DeviceIdentity, type PlexAccountClient, type PlexResource,
} from "./client";
import { saveSnapshot } from "./import";

const ATTEMPT_SECONDS = 15 * 60;
const DAY = 24 * 60 * 60;
const MAX_OPEN_ATTEMPTS = 500;

const seconds = () => Math.floor(Date.now() / 1000);
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
/** Plex uses 401 for a refused token and 498 for an expired one. */
const isAuthError = (error: unknown) => error instanceof PlexError && [401, 498].includes(error.status);
const message = (error: unknown) => (error instanceof PlexError ? error.message : "Something went wrong while syncing.");

export class PlexService {
  private readonly running = new Map<number, Promise<void>>();

  constructor(
    private readonly db: Db,
    private readonly vault: Vault,
    private readonly account: PlexAccountClient,
    /** Called when what Plex shows for a user has changed. */
    private readonly onChange: (userId: number) => void,
    private readonly options: { allowHttp?: boolean; claimRetryMs?: number } = {},
  ) {}

  /** Starts sign-in. The returned secret goes in a cookie so only this browser can finish it. */
  async startSignIn(returnUrl: string): Promise<{ url: string; secret: string } | null> {
    this.db.delete(loginAttempts).where(lt(loginAttempts.expiresAt, seconds())).run();
    if (this.db.select({ pinId: loginAttempts.pinId }).from(loginAttempts).all().length >= MAX_OPEN_ATTEMPTS) {
      return null;
    }
    const identity = createIdentity();
    const pin = await this.account.createPin(identity);
    const secret = newToken();
    this.db
      .insert(loginAttempts)
      .values({
        tokenHash: hashToken(secret),
        pinId: pin.id,
        identity: this.vault.seal(JSON.stringify(identity)),
        expiresAt: seconds() + ATTEMPT_SECONDS,
      })
      .run();
    return { url: this.account.signInUrl(identity, pin.code, returnUrl), secret };
  }

  /** Finishes sign-in and returns the user's ID, or null if Plex hasn't approved it. */
  async finishSignIn(secret: string): Promise<number | null> {
    const attempt = this.db.select().from(loginAttempts).where(eq(loginAttempts.tokenHash, hashToken(secret))).get();
    if (!attempt || attempt.expiresAt < seconds()) return null;
    const identity = JSON.parse(this.vault.open(attempt.identity)) as DeviceIdentity;

    let token: string | null = null;
    for (let i = 0; i < 4 && !token; i++) {
      if (i > 0) await wait(this.options.claimRetryMs ?? 1000);
      token = await this.account.claimPin(identity, attempt.pinId);
    }
    if (!token) return null;

    const plexUser = await this.account.user(identity, token);
    const userId = this.db.transaction((tx) => {
      const { id } = tx
        .insert(users)
        .values({ plexId: plexUser.id, name: plexUser.name })
        .onConflictDoUpdate({ target: users.plexId, set: { name: plexUser.name } })
        .returning({ id: users.id })
        .get();
      tx.insert(settings).values({ userId: id, tagEnabled: true, tagName: APP.defaultTag }).onConflictDoNothing().run();
      const saved = { identity: attempt.identity, token: this.vault.seal(token), error: null };
      tx.insert(plexConnections)
        .values({ userId: id, ...saved })
        .onConflictDoUpdate({ target: plexConnections.userId, set: saved })
        .run();
      tx.delete(loginAttempts).where(eq(loginAttempts.tokenHash, attempt.tokenHash)).run();
      return id;
    });
    void this.sync(userId);
    return userId;
  }

  /** Syncs one user. A second call while one is running joins it. */
  sync(userId: number): Promise<void> {
    let job = this.running.get(userId);
    if (!job) {
      job = this.runSync(userId)
        .catch((error: unknown) => {
          if (!(error instanceof PlexError)) console.error("Sync failed:", error);
          this.db.update(plexConnections).set({ error: message(error) }).where(eq(plexConnections.userId, userId)).run();
        })
        .finally(() => this.running.delete(userId));
      this.running.set(userId, job);
    }
    return job;
  }

  async syncAll() {
    for (const { userId } of this.db.select({ userId: plexConnections.userId }).from(plexConnections).all()) {
      await this.sync(userId);
    }
  }

  status(userId: number): SyncStatus {
    const connection = this.db.select().from(plexConnections).where(eq(plexConnections.userId, userId)).get();
    return {
      running: this.running.has(userId),
      lastSyncedAt: connection?.lastSyncedAt ?? null,
      error: connection?.error ?? null,
      servers: this.db
        .select({ name: plexServers.name, error: plexServers.error })
        .from(plexServers)
        .where(eq(plexServers.userId, userId))
        .orderBy(asc(plexServers.name))
        .all(),
      libraries: this.db
        .select({ id: libraries.id, title: libraries.title, server: plexServers.name, included: libraries.included })
        .from(libraries)
        .innerJoin(plexServers, eq(plexServers.id, libraries.serverId))
        .where(eq(plexServers.userId, userId))
        .orderBy(asc(plexServers.name), asc(libraries.title))
        .all(),
    };
  }

  /** Returns false if the library isn't this user's. */
  setLibrary(userId: number, libraryId: number, included: boolean): boolean {
    const mine = this.status(userId).libraries.some((l) => l.id === libraryId);
    if (!mine) return false;
    this.db.update(libraries).set({ included }).where(eq(libraries.id, libraryId)).run();
    this.onChange(userId);
    return true;
  }

  async poster(userId: number, source: { thumb: string | null; serverId: number }): Promise<Response | null> {
    const server = this.db
      .select()
      .from(plexServers)
      .where(and(eq(plexServers.id, source.serverId), eq(plexServers.userId, userId)))
      .get();
    // The path comes from the Plex server, so only pass on ones that point at library artwork.
    if (!server?.uri || !source.thumb || !/^\/library\/metadata\/\d+\/thumb\/\d+$/.test(source.thumb)) return null;
    return new PlexServerClient(server.uri, this.vault.open(server.token), this.identity(userId).clientId).poster(source.thumb);
  }

  private connection(userId: number) {
    const row = this.db.select().from(plexConnections).where(eq(plexConnections.userId, userId)).get();
    if (!row) throw new PlexError("Plex isn't connected.", 401);
    return row;
  }

  private identity(userId: number): DeviceIdentity {
    return JSON.parse(this.vault.open(this.connection(userId).identity)) as DeviceIdentity;
  }

  private async renew(userId: number, identity: DeviceIdentity): Promise<string> {
    let token: string;
    try {
      token = await this.account.refresh(identity);
    } catch (error) {
      if (error instanceof PlexError && error.status >= 400 && error.status < 500 && error.status !== 429) {
        throw new PlexError("Plex no longer accepts this sign-in. Sign out and in again.", 401);
      }
      throw error;
    }
    this.db.update(plexConnections).set({ token: this.vault.seal(token) }).where(eq(plexConnections.userId, userId)).run();
    return token;
  }

  private async resources(userId: number, identity: DeviceIdentity): Promise<PlexResource[]> {
    let token = this.vault.open(this.connection(userId).token);
    const expiry = tokenExpiry(token);
    if (expiry !== null && expiry < seconds() + DAY) token = await this.renew(userId, identity);
    try {
      return await this.account.servers(identity, token);
    } catch (error) {
      if (!isAuthError(error)) throw error;
      return this.account.servers(identity, await this.renew(userId, identity));
    }
  }

  private async runSync(userId: number) {
    const identity = this.identity(userId);
    const resources = await this.resources(userId, identity);
    const plexId = this.db.select().from(users).where(eq(users.id, userId)).get()!.plexId!;

    const known = this.db.select().from(plexServers).where(eq(plexServers.userId, userId)).all();
    for (const server of known) {
      if (resources.some((r) => r.machineId === server.machineId)) continue;
      this.db.update(plexServers).set({ error: "You no longer have access to this server." }).where(eq(plexServers.id, server.id)).run();
    }

    await Promise.all(resources.map((resource) => this.syncServer(userId, plexId, identity, resource)));
    this.onChange(userId);
    this.db.update(plexConnections).set({ lastSyncedAt: seconds(), error: null }).where(eq(plexConnections.userId, userId)).run();
  }

  /** One server failing is recorded against that server and doesn't stop the others. */
  private async syncServer(userId: number, plexId: number, identity: DeviceIdentity, resource: PlexResource) {
    const details = { name: resource.name, owned: resource.owned, token: this.vault.seal(resource.token) };
    const server = this.db
      .insert(plexServers)
      .values({ userId, machineId: resource.machineId, ...details })
      .onConflictDoUpdate({ target: [plexServers.userId, plexServers.machineId], set: details })
      .returning()
      .get();
    const update = (values: Partial<typeof plexServers.$inferInsert>) =>
      this.db.update(plexServers).set(values).where(eq(plexServers.id, server.id)).run();

    try {
      const uri = await findConnection(resource, this.options.allowHttp ?? false);
      if (!uri) throw new PlexError("Couldn't reach this server. It may be offline.", 0);
      update({ uri });
      const client = new PlexServerClient(uri, resource.token, identity.clientId);

      const found = [];
      for (const library of await client.movieLibraries()) {
        found.push({ ...library, movies: await client.movies(library.key) });
      }

      // The owner is always account 1 on their own server; everyone else goes by plex.tv ID.
      const accountId = resource.owned ? 1 : plexId;
      let historyError: string | null = null;
      const plays = await client
        // Ask again for the last day in case plays arrived late. Repeats are ignored.
        .history({ accountId, since: server.historyCursor === null ? null : server.historyCursor - DAY })
        .catch((error: unknown) => {
          if (!(error instanceof PlexError) || ![401, 403].includes(error.status)) throw error;
          historyError = "This server doesn't share your watch history, so only last-viewed dates are available.";
          return [];
        });

      saveSnapshot(this.db, userId, server.id, {
        libraries: found,
        // Checked here too, so another person's plays can never end up in this user's queue.
        plays: plays.filter((p) => p.accountID === accountId),
      });
      update({ lastSyncedAt: seconds(), error: historyError });
    } catch (error) {
      if (!(error instanceof PlexError)) console.error("Server sync failed:", error);
      update({ error: message(error) });
    }
  }
}
