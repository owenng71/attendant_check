import { NextRequest } from "next/server";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { getRecentLogs } from "@/lib/logs";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    const logs = await getRecentLogs(20);
    return Response.json({ ok: true, logs });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not read logs.", errorStatus(error));
  }
}
