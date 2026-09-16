import crypto from "crypto";
import { getServerEnv } from "@/lib/env";

export type EncryptedPayload = {
  algorithm: "AES-256-GCM";
  iv: string;
  ciphertext: string;
  authTag: string;
};

function getAesKey(): Buffer {
  const key = Buffer.from(getServerEnv().aesKeyBase64, "base64");
  if (key.length !== 32) {
    throw new Error("AES_KEY_BASE64 must decode to exactly 32 bytes.");
  }
  return key;
}

export function encryptJson(value: unknown): EncryptedPayload {
  const key = getAesKey();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const plaintext = Buffer.from(JSON.stringify(value), "utf8");
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    algorithm: "AES-256-GCM",
    iv: iv.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    authTag: authTag.toString("base64")
  };
}

export function decryptJson<T>(payload: EncryptedPayload): T {
  if (payload.algorithm !== "AES-256-GCM") {
    throw new Error(`Unsupported encryption algorithm: ${payload.algorithm}`);
  }

  const key = getAesKey();
  const iv = Buffer.from(payload.iv, "base64");
  const ciphertext = Buffer.from(payload.ciphertext, "base64");
  const authTag = Buffer.from(payload.authTag, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return JSON.parse(plaintext.toString("utf8")) as T;
}

export function sha256(value: string): string {
  return crypto.createHash("sha256").update(value).digest("hex");
}
