import { eq, lt } from "drizzle-orm";
import type { Db } from "./db";
import { sessions } from "./schema";
import { hashToken, newToken } from "./secrets";

export const SESSION_SECONDS = 90 * 24 * 60 * 60;

const seconds = () => Math.floor(Date.now() / 1000);

export function createSessions(db: Db) {
  return {
    create(userId: number): string {
      db.delete(sessions).where(lt(sessions.expiresAt, seconds())).run();
      const token = newToken();
      db.insert(sessions).values({ tokenHash: hashToken(token), userId, expiresAt: seconds() + SESSION_SECONDS }).run();
      return token;
    },
    userId(token: string | undefined): number | null {
      if (!token) return null;
      const row = db.select().from(sessions).where(eq(sessions.tokenHash, hashToken(token))).get();
      return row && row.expiresAt > seconds() ? row.userId : null;
    },
    end(token: string | undefined) {
      if (token) db.delete(sessions).where(eq(sessions.tokenHash, hashToken(token))).run();
    },
  };
}

export type Sessions = ReturnType<typeof createSessions>;

export function readCookie(header: string | undefined, name: string): string | undefined {
  for (const part of header?.split(";") ?? []) {
    const [key, value] = part.trim().split("=", 2);
    if (key === name) return value;
  }
  return undefined;
}

export function cookie(name: string, value: string, maxAge: number, secure: boolean): string {
  return `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}
