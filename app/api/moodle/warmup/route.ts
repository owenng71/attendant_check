import { NextRequest } from "next/server";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { getCredential } from "@/lib/vault";
import { warmupMoodleSession } from "@/lib/moodleClient";

export const runtime = "nodejs";

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    const credential = await getCredential();
    const result = await warmupMoodleSession(credential);
    return Response.json(result);
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not warm up App session.", errorStatus(error));
  }
}
