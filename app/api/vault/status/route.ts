import { NextRequest } from "next/server";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { getVaultStatus, listCredentialVaults } from "@/lib/vault";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    const sandboxId = request.nextUrl.searchParams.get("sandboxId") || undefined;
    const status = await getVaultStatus(sandboxId);
    const sandboxes = await listCredentialVaults();
    return Response.json({ ok: true, ...status, sandboxes });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not read vault status.", errorStatus(error));
  }
}
