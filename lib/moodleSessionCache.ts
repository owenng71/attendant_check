import type { SerializedCookieJar } from "tough-cookie";
import { decryptJson, EncryptedPayload, encryptJson, sha256 } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { getDb } from "@/lib/mongo";

type MoodleSessionDocument = {
  ownerId: string;
  keyHash: string;
  encryptedJar: EncryptedPayload;
  lastLoginAt: number;
  expiresAt: Date;
  updatedAt: Date;
};

const COLLECTION = "moodle_sessions";
const DEFAULT_SESSION_TTL_MS = 6 * 60 * 60 * 1000;
const MIN_SESSION_TTL_MS = 5 * 60 * 1000;
const MAX_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

export function moodleSessionTtlMs() {
  const raw = Number(process.env.MOODLE_SESSION_TTL_MS || DEFAULT_SESSION_TTL_MS);
  if (!Number.isFinite(raw)) return DEFAULT_SESSION_TTL_MS;
  return Math.max(MIN_SESSION_TTL_MS, Math.min(MAX_SESSION_TTL_MS, Math.floor(raw)));
}

export async function loadMoodleSession(credentialKey: string) {
  const env = getServerEnv();
  const db = await getDb();
  const now = new Date();
  const doc = await db.collection<MoodleSessionDocument>(COLLECTION).findOne({
    ownerId: env.ownerId,
    keyHash: sha256(credentialKey),
    expiresAt: { $gt: now }
  });

  if (!doc) return null;

  return {
    jar: decryptJson<SerializedCookieJar>(doc.encryptedJar),
    lastLoginAt: doc.lastLoginAt
  };
}

export async function loadMoodleSessions(credentialKeys: string[]) {
  const uniqueKeys = [...new Set(credentialKeys)];
  if (uniqueKeys.length === 0) return new Map<string, { jar: SerializedCookieJar; lastLoginAt: number }>();

  const env = getServerEnv();
  const db = await getDb();
  const now = new Date();
  const keyByHash = new Map(uniqueKeys.map((key) => [sha256(key), key]));
  const docs = await db
    .collection<MoodleSessionDocument>(COLLECTION)
    .find({
      ownerId: env.ownerId,
      keyHash: { $in: [...keyByHash.keys()] },
      expiresAt: { $gt: now }
    })
    .toArray();

  const sessions = new Map<string, { jar: SerializedCookieJar; lastLoginAt: number }>();
  for (const doc of docs) {
    const key = keyByHash.get(doc.keyHash);
    if (!key) continue;

    try {
      sessions.set(key, {
        jar: decryptJson<SerializedCookieJar>(doc.encryptedJar),
        lastLoginAt: doc.lastLoginAt
      });
    } catch {
      // Ignore corrupt cache entries; the caller can fall back to a fresh login.
    }
  }

  return sessions;
}

export async function saveMoodleSession(credentialKey: string, jar: SerializedCookieJar, lastLoginAt: number) {
  const env = getServerEnv();
  const db = await getDb();
  const now = new Date();

  await db.collection<MoodleSessionDocument>(COLLECTION).updateOne(
    {
      ownerId: env.ownerId,
      keyHash: sha256(credentialKey)
    },
    {
      $set: {
        ownerId: env.ownerId,
        keyHash: sha256(credentialKey),
        encryptedJar: encryptJson(jar),
        lastLoginAt,
        expiresAt: new Date(lastLoginAt + moodleSessionTtlMs()),
        updatedAt: now
      }
    },
    { upsert: true }
  );
}
