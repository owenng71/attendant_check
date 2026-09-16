import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAppToken, jsonError } from "@/lib/auth";
import { getServerEnv } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { listCredentialVaultCredentials } from "@/lib/vault";
import { checkAttendanceWithQrUrl } from "@/lib/moodleClient";
import { addAttendanceLog } from "@/lib/logs";

export const runtime = "nodejs";

const BodySchema = z.object({
  qrUrl: z.string().url(),
  source: z.string().optional().default("scan")
});

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    const env = getServerEnv();
    if (env.attendanceMode !== "live") {
      return jsonError("Live App attendance is disabled. Set ATTENDANCE_MODE=live to enable the single-account live path.", 403);
    }

    const body = BodySchema.parse(await request.json());
    const url = new URL(body.qrUrl);

    if (!env.allowAnyQrHost && url.hostname !== env.moodleAllowedHost) {
      return jsonError(`Blocked QR host: expected ${env.moodleAllowedHost}, got ${url.hostname}.`, 400);
    }

    const sandboxes = await listCredentialVaultCredentials();
    if (sandboxes.length === 0) {
      return Response.json(
        {
          ok: false,
          mode: "live",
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

    const results = [];
    for (const sandbox of sandboxes) {
      try {
        if (!sandbox.credential) {
          throw new Error(sandbox.error || "Could not load this account credential.");
        }

        const result = await checkAttendanceWithQrUrl(sandbox.credential, body.qrUrl);
        results.push({
          sandboxId: sandbox.sandboxId,
          displayName: sandbox.displayName,
          usernameHint: sandbox.usernameHint,
          ok: result.ok,
          status: result.status,
          message: result.message,
          finalUrl: result.finalUrl,
          pageTitle: result.pageTitle,
          pageTextSample: result.pageTextSample
        });
      } catch (error) {
        results.push({
          sandboxId: sandbox.sandboxId,
          displayName: sandbox.displayName,
          usernameHint: sandbox.usernameHint,
          ok: false,
          status: "unknown",
          message: error instanceof Error ? error.message : "Could not check attendance for this account."
        });
      }
    }

    const okCount = results.filter((result) => result.ok).length;
    const failedCount = results.length - okCount;
    const allOk = failedCount === 0;
    const status = allOk ? "live_batch_complete" : "live_batch_partial_failed";
    const message = allOk
      ? `Processed ${results.length}/${sandboxes.length} database account(s).`
      : `Processed ${results.length}/${sandboxes.length} database account(s); ${failedCount} failed.`;

    await addAttendanceLog({
      source: body.source,
      qrUrlHash: sha256(body.qrUrl),
      qrHost: url.hostname,
      status,
      message,
      details: {
        ok: allOk,
        mode: "live",
        checkedCount: results.length,
        processedCount: results.length,
        totalCount: sandboxes.length,
        sandboxCount: sandboxes.length,
        okCount,
        failedCount,
        results
      }
    });

    return Response.json(
      {
        ok: allOk,
        mode: "live",
        status,
        message,
        qrHost: url.hostname,
        qrUrlHash: sha256(body.qrUrl),
        checkedCount: results.length,
        processedCount: results.length,
        totalCount: sandboxes.length,
        sandboxCount: sandboxes.length,
        okCount,
        failedCount,
        results
      },
      { status: allOk ? 200 : 422 }
    );
  } catch (error) {
    return jsonError(error instanceof Error ? error.message : "Attendance check failed.", 400);
  }
}
