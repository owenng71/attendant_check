import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAppToken, jsonError } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { addAttendanceLog } from "@/lib/logs";
import { listCredentialVaults } from "@/lib/vault";

export const runtime = "nodejs";

const BodySchema = z.object({
  qrUrl: z.string().url(),
  source: z.string().optional().default("scan-dry-run")
});

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    const env = getServerEnv();
    const body = BodySchema.parse(await request.json());
    const url = new URL(body.qrUrl);

    if (!env.allowAnyQrHost && url.hostname !== env.moodleAllowedHost) {
      return jsonError(`Blocked QR host: expected ${env.moodleAllowedHost}, got ${url.hostname}.`, 400);
    }

    const sandboxes = await listCredentialVaults();
    if (sandboxes.length === 0) {
      return Response.json(
        {
          ok: false,
          mode: "dry_run",
          status: "no_accounts",
          message: "No database accounts found. Run the local version and add accounts first.",
          checkedCount: 0,
          processedCount: 0,
          totalCount: 0,
          sandboxCount: 0,
          results: []
        },
        { status: 404 }
      );
    }

    const qrUrlHash = sha256(body.qrUrl);
    const results = sandboxes.map((sandbox) => ({
      sandboxId: sandbox.sandboxId,
      displayName: sandbox.displayName,
      usernameHint: sandbox.usernameHint,
      moodleBaseUrlHint: sandbox.moodleBaseUrlHint,
      ok: true,
      status: "dry_run_ready",
      message: "Dry-run only: QR was copied into this sandbox queue. No App login or attendance submit was performed."
    }));

    await addAttendanceLog({
      source: body.source,
      qrUrlHash,
      qrHost: url.hostname,
      status: "dry_run_batch",
      message: `Dry-run queued for ${results.length} sandbox account(s).`,
      details: {
        ok: true,
        mode: "dry_run",
        sandboxCount: results.length,
        sandboxes: results.map((result) => ({
          sandboxId: result.sandboxId,
          displayName: result.displayName,
          usernameHint: result.usernameHint
        }))
      }
    });

    return Response.json({
      ok: true,
      mode: "dry_run",
      status: "dry_run_batch",
      message: `Dry-run queued for ${results.length} sandbox account(s).`,
      qrHost: url.hostname,
      qrUrlHash,
      checkedCount: results.length,
      processedCount: results.length,
      totalCount: results.length,
      sandboxCount: results.length,
      results
    });
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Dry-run attendance batch failed.", 400);
  }
}
