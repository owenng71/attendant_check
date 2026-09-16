import { NextRequest } from "next/server";
import { assertAppToken } from "@/lib/auth";
import { listCredentialVaults } from "@/lib/vault";

export const runtime = "nodejs";

export async function GET(request: NextRequest) {
  try {
    assertAppToken(request);
    const sandboxes = await listCredentialVaults();

    return Response.json({
      ok: true,
      status: "ready",
      message: `Found ${sandboxes.length} database account(s).`,
      totalCount: sandboxes.length,
      sandboxCount: sandboxes.length
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        status: "unknown",
        message: error instanceof Error ? error.message : "Could not count database accounts.",
        totalCount: 0,
        sandboxCount: 0
      },
      { status: 400 }
    );
  }
}
