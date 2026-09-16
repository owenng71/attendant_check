import { z } from "zod";
import { getDb } from "@/lib/mongo";
import { decryptJson, EncryptedPayload, encryptJson } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";

export const CredentialSchema = z.object({
  moodleBaseUrl: z.string().url(),
  username: z.string().min(1),
  password: z.string().min(1)
});

export const SaveCredentialSchema = CredentialSchema.extend({
  sandboxId: z.string().min(1).max(64).optional(),
  displayName: z.string().min(1).max(120).optional()
});

export type MoodleCredential = z.infer<typeof CredentialSchema>;
export type SaveCredentialInput = z.infer<typeof SaveCredentialSchema>;

export type VaultStatus = {
  sandboxId: string;
  displayName: string;
  updatedAt: Date;
  moodleBaseUrlHint: string;
  usernameHint: string;
};

export type CredentialVaultRecord = VaultStatus & {
  credential?: MoodleCredential;
  error?: string;
};

type VaultDocument = {
  ownerId: string;
  sandboxId: string;
  displayName: string;
  vaultVersion: number;
  encrypted: EncryptedPayload;
  moodleBaseUrlHint: string;
  usernameHint: string;
  createdAt: Date;
  updatedAt: Date;
};

const COLLECTION = "vaults";

export async function saveCredentialVault(input: SaveCredentialInput) {
  const env = getServerEnv();
  const parsed = SaveCredentialSchema.parse(input);
  const sandboxId = normalizeSandboxId(parsed.sandboxId || parsed.username);
  const displayName = parsed.displayName?.trim() || sandboxId;
  const credential = CredentialSchema.parse({
    moodleBaseUrl: parsed.moodleBaseUrl,
    username: parsed.username,
    password: parsed.password
  });
  const encrypted = encryptJson(credential);
  const now = new Date();
  const db = await getDb();

  await db.collection<VaultDocument>(COLLECTION).updateOne(
    { ownerId: env.ownerId, sandboxId },
    {
      $set: {
        ownerId: env.ownerId,
        sandboxId,
        displayName,
        vaultVersion: 1,
        encrypted,
        moodleBaseUrlHint: credential.moodleBaseUrl,
        usernameHint: maskUsername(credential.username),
        updatedAt: now
      },
      $setOnInsert: { createdAt: now }
    },
    { upsert: true }
  );

  return { ok: true, sandboxId, displayName, updatedAt: now };
}

export async function getVaultStatus(sandboxId?: string) {
  const env = getServerEnv();
  const db = await getDb();
  const query = sandboxId ? { ownerId: env.ownerId, sandboxId: normalizeSandboxId(sandboxId) } : { ownerId: env.ownerId };
  const doc = await db.collection<VaultDocument>(COLLECTION).findOne(query, { sort: { updatedAt: -1 } });

  if (!doc) return { exists: false as const };
  return {
    exists: true as const,
    sandboxId: doc.sandboxId || "default",
    displayName: doc.displayName || doc.sandboxId || "default",
    updatedAt: doc.updatedAt,
    moodleBaseUrlHint: doc.moodleBaseUrlHint,
    usernameHint: doc.usernameHint
  };
}

export async function listCredentialVaults(): Promise<VaultStatus[]> {
  const env = getServerEnv();
  const db = await getDb();
  const docs = await db
    .collection<VaultDocument>(COLLECTION)
    .find({ ownerId: env.ownerId })
    .sort({ displayName: 1, updatedAt: -1 })
    .toArray();

  return docs.map((doc) => ({
    sandboxId: doc.sandboxId || "default",
    displayName: doc.displayName || doc.sandboxId || "default",
    updatedAt: doc.updatedAt,
    moodleBaseUrlHint: doc.moodleBaseUrlHint,
    usernameHint: doc.usernameHint
  }));
}

export async function listCredentialVaultCredentials(): Promise<CredentialVaultRecord[]> {
  const env = getServerEnv();
  const db = await getDb();
  const docs = await db
    .collection<VaultDocument>(COLLECTION)
    .find({ ownerId: env.ownerId })
    .sort({ displayName: 1, updatedAt: -1 })
    .toArray();

  return docs.map((doc) => {
    const base = {
      sandboxId: doc.sandboxId || "default",
      displayName: doc.displayName || doc.sandboxId || "default",
      updatedAt: doc.updatedAt,
      moodleBaseUrlHint: doc.moodleBaseUrlHint,
      usernameHint: doc.usernameHint
    };

    try {
      return {
        ...base,
        credential: CredentialSchema.parse(decryptJson<MoodleCredential>(doc.encrypted))
      };
    } catch (error) {
      return {
        ...base,
        error: error instanceof Error ? error.message : "Could not decrypt this account."
      };
    }
  });
}

export async function deleteCredentialVault(sandboxId?: string) {
  const env = getServerEnv();
  const db = await getDb();
  if (sandboxId) {
    await db.collection(COLLECTION).deleteOne({ ownerId: env.ownerId, sandboxId: normalizeSandboxId(sandboxId) });
  } else {
    await db.collection(COLLECTION).deleteOne({ ownerId: env.ownerId });
  }
  return { ok: true };
}

export async function getCredential(sandboxId?: string): Promise<MoodleCredential> {
  const env = getServerEnv();
  const db = await getDb();
  const query = sandboxId ? { ownerId: env.ownerId, sandboxId: normalizeSandboxId(sandboxId) } : { ownerId: env.ownerId };
  const doc = await db.collection<VaultDocument>(COLLECTION).findOne(query, { sort: { updatedAt: -1 } });
  if (!doc) throw new Error("No App vault found. Go to /add first.");
  return CredentialSchema.parse(decryptJson<MoodleCredential>(doc.encrypted));
}

export function normalizeSandboxId(value: string): string {
  const normalized = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64);

  if (!normalized) throw new Error("Sandbox ID must contain at least one letter or number.");
  return normalized;
}

function maskUsername(username: string): string {
  if (username.length <= 2) return "**";
  return `${username.slice(0, 2)}${"*".repeat(Math.max(2, username.length - 2))}`;
}
