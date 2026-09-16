"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Nav } from "@/components/Nav";

type Html5QrcodeType = import("html5-qrcode").Html5Qrcode;

type AttendanceResult = {
  sandboxId?: string;
  displayName?: string;
  usernameHint?: string;
  ok?: boolean;
  status: string;
  message: string;
};

type AttendanceResponse = {
  ok: boolean;
  mode?: "dry_run" | "live";
  status: string;
  message: string;
  error?: string;
  okCount?: number;
  failedCount?: number;
  sandboxCount?: number;
  checkedCount?: number;
  processedCount?: number;
  totalCount?: number;
  results?: AttendanceResult[];
  details?: Record<string, unknown>;
};

type AttendanceStreamEvent = Partial<AttendanceResponse> & {
  type?: "start" | "progress" | "done";
  result?: AttendanceResult;
};

type PoolAccountStatus = {
  sandboxId: string;
  displayName: string;
  usernameHint: string;
  state: "memory" | "stored" | "cold" | "invalid";
  hot: boolean;
  message?: string;
};

type PoolStatusResponse = {
  ok: boolean;
  status: string;
  message: string;
  updatedAt?: string;
  totalCount: number;
  hotCount: number;
  memoryCount: number;
  storedCount: number;
  coldCount: number;
  invalidCount: number;
  accounts: PoolAccountStatus[];
};

type Phase = "idle" | "ready" | "detected" | "processing" | "done";

type ResultState = {
  type: "success" | "already" | "warning" | "error";
  message: string;
  errorMessage?: string;
  progress: CheckProgress;
};

type CheckProgress = {
  checked: number;
  total: number;
};

type ZoomState = {
  supported: true;
  min: number;
  max: number;
  step: number;
  value: number;
} | null;

type PinchState = {
  distance: number;
  zoom: number;
};

const allowedHost = process.env.NEXT_PUBLIC_MOODLE_ALLOWED_HOST || "moodle.vgu.edu.vn";
const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";
const WARMUP_COOLDOWN_MS = 5 * 60 * 1000;
const AUTO_WARMUP_INTERVAL_MS = 4 * 60 * 1000;
const COLD_POOL_RETRY_MS = 15 * 1000;

