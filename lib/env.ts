function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value || !value.trim()) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value.trim();
}

function optionalEnv(...names: string[]): string | undefined {
  for (const name of names) {
    const value = process.env[name];
    if (value?.trim()) return value.trim();
  }
  return undefined;
}

export type AppVariant = "hosted" | "local";
export type AttendanceMode = "dry_run" | "live";

function getAppVariant(): AppVariant {
  const defaultVariant = process.env.NODE_ENV === "production" ? "hosted" : "local";
  const value = (process.env.APP_VARIANT || process.env.NEXT_PUBLIC_APP_VARIANT || defaultVariant).trim().toLowerCase();
  if (value === "hosted" || value === "local") return value;
  throw new Error("APP_VARIANT must be either 'hosted' or 'local'.");
}

function getAttendanceMode(): AttendanceMode {
  const value = (process.env.ATTENDANCE_MODE || process.env.NEXT_PUBLIC_ATTENDANCE_MODE || "dry_run").trim().toLowerCase();
  if (value === "dry_run" || value === "live") return value;
  throw new Error("ATTENDANCE_MODE must be either 'dry_run' or 'live'.");
}

export function getServerEnv() {
  const mongodbUri = optionalEnv("MONGODB_URI", "MONGODB_SRV");
  if (!mongodbUri) {
    throw new Error("Missing required environment variable: MONGODB_URI or MONGODB_SRV");
  }

  const appVariant = getAppVariant();
  const attendanceMode = getAttendanceMode();

  return {
    appVariant,
    attendanceMode,
    mongodbUri,
    mongodbDb: process.env.MONGODB_DB || "vgu_attendance_web",
    ownerId: process.env.OWNER_ID || "me",
    aesKeyBase64: requiredEnv("AES_KEY_BASE64"),
    appToken: requiredEnv("APP_TOKEN"),
    moodleAllowedHost: process.env.MOODLE_ALLOWED_HOST || "moodle.vgu.edu.vn",
    allowAnyQrHost: process.env.ALLOW_ANY_QR_HOST === "true",
    vaultManagementEnabled: appVariant === "local",
    allowRemoteVaultManagement: process.env.ALLOW_REMOTE_VAULT_MANAGEMENT === "true"
  };
}
