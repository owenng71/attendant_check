import { NextRequest } from "next/server";
import { assertAppToken } from "@/lib/auth";
import { getMoodleSessionPoolStatus } from "@/lib/moodleClient";
import { listCredentialVaultCredentials } from "@/lib/vault";

export const runtime = "nodejs";

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store"
};

export async function GET(request: NextRequest) {
  try {
    assertAppToken(request);
    const sandboxes = await listCredentialVaultCredentials();
    const pool = await getMoodleSessionPoolStatus(sandboxes);

    if (pool.totalCount === 0) {
      return Response.json({
        ok: false,
        status: "pool_empty",
        message: "No database accounts found.",
        updatedAt: new Date().toISOString(),
        ...pool
      }, { headers: NO_STORE_HEADERS });
    }

    const ready = pool.hotCount === pool.totalCount;
    return Response.json({
      ok: ready,
      status: ready ? "pool_hot" : "pool_partial",
      message: `${pool.hotCount}/${pool.totalCount} account session(s) ready.`,
      updatedAt: new Date().toISOString(),
      ...pool
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        status: "pool_status_failed",
        message: error instanceof Error ? error.message : "Could not read session pool status.",
        updatedAt: new Date().toISOString(),
        totalCount: 0,
        hotCount: 0,
        memoryCount: 0,
        storedCount: 0,
        coldCount: 0,
        invalidCount: 0,
        ttlMs: 0,
        accounts: []
      },
      { status: 400, headers: NO_STORE_HEADERS }
    );
  }
}