export default function ScanPage() {
  const scannerRef = useRef<Html5QrcodeType | null>(null);
  const processingRef = useRef(false);
  const pinchRef = useRef<PinchState | null>(null);
  const warmupInFlightRef = useRef<Promise<void> | null>(null);
  const lastWarmupAtRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [statusMsg, setStatusMsg] = useState("");
  const [result, setResult] = useState<ResultState | null>(null);
  const [debug, setDebug] = useState<AttendanceResponse | null>(null);
  const [progress, setProgress] = useState<CheckProgress>({ checked: 0, total: 0 });
  const [zoom, setZoom] = useState<ZoomState>(null);
  const [poolStatus, setPoolStatus] = useState<PoolStatusResponse | null>(null);
  const [poolLoading, setPoolLoading] = useState(false);
  const [poolWarming, setPoolWarming] = useState(false);
  const [poolError, setPoolError] = useState("");

  async function processQr(rawQr: string) {
    if (processingRef.current) return;
    processingRef.current = true;

    setPhase("processing");
    setStatusMsg("QR received. Processing request...");
    setProgress({ checked: 0, total: 0 });
    setZoom(null);

    if (scannerRef.current?.isScanning) {
      scannerRef.current.pause(true);
    }
    const stopPromise = stopScanner();

    let url: URL;
    const activeProgress: CheckProgress = { checked: 0, total: 0 };
    try {
      url = new URL(rawQr.trim());
    } catch {
      setResult({
        type: "error",
        message: "Invalid QR code. The scanned value is not a URL.",
        errorMessage: "Invalid QR code. The scanned value is not a URL.",
        progress: activeProgress
      });
      setPhase("done");
      processingRef.current = false;
      await stopPromise;
      return;
    }

    if (url.hostname !== allowedHost) {
      setResult({
        type: "error",
        message: `Blocked QR host. Expected ${allowedHost}, got ${url.hostname}.`,
        errorMessage: `Blocked QR host. Expected ${allowedHost}, got ${url.hostname}.`,
        progress: activeProgress
      });
      setPhase("done");
      processingRef.current = false;
      await stopPromise;
      return;
    }

    try {
      setStatusMsg("Processing database accounts...");

      const res = await fetch("/api/attendance/process", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || ""
        },
        body: JSON.stringify({ qrUrl: url.toString(), source: "scan-page" })
      });

      const data = await readAttendanceResponse(res, activeProgress);
      const nextProgress = getCheckProgress(data, activeProgress.total);
      setProgress(nextProgress);
      setDebug(data);

      const display = getDisplayResult(data, res.ok, nextProgress);
      if (display) {
        setResult(display);
      } else if (!res.ok || !data.ok) {
        setResult({
          type: "error",
          message: data.message || data.status || "Request failed.",
          errorMessage: getEnglishErrorMessage(data),
          progress: nextProgress
        });
      } else {
        setResult({
          type: data.status === "already_recorded" ? "already" : "success",
          message: data.message || "Submitted successfully.",
          progress: nextProgress
        });
      }
    } catch (error) {
      const nextProgress = activeProgress;
      setProgress(nextProgress);
      setResult({
        type: "error",
        message: error instanceof Error ? error.message : "Network request failed.",
        errorMessage: error instanceof Error ? error.message : "Network request failed.",
        progress: nextProgress
      });
    }

    await stopPromise;
    setPhase("done");
    processingRef.current = false;
  }

  async function startCamera() {
    if (phase === "ready" || processingRef.current) return;

    setResult(null);
    setDebug(null);
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    setStatusMsg("Requesting camera permission...");
    setPhase("idle");

    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");

      const cameras = await Html5Qrcode.getCameras();
      if (!cameras?.length) {
        setStatusMsg("No camera found on this device.");
        return;
      }

      const camera =
        cameras.find((c) => /back|rear|environment/i.test(c.label)) ??
        cameras[cameras.length - 1];

      setStatusMsg("Starting camera...");
      const scanner = scannerRef.current ?? new Html5Qrcode("qr-reader", {
        verbose: false,
        formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
        useBarCodeDetectorIfSupported: true
      });
      scannerRef.current = scanner;

      await scanner.start(
        camera.id,
        {
          fps: 30,
          disableFlip: true,
          qrbox: (w, h) => {
            const size = Math.floor(Math.min(w, h) * 0.92);
            return { width: size, height: size };
          }
        },
        (decodedText) => void processQr(decodedText),
        () => undefined
      );

      refreshZoomState(scanner);
      setPhase("ready");
      setStatusMsg("please scan a QR");
      void warmupAttendanceSessions();
    } catch (error) {
      setStatusMsg(
        error instanceof Error
          ? `Could not open camera: ${error.message}`
          : "Could not open camera. Use HTTPS or Upload QR Image."
      );
    }
  }

  async function stopCamera() {
    await stopScanner();
    setZoom(null);
    setPhase("idle");
    setStatusMsg("Camera is off.");
  }

  async function handleUpload(file: File) {
    if (processingRef.current) return;

    setResult(null);
    setDebug(null);
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    setStatusMsg("Reading QR from image...");
    setPhase("processing");

    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");
      let scanner = scannerRef.current;
      if (!scanner) {
        scanner = new Html5Qrcode("qr-reader", {
          verbose: false,
          formatsToSupport: [Html5QrcodeSupportedFormats.QR_CODE],
          useBarCodeDetectorIfSupported: true
        });
        scannerRef.current = scanner;
      }
      const decodedText = await scanner.scanFile(file, true);
      processingRef.current = false;
      setPhase("idle");
      await processQr(decodedText);
    } catch (error) {
      setResult({
        type: "error",
        message: error instanceof Error ? error.message : "Could not read a QR code from the uploaded image.",
        errorMessage: error instanceof Error ? error.message : "Could not read a QR code from the uploaded image.",
        progress: { checked: 0, total: 0 }
      });
      setPhase("done");
      processingRef.current = false;
    }
  }

  function reset() {
    processingRef.current = false;
    setResult(null);
    setDebug(null);
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    setPhase("idle");
    setStatusMsg("");
    void startCamera();
  }

  async function stopScanner() {
    const scanner = scannerRef.current;
    if (!scanner?.isScanning) return;
    await scanner.stop().catch(() => undefined);
  }

  const refreshPoolStatus = useCallback(async () => {
    setPoolLoading(true);
    setPoolError("");

    try {
      const res = await fetch("/api/attendance/pool/status", {
        method: "GET",
        cache: "no-store",
        headers: {
          "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || ""
        }
      });
      const data = (await res.json()) as PoolStatusResponse;
      if (!res.ok) {
        throw new Error(data.message || "Could not read pool status.");
      }
      setPoolStatus(data);
    } catch (error) {
      setPoolError(error instanceof Error ? error.message : "Could not read pool status.");
    } finally {
      setPoolLoading(false);
    }
  }, []);

  const warmupAttendanceSessions = useCallback(async (force = false) => {
    const now = Date.now();
    if (!force && now - lastWarmupAtRef.current < WARMUP_COOLDOWN_MS) return;
    if (warmupInFlightRef.current) return warmupInFlightRef.current;

    lastWarmupAtRef.current = now;
    setPoolWarming(true);
    setPoolError("");
    const warmup = fetch("/api/attendance/warmup", {
      method: "POST",
      headers: {
        "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || ""
      }
    })
      .then(async (res) => {
        const data = await res.json().catch(() => null) as null | { message?: string; failedCount?: number };
        if (!res.ok) {
          throw new Error(data?.message || "Pool warmup failed.");
        }
        if (data?.failedCount && data.failedCount > 0) {
          setPoolError(data.message || `${data.failedCount} account(s) could not be warmed.`);
        }
      })
      .catch((error) => {
        lastWarmupAtRef.current = 0;
        setPoolError(error instanceof Error ? error.message : "Pool warmup failed.");
      })
      .then(() => refreshPoolStatus())
      .then(() => undefined)
      .finally(() => {
        warmupInFlightRef.current = null;
        setPoolWarming(false);
      });

    warmupInFlightRef.current = warmup;
    return warmup;
  }, [refreshPoolStatus]);

  async function readAttendanceResponse(res: Response, fallbackProgress: CheckProgress): Promise<AttendanceResponse> {
    const contentType = res.headers.get("content-type") || "";
    if (!res.body || !contentType.includes("application/x-ndjson")) {
      return (await res.json()) as AttendanceResponse;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let latestProgress = fallbackProgress;
    let finalData: AttendanceResponse | null = null;

    const handleLine = (line: string) => {
      if (!line.trim()) return;
      const event = JSON.parse(line) as AttendanceStreamEvent;
      latestProgress = getCheckProgress(event, latestProgress.total);
      setProgress(latestProgress);

      if (event.type === "progress") {
        setStatusMsg("Processing database accounts...");
      }

      if (event.type === "done") {
        finalData = event as AttendanceResponse;
      }
    };

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) handleLine(line);
    }

    buffer += decoder.decode();
    handleLine(buffer);

    return finalData ?? {
      ok: res.ok,
      status: res.ok ? "unknown" : "request_failed",
      message: res.ok ? "Request processing finished." : "Request processing failed.",
      processedCount: latestProgress.checked,
      checkedCount: latestProgress.checked,
      totalCount: latestProgress.total,
      sandboxCount: latestProgress.total,
      results: []
    };
  }

  function refreshZoomState(scanner: Html5QrcodeType) {
    try {
      const feature = scanner.getRunningTrackCameraCapabilities().zoomFeature();
      if (!feature.isSupported()) {
        setZoom(null);
        return;
      }

      const min = feature.min();
      const max = feature.max();
      const step = feature.step() > 0 ? feature.step() : 0.1;
      const current = feature.value() ?? scanner.getRunningTrackSettings().zoom ?? min;

      setZoom({
        supported: true,
        min,
        max,
        step,
        value: clamp(roundToStep(current, min, step), min, max)
      });
    } catch {
      setZoom(null);
    }
  }

  async function applyZoom(value: number) {
    const scanner = scannerRef.current;
    if (!scanner || !zoom?.supported) return;

    const next = clamp(roundToStep(value, zoom.min, zoom.step), zoom.min, zoom.max);
    setZoom((current) => current ? { ...current, value: next } : current);

    try {
      const feature = scanner.getRunningTrackCameraCapabilities().zoomFeature();
      await feature.apply(next);
      setZoom((current) => current ? { ...current, value: next } : current);
    } catch {
      setStatusMsg("This camera does not allow zoom changes in the current browser.");
    }
  }

  function handleTouchStart(event: React.TouchEvent<HTMLDivElement>) {
    if (!zoom?.supported || event.touches.length !== 2) return;
    pinchRef.current = {
      distance: getTouchDistance(event.touches),
      zoom: zoom.value
    };
  }

  function handleTouchMove(event: React.TouchEvent<HTMLDivElement>) {
    if (!zoom?.supported || event.touches.length !== 2 || !pinchRef.current) return;

    event.preventDefault();
    const nextDistance = getTouchDistance(event.touches);
    const nextZoom = pinchRef.current.zoom * (nextDistance / pinchRef.current.distance);
    void applyZoom(nextZoom);
  }

  function handleTouchEnd() {
    pinchRef.current = null;
  }

  useEffect(() => {
    const initialWarmupTimer = window.setTimeout(() => {
      void warmupAttendanceSessions(true);
    }, 0);
    const recurringWarmupTimer = window.setInterval(() => {
      void warmupAttendanceSessions();
    }, AUTO_WARMUP_INTERVAL_MS);

    const warmupOnVisible = () => {
      if (document.visibilityState === "visible") {
        void warmupAttendanceSessions(true);
      }
    };
    const warmupOnFocus = () => void warmupAttendanceSessions(true);

    document.addEventListener("visibilitychange", warmupOnVisible);
    window.addEventListener("focus", warmupOnFocus);

    return () => {
      window.clearTimeout(initialWarmupTimer);
      window.clearInterval(recurringWarmupTimer);
      document.removeEventListener("visibilitychange", warmupOnVisible);
      window.removeEventListener("focus", warmupOnFocus);
      const scanner = scannerRef.current;
      if (scanner?.isScanning) {
        void scanner.stop().catch(() => undefined);
      }
    };
  }, [refreshPoolStatus, warmupAttendanceSessions]);

  useEffect(() => {
    if (!poolStatus || poolWarming || phase === "processing") return;
    if (poolStatus.totalCount === 0 || poolStatus.hotCount >= poolStatus.totalCount) return;

    const coldRetryTimer = window.setTimeout(() => {
      void warmupAttendanceSessions(true);
    }, COLD_POOL_RETRY_MS);

    return () => window.clearTimeout(coldRetryTimer);
  }, [phase, poolStatus, poolWarming, warmupAttendanceSessions]);

  const showCamera = phase === "idle" || phase === "ready";
  const showSpinner = phase === "detected" || phase === "processing";

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-5 text-slate-950">
      <Nav />
      <section className="mx-auto max-w-3xl rounded-3xl bg-white p-5 shadow-soft sm:p-8">

        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-start">
          <div>
            <p className="text-sm font-medium uppercase tracking-wide text-slate-500">/scan</p>
            <h1 className="mt-2 text-3xl font-bold">Scan QR</h1>
            <p className="mt-2 text-slate-600">
              please scan a QR
            </p>
          </div>
          {!isHostedVariant ? (
            <Link href="/add" className="rounded-2xl border border-slate-200 px-4 py-3 text-center text-sm font-semibold">
              Update Account
            </Link>
          ) : null}
        </div>

        <PoolStatusPanel
          status={poolStatus}
          loading={poolLoading}
          warming={poolWarming}
          error={poolError}
          onWarm={() => void warmupAttendanceSessions(true)}
        />

        <div
          className={`mt-6 overflow-hidden rounded-3xl border border-slate-200 bg-slate-950 p-2 ${showCamera ? "" : "hidden"}`}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          style={{ touchAction: zoom?.supported ? "none" : "auto" }}
        >
          <div id="qr-reader" className="min-h-[300px] overflow-hidden rounded-2xl bg-slate-900 text-white" />
        </div>

        {phase === "done" && result ? (
          <ResultCard result={result} />
        ) : showSpinner ? (
          <SpinnerCard phase={phase} message={statusMsg} progress={progress} />
        ) : null}

        {/* Status bar — shown when camera is open or idle */}
        {showCamera && statusMsg ? (
          <div className="mt-4 rounded-2xl bg-slate-100 px-4 py-3 text-sm text-slate-700">
            {statusMsg}
          </div>
        ) : null}

        {phase === "ready" && zoom?.supported ? (
          <div className="mt-4 rounded-2xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex items-center justify-between gap-3 text-sm font-semibold text-slate-800">
              <span>Zoom camera</span>
              <span>{formatZoom(zoom.value)}x</span>
            </div>
            <input
              aria-label="Camera zoom"
              type="range"
              min={zoom.min}
              max={zoom.max}
              step={zoom.step}
              value={zoom.value}
              onChange={(event) => void applyZoom(Number(event.currentTarget.value))}
              className="mt-3 w-full accent-slate-950"
            />
          </div>
        ) : null}

        {/* Camera controls */}
        {phase !== "done" ? (
          <div className="mt-4 grid gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => void startCamera()}
              disabled={phase === "ready" || showSpinner}
              className="rounded-2xl bg-slate-950 px-4 py-3 font-semibold text-white disabled:opacity-50"
            >
              Start Camera
            </button>
            <button
              type="button"
              onClick={() => void stopCamera()}
              disabled={phase !== "ready"}
              className="rounded-2xl border border-slate-200 px-4 py-3 font-semibold disabled:opacity-50"
            >
              Stop Camera
            </button>
            <label className={`cursor-pointer rounded-2xl border border-slate-200 px-4 py-3 text-center font-semibold ${showSpinner ? "pointer-events-none opacity-50" : ""}`}>
              Upload QR Image
              <input
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (file) void handleUpload(file);
                  e.currentTarget.value = "";
                }}
              />
            </label>
          </div>
        ) : null}

        {/* Debug */}
        {debug ? (
          <details className="mt-4 rounded-2xl bg-slate-100 p-4 text-xs text-slate-700">
            <summary className="cursor-pointer font-semibold">Debug response</summary>
            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap">{JSON.stringify(debug, null, 2)}</pre>
          </details>
        ) : null}

        <button
          type="button"
          onClick={reset}
          className="mt-4 w-full rounded-2xl bg-slate-950 px-5 py-3 text-sm font-semibold text-white"
        >
          Scan Another QR
        </button>
      </section>
    </main>
  );
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function roundToStep(value: number, min: number, step: number) {
  return Math.round((value - min) / step) * step + min;
}

