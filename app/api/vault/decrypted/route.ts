import { NextRequest } from "next/server";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { getCredential } from "@/lib/vault";

export const runtime = "nodejs";

// Development/debug only. Do not expose this on a public deployment.
export async function GET(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    if (process.env.NODE_ENV === "production" && process.env.ALLOW_DECRYPTED_DEBUG !== "true") {
      return jsonError("Decrypted vault endpoint is disabled in production.", 403);
    }
    const credential = await getCredential();
    return Response.json({ ok: true, credential: { ...credential, password: "***" } });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not decrypt vault.", errorStatus(error));
  }
}
