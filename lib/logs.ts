import { getDb } from "@/lib/mongo";
import { getServerEnv } from "@/lib/env";

export type AttendanceLog = {
  ownerId: string;
  sandboxId?: string;
  source: string;
  qrUrlHash: string;
  qrHost: string;
  status: string;
  message: string;
  createdAt: Date;
  details?: Record<string, unknown>;
};

export async function addAttendanceLog(log: Omit<AttendanceLog, "ownerId" | "createdAt">) {
  const db = await getDb();
  const doc: AttendanceLog = {
    ...log,
    ownerId: getServerEnv().ownerId,
    createdAt: new Date()
  };
  await db.collection<AttendanceLog>("attendance_logs").insertOne(doc);
  return doc;
}

export async function getRecentLogs(limit = 20) {
  const db = await getDb();
  return db
    .collection<AttendanceLog>("attendance_logs")
    .find({ ownerId: getServerEnv().ownerId })
    .sort({ createdAt: -1 })
    .limit(limit)
    .toArray();
}