function formatZoom(value: number) {
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

function getTouchDistance(touches: React.TouchList) {
  const first = touches.item(0);
  const second = touches.item(1);
  if (!first || !second) return 1;

  return Math.hypot(first.clientX - second.clientX, first.clientY - second.clientY);
}

function getCheckProgress(data: Partial<AttendanceResponse>, fallbackTotal = 0): CheckProgress {
  const total = data.totalCount ?? data.sandboxCount ?? data.results?.length ?? fallbackTotal;
  const checked =
    data.processedCount ??
    data.checkedCount ??
    data.results?.filter((item) => item.status || item.message).length ??
    (data.ok ? total : 0);

  return normalizeProgress(checked, total);
}

function normalizeProgress(checked: number, total: number): CheckProgress {
  const safeTotal = Math.max(0, total);
  return {
    checked: clamp(checked, 0, safeTotal),
    total: safeTotal
  };
}

function getEnglishErrorMessage(data: AttendanceResponse) {
  const firstFailedMessage = data.results?.find((item) => item.ok === false && item.message)?.message;
  return data.error || firstFailedMessage || data.message || data.status || "Request failed.";
}

function getDisplayResult(data: AttendanceResponse, responseOk: boolean, progress: CheckProgress): ResultState | null {
  const okCount = data.okCount ?? data.results?.filter((item) => item.ok).length ?? 0;
  const failedCount = data.failedCount ?? data.results?.filter((item) => item.ok === false).length ?? 0;
  const processedAll = progress.total > 0 && progress.checked === progress.total;

  if (data.ok && data.results?.some((item) => item.status === "processed_unverified")) {
    return {
      type: "warning",
      message: "App processed every account, but some accounts did not show explicit confirmation text.",
      progress
    };
  }

  if (!data.ok && processedAll && okCount > 0) {
    return {
      type: "warning",
      message: `Processed ${progress.checked}/${progress.total} accounts; ${failedCount} need review.`,
      errorMessage: getEnglishErrorMessage(data),
      progress
    };
  }

  if (responseOk || data.ok) return null;
  return null;
}

function PoolStatusPanel({
  status,
  loading,
  warming,
  error,
  onWarm
}: {
  status: PoolStatusResponse | null;
  loading: boolean;
  warming: boolean;
  error: string;
  onWarm: () => void;
}) {
  const total = status?.totalCount ?? 0;
  const hot = status?.hotCount ?? 0;
  const coldCount = status?.coldCount ?? 0;
  const invalidCount = status?.invalidCount ?? 0;
  const storedCount = status?.storedCount ?? 0;
  const coldAccounts = status?.accounts.filter((account) => !account.hot).slice(0, 3) ?? [];
  const isReady = total > 0 && hot === total;
  const summary = status
    ? `${hot}/${total} hot`
    : warming
      ? "Warming pool"
    : loading
      ? "Checking pool"
      : "Pool not checked";
  const tone = isReady
    ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : warming || loading
      ? "border-blue-200 bg-blue-50 text-blue-900"
      : "border-slate-200 bg-slate-50 text-slate-800";

  return (
    <div className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${tone}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="font-semibold">
            Session pool: <span className="font-mono">{summary}</span>
          </p>
          <p className="mt-1 truncate text-xs opacity-75">
            {warming ? "Preparing sessions automatically" : loading ? "Refreshing status" : isReady ? "Ready for fast scan" : `Stored ${storedCount}, cold ${coldCount}, invalid ${invalidCount}`}
          </p>
          {coldAccounts.length > 0 ? (
            <p className="mt-1 truncate text-xs opacity-75">
              Cold: {coldAccounts.map((account) => account.displayName || account.sandboxId).join(", ")}
              {status && status.accounts.filter((account) => !account.hot).length > coldAccounts.length ? "..." : ""}
            </p>
          ) : null}
        </div>
        <button
          type="button"
          onClick={onWarm}
          disabled={warming}
          className="shrink-0 rounded-xl border border-current px-3 py-2 text-xs font-semibold transition active:translate-y-px disabled:opacity-50"
        >
          {warming ? "Auto" : "Retry"}
        </button>
      </div>

      {error ? (
        <p className="mt-2 text-xs font-medium text-red-700">Pool error: {error}</p>
      ) : null}
    </div>
  );
}

function SpinnerCard({ phase, message, progress }: { phase: Phase; message: string; progress: CheckProgress }) {
  const isDetected = phase === "detected";
  return (
    <div className={`mt-6 flex min-h-[300px] flex-col items-center justify-center gap-4 rounded-3xl border-2 p-8 text-center transition-colors ${isDetected ? "border-yellow-300 bg-yellow-50" : "border-blue-200 bg-blue-50"}`}>
      {isDetected ? (
        <p className="text-4xl font-bold">QR</p>
      ) : (
        <div className="h-12 w-12 animate-spin rounded-full border-4 border-blue-200 border-t-blue-600" />
      )}
      <p className={`text-lg font-bold ${isDetected ? "text-yellow-800" : "text-blue-800"}`}>
        {isDetected ? "QR Detected!" : "Processing..."}
      </p>
      <p className={`text-sm font-semibold ${isDetected ? "text-yellow-800" : "text-blue-800"}`}>
        Processed {progress.checked}/{progress.total} accounts
      </p>
      <p className={`text-sm ${isDetected ? "text-yellow-700" : "text-blue-700"}`}>{message}</p>
    </div>
  );
}

function ResultCard({ result }: { result: ResultState }) {
  const styles = {
    success: { wrapper: "border-green-300 bg-green-50", icon: "OK", title: "Submitted", text: "text-green-800", sub: "text-green-700" },
    already: { wrapper: "border-blue-300 bg-blue-50", icon: "OK", title: "Already Submitted", text: "text-blue-800", sub: "text-blue-700" },
    warning: { wrapper: "border-amber-300 bg-amber-50", icon: "!", title: "Processed", text: "text-amber-900", sub: "text-amber-800" },
    error:   { wrapper: "border-red-300 bg-red-50",   icon: "X", title: "Failed",    text: "text-red-800",   sub: "text-red-700" },
  };
  const s = styles[result.type];
  return (
    <div className={`mt-6 flex min-h-[300px] flex-col items-center justify-center gap-4 rounded-3xl border-2 p-8 text-center ${s.wrapper}`}>
      <p className="text-5xl">{s.icon}</p>
      <p className={`text-2xl font-bold ${s.text}`}>{s.title}</p>
      <p className={`text-sm font-semibold ${s.sub}`}>
        Processed {result.progress.checked}/{result.progress.total} accounts
      </p>
      <p className={`text-sm ${s.sub}`}>{result.message}</p>
      {result.errorMessage ? (
        <p className={`text-sm font-medium ${s.sub}`}>Error: {result.errorMessage}</p>
      ) : null}
    </div>
  );
}
