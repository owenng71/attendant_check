import { NextRequest } from "next/server";
import { getServerEnv } from "@/lib/env";

export function assertAppToken(request: NextRequest) {
  const expected = getServerEnv().appToken;
  const actual = request.headers.get("x-app-token") || "";
  if (actual !== expected) {
      throw new Error("Unauthorized: invalid x-app-token");
  }
}

export function assertVaultManagementAllowed(request: NextRequest) {
  const env = getServerEnv();

  if (!env.vaultManagementEnabled) {
    const error = new Error("Vault management is disabled in hosted mode. Run the local version to add or update credentials.");
    error.name = "ForbiddenError";
    throw error;
  }

  if (env.allowRemoteVaultManagement || isLoopbackRequest(request)) return;

  const error = new Error("Vault management is only available from localhost by default.");
  error.name = "ForbiddenError";
  throw error;
}

export function jsonError(message: string, status = 400) {
  return Response.json({ ok: false, error: message, message }, { status });
}

export function errorStatus(error: unknown, fallback = 400) {
  return error instanceof Error && error.name === "ForbiddenError" ? 403 : fallback;
}

function isLoopbackRequest(request: NextRequest) {
  const forwardedHost = request.headers.get("x-forwarded-host");
  const host = forwardedHost || request.headers.get("host") || request.nextUrl.host;
  const hostname = host.split(":")[0]?.replace(/^\[|\]$/g, "").toLowerCase();
  return hostname === "localhost" || hostname === "::1" || hostname === "0.0.0.0" || hostname?.startsWith("127.");
}
