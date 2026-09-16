import { NextRequest } from "next/server";
import { assertAppToken } from "@/lib/auth";
import { preloadMoodleSessions, warmupMoodleSession } from "@/lib/moodleClient";
import { listCredentialVaultCredentials } from "@/lib/vault";

export const runtime = "nodejs";

const DEFAULT_WARMUP_CONCURRENCY = 6;

export async function POST(request: NextRequest) {
  try {
    assertAppToken(request);
    const sandboxes = await listCredentialVaultCredentials();
    await preloadMoodleSessions(sandboxes.flatMap((sandbox) => sandbox.credential ? [sandbox.credential] : []));
    let warmedCount = 0;
    let failedCount = 0;

    await runWithConcurrency(sandboxes, warmupConcurrency(), async (sandbox) => {
      try {
        if (!sandbox.credential) {
          throw new Error(sandbox.error || "Could not load this account credential.");
        }

        await warmupMoodleSession(sandbox.credential);
        warmedCount += 1;
      } catch {
        failedCount += 1;
      }
    });

    return Response.json({
      ok: failedCount === 0,
      status: failedCount === 0 ? "warmup_complete" : "warmup_partial_failed",
      message: `Warmed ${warmedCount}/${sandboxes.length} database account session(s).`,
      warmedCount,
      failedCount,
      totalCount: sandboxes.length,
      sandboxCount: sandboxes.length
    });
  } catch (error) {
    return Response.json(
      {
        ok: false,
        status: "warmup_failed",
        message: error instanceof Error ? error.message : "Could not warm App sessions.",
        warmedCount: 0,
        failedCount: 0,
        totalCount: 0,
        sandboxCount: 0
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

function warmupConcurrency() {
  const raw = Number(process.env.ATTENDANCE_WARMUP_CONCURRENCY || DEFAULT_WARMUP_CONCURRENCY);
  if (!Number.isFinite(raw)) return DEFAULT_WARMUP_CONCURRENCY;
  return Math.max(1, Math.min(12, Math.floor(raw)));
}
