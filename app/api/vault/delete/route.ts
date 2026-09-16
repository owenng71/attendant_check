import { NextRequest } from "next/server";
import { assertAppToken, assertVaultManagementAllowed, errorStatus, jsonError } from "@/lib/auth";
import { deleteCredentialVault } from "@/lib/vault";

export const runtime = "nodejs";

export async function DELETE(request: NextRequest) {
  try {
    assertAppToken(request);
    assertVaultManagementAllowed(request);
    const sandboxId = request.nextUrl.searchParams.get("sandboxId") || undefined;
    await deleteCredentialVault(sandboxId);
    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Could not delete vault.", errorStatus(error));
  }
}
