import { NextRequest } from "next/server";
import { z } from "zod";
import { assertAppToken } from "@/lib/auth";
import { sha256 } from "@/lib/crypto";
import { getServerEnv } from "@/lib/env";
import { addAttendanceLog } from "@/lib/logs";
import { checkAttendanceWithQrUrl, preloadMoodleSessions } from "@/lib/moodleClient";
import { listCredentialVaultCredentials } from "@/lib/vault";

export const runtime = "nodejs";

const BodySchema = z.object({
  qrUrl: z.string().url(),
  source: z.string().optional().default("scan-page")
});

type StreamResult = {
  sandboxId: string;
  displayName: string;
  usernameHint: string;
  ok: boolean;
  status: string;
  message: string;
  finalUrl?: string;
  pageTitle?: string;
  pageTextSample?: string;
  durationMs?: number;
};

const DEFAULT_PROCESS_CONCURRENCY = 20;

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    const env = getServerEnv();
    const body = BodySchema.parse(await request.json());
    const url = new URL(body.qrUrl);

    if (!env.allowAnyQrHost && url.hostname !== env.moodleAllowedHost) {
      return Response.json(
        {
          ok: false,
          status: "blocked_qr_host",
          message: `Blocked QR host: expected ${env.moodleAllowedHost}, got ${url.hostname}.`,
          processedCount: 0,
          checkedCount: 0,
          totalCount: 0,
          sandboxCount: 0,
          results: []
        },
        { status: 400 }
      );
    }

    const sandboxes = await listCredentialVaultCredentials();
    if (sandboxes.length === 0) {
      return Response.json(
        {
          ok: false,
          status: "no_accounts",
          message: "No database accounts found. Run the local version and add accounts first.",
          processedCount: 0,
          checkedCount: 0,
          totalCount: 0,
          sandboxCount: 0,
          results: []
        },
        { status: 404 }
      );
    }

    const encoder = new TextEncoder();
    const qrUrlHash = sha256(body.qrUrl);

    const stream = new ReadableStream({
      async start(controller) {
        const send = (payload: Record<string, unknown>) => {
          controller.enqueue(encoder.encode(`${JSON.stringify(payload)}\n`));
        };

        const results: StreamResult[] = [];
        let processedCount = 0;
        send({
          type: "start",
          mode: env.attendanceMode,
          processedCount: 0,
          checkedCount: 0,
          totalCount: sandboxes.length,
          sandboxCount: sandboxes.length
        });

        if (env.attendanceMode === "live") {
          await preloadMoodleSessions(sandboxes.flatMap((sandbox) => sandbox.credential ? [sandbox.credential] : []))
            .catch(() => undefined);
        }

        const pushProgress = (result: StreamResult) => {
          results.push(result);
          processedCount += 1;
          send({
            type: "progress",
            mode: env.attendanceMode,
            processedCount,
            checkedCount: processedCount,
            totalCount: sandboxes.length,
            sandboxCount: sandboxes.length,
            result
          });
        };

        if (env.attendanceMode === "live") {
          await runWithConcurrency(sandboxes, processConcurrency(), async (sandbox) => {
            let result: StreamResult;
            const startedAt = Date.now();
            try {
              if (!sandbox.credential) {
                throw new Error(sandbox.error || "Could not load this account credential.");
              }

              const attendance = await checkAttendanceWithQrUrl(sandbox.credential, body.qrUrl);
              result = {
                sandboxId: sandbox.sandboxId,
                displayName: sandbox.displayName,
                usernameHint: sandbox.usernameHint,
                ok: attendance.ok,
                status: attendance.status,
                message: attendance.message,
                finalUrl: attendance.finalUrl,
                pageTitle: attendance.pageTitle,
                pageTextSample: attendance.pageTextSample,
                durationMs: Date.now() - startedAt
              };
            } catch (error) {
              result = {
                sandboxId: sandbox.sandboxId,
                displayName: sandbox.displayName,
                usernameHint: sandbox.usernameHint,
                ok: false,
                status: "unknown",
                message: error instanceof Error ? error.message : "Could not check attendance for this account.",
                durationMs: Date.now() - startedAt
              };
            }
            pushProgress(result);
          });
        } else {
          for (const sandbox of sandboxes) {
            pushProgress({
              sandboxId: sandbox.sandboxId,
              displayName: sandbox.displayName,
              usernameHint: sandbox.usernameHint,
              ok: true,
              status: "dry_run_ready",
              message: "Dry-run only: QR was copied into this sandbox queue. No App login or attendance submit was performed."
            });
          }
        }

        const okCount = results.filter((result) => result.ok).length;
        const failedCount = results.length - okCount;
        const allOk = failedCount === 0;
        const status = env.attendanceMode === "live"
          ? allOk ? "live_batch_complete" : "live_batch_partial_failed"
          : "dry_run_batch";
        const message = env.attendanceMode === "live"
          ? allOk
            ? `Processed ${results.length}/${sandboxes.length} database account(s).`
            : `Processed ${results.length}/${sandboxes.length} database account(s); ${failedCount} failed.`
          : `Dry-run queued for ${results.length} sandbox account(s).`;

        const donePayload = {
          type: "done",
          ok: allOk,
          mode: env.attendanceMode,
          status,
          message,
          qrHost: url.hostname,
          qrUrlHash,
          processedCount: results.length,
          checkedCount: results.length,
          totalCount: sandboxes.length,
          sandboxCount: sandboxes.length,
          okCount,
          failedCount,
          results
        };

        send(donePayload);
        controller.close();

        void addAttendanceLog({
          source: body.source,
          qrUrlHash,
          qrHost: url.hostname,
          status,
          message,
          details: {
            ok: allOk,
            mode: env.attendanceMode,
            processedCount: results.length,
            checkedCount: results.length,
            totalCount: sandboxes.length,
            sandboxCount: sandboxes.length,
            okCount,
            failedCount,
            results
          }
        }).catch(() => undefined);
      }
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store"
      }
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        status: "unknown",
        message: error instanceof Error ? error.message : "Attendance processing failed.",
        processedCount: 0,
        checkedCount: 0,
        totalCount: 0,
        sandboxCount: 0,
        results: []
      },
      { status: 400 }
    );
  }
}

async function runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>) {
  let nextIndex = 0;
  const workerCount = Math.min(concurrency, items.length);

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (nextIndex < items.length) {
        const item = items[nextIndex];
        nextIndex += 1;
        if (item) await worker(item);
      }
    })
  );
}

function processConcurrency() {
  const raw = Number(process.env.ATTENDANCE_PROCESS_CONCURRENCY || DEFAULT_PROCESS_CONCURRENCY);
  if (!Number.isFinite(raw)) return DEFAULT_PROCESS_CONCURRENCY;
  return Math.max(1, Math.min(30, Math.floor(raw)));
}
