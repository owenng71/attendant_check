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

type Phase = "idle" | "ready" | "processing" | "done";

type CameraError = "insecure" | "permission" | "no-camera" | "other";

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

// Plain-language explanation for each per-account status the backend can return.
const STATUS_LABELS: Record<string, string> = {
  accepted: "Attendance recorded",
  already_recorded: "Already recorded earlier",
  processed_unverified: "Sent, but Moodle showed no confirmation. Check Moodle to be sure",
  dry_run_ready: "Queued (test mode, nothing submitted)",
  login_failed: "Couldn't sign in. Check the username/password on the Accounts page",
  expired_or_denied: "QR expired or not accepted. Ask for a fresh QR and scan again",
  opened_no_form: "Attendance page opened, but there was nothing to submit",
  form_submit_failed: "Moodle rejected the submission"
};

export default function ScanPage() {
  const scannerRef = useRef<Html5QrcodeType | null>(null);
  const processingRef = useRef(false);
  const pinchRef = useRef<PinchState | null>(null);
  const warmupInFlightRef = useRef<Promise<void> | null>(null);
  const lastWarmupAtRef = useRef(0);
  const [phase, setPhase] = useState<Phase>("idle");
  const [statusMsg, setStatusMsg] = useState("Starting camera...");
  const [cameraError, setCameraError] = useState<{ kind: CameraError; detail: string } | null>(null);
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
    setStatusMsg("QR found. Checking in your accounts...");
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    navigator.vibrate?.(80);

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
        message: "This QR code isn't an attendance link. Scan the QR code shown by your lecturer.",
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
        message: `This QR code points to ${url.hostname}, not ${allowedHost}. Only official Moodle attendance QR codes work.`,
        progress: activeProgress
      });
      setPhase("done");
      processingRef.current = false;
      await stopPromise;
      return;
    }

    try {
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
      setProgress(activeProgress);
      setResult({
        type: "error",
        message: "Couldn't reach the server. Check your internet connection and try again.",
        errorMessage: error instanceof Error ? error.message : undefined,
        progress: activeProgress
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
    setCameraError(null);
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    setStatusMsg("Starting camera...");
    setPhase("idle");

    if (!window.isSecureContext) {
      setCameraError({ kind: "insecure", detail: "" });
      return;
    }

    try {
      const { Html5Qrcode, Html5QrcodeSupportedFormats } = await import("html5-qrcode");

      const cameras = await Html5Qrcode.getCameras();
      if (!cameras?.length) {
        setCameraError({ kind: "no-camera", detail: "" });
        return;
      }

      const camera =
        cameras.find((c) => /back|rear|environment/i.test(c.label)) ??
        cameras[cameras.length - 1];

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
      setStatusMsg("Point the camera at the QR code and hold steady.");
      void warmupAttendanceSessions();
    } catch (error) {
      // html5-qrcode sometimes rejects with a plain string instead of an Error.
      const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
      const kind: CameraError = /NotAllowed|Permission|denied/i.test(detail)
        ? "permission"
        : /NotFound|no camera|Requested device not found/i.test(detail)
          ? "no-camera"
          : "other";
      setCameraError({ kind, detail });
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

    await stopScanner();
    setResult(null);
    setDebug(null);
    setCameraError(null);
    setProgress({ checked: 0, total: 0 });
    setZoom(null);
    setStatusMsg("Reading QR code from photo...");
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
    } catch {
      setResult({
        type: "error",
        message: "No QR code found in that photo. Try a sharper, closer photo where the whole QR code is visible.",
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

  // Open the camera as soon as the page loads, so the user can scan right away.
  useEffect(() => {
    const timer = window.setTimeout(() => void startCamera(), 0);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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

  const showCamera = (phase === "idle" || phase === "ready") && !cameraError;
  const cameraStarting = phase === "idle" && statusMsg === "Starting camera...";

  const uploadButton = (
    <label className={`btn-secondary cursor-pointer ${phase === "processing" ? "pointer-events-none opacity-50" : ""}`}>
      <UploadIcon />
      Upload a photo
      <input
        type="file"
        accept="image/*"
        className="sr-only"
        onChange={(e) => {
          const file = e.target.files?.[0];
          if (file) void handleUpload(file);
          e.currentTarget.value = "";
        }}
      />
    </label>
  );

  return (
    <main className="min-h-screen px-4 py-5">
      <Nav />
      <section className="card mx-auto max-w-3xl">
        <h1 className="text-2xl font-bold">Scan attendance QR</h1>
        <p className="mt-1 text-slate-600 dark:text-slate-400">
          Point your camera at the QR code from your lecturer. Every saved account is checked in at once.
        </p>

        <PoolStatusPanel
          status={poolStatus}
          loading={poolLoading}
          warming={poolWarming}
          error={poolError}
          onWarm={() => void warmupAttendanceSessions(true)}
        />

        {/* The #qr-reader element must stay mounted; html5-qrcode renders into it. */}
        <div
          className={`relative mt-5 overflow-hidden rounded-3xl bg-slate-950 p-2 ${showCamera ? "" : "hidden"}`}
          onTouchStart={handleTouchStart}
          onTouchMove={handleTouchMove}
          onTouchEnd={handleTouchEnd}
          onTouchCancel={handleTouchEnd}
          style={{ touchAction: zoom?.supported ? "none" : "auto" }}
        >
          <div id="qr-reader" className="min-h-[300px] overflow-hidden rounded-2xl bg-slate-900 text-white" />
          {phase === "idle" ? (
            <div className="absolute inset-2 flex flex-col items-center justify-center gap-3 rounded-2xl bg-slate-900 text-slate-300">
              {cameraStarting ? <Spinner className="h-8 w-8 border-slate-600 border-t-white" /> : <CameraIcon className="h-10 w-10" />}
              <p className="text-sm">{statusMsg}</p>
            </div>
          ) : null}
        </div>

        {cameraError ? (
          <CameraHelp error={cameraError} onRetry={() => void startCamera()} />
        ) : null}

        {phase === "ready" ? (
          <p className="mt-3 flex items-center justify-center gap-2 text-sm text-slate-600 dark:text-slate-400">
            <span className="h-2 w-2 animate-pulse rounded-full bg-emerald-500" />
            {statusMsg}
          </p>
        ) : null}

        {phase === "ready" && zoom?.supported ? (
          <label className="mt-3 block rounded-2xl border border-slate-200 px-4 py-3 dark:border-slate-800">
            <span className="flex items-center justify-between text-sm font-medium">
              <span>Zoom <span className="font-normal text-slate-500">(or pinch the camera view)</span></span>
              <span className="tabular-nums">{formatZoom(zoom.value)}x</span>
            </span>
            <input
              type="range"
              min={zoom.min}
              max={zoom.max}
              step={zoom.step}
              value={zoom.value}
              onChange={(event) => void applyZoom(Number(event.currentTarget.value))}
              className="mt-2 w-full accent-blue-600"
            />
          </label>
        ) : null}

        {phase === "processing" ? <ProgressCard message={statusMsg} progress={progress} /> : null}
        {phase === "done" && result ? <ResultCard result={result} data={debug} /> : null}

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          {phase === "done" ? (
            <>
              <button type="button" onClick={reset} className="btn-primary">
                <CameraIcon className="h-5 w-5" /> Scan another QR
              </button>
              {uploadButton}
            </>
          ) : phase === "ready" ? (
            <>
              {uploadButton}
              <button type="button" onClick={() => void stopCamera()} className="btn-secondary">
                Turn camera off
              </button>
            </>
          ) : phase === "idle" && !cameraStarting && !cameraError ? (
            <>
              <button type="button" onClick={() => void startCamera()} className="btn-primary">
                <CameraIcon className="h-5 w-5" /> Turn camera on
              </button>
              {uploadButton}
            </>
          ) : phase === "idle" && cameraError ? (
            <div className="sm:col-span-2 grid">{uploadButton}</div>
          ) : null}
        </div>

        {!isHostedVariant && poolStatus?.totalCount !== 0 ? (
          <p className="mt-4 text-center text-sm text-slate-500">
            Need to add or fix an account? <Link href="/add" className="font-semibold text-blue-600 hover:underline dark:text-blue-400">Manage accounts</Link>
          </p>
        ) : null}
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
      message: "All accounts were sent, but Moodle didn't confirm some of them. Check the list below.",
      progress
    };
  }

  if (!data.ok && processedAll && okCount > 0) {
    return {
      type: "warning",
      message: `${okCount} of ${progress.total} accounts worked; ${failedCount} need attention.`,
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
  const busy = warming || loading;
  const notReady = status?.accounts.filter((account) => !account.hot) ?? [];

  let tone: "ok" | "busy" | "warn";
  let title: string;
  let detail: string;

  if (!status) {
    tone = error ? "warn" : "busy";
    title = error ? "Couldn't check your accounts" : "Getting your accounts ready...";
    detail = error || "You can scan now. This just makes check-in faster.";
  } else if (total === 0) {
    tone = "warn";
    title = "No accounts saved yet";
    detail = isHostedVariant
      ? "Add accounts from the local version of this app first."
      : "Add at least one Moodle account before scanning.";
  } else if (hot === total) {
    tone = "ok";
    title = total === 1 ? "Your account is ready" : `All ${total} accounts ready`;
    detail = "Scan whenever you're ready.";
  } else {
    tone = busy ? "busy" : "warn";
    title = `${hot} of ${total} accounts ready`;
    const names = notReady.slice(0, 3).map((a) => a.displayName || a.sandboxId).join(", ");
    detail = busy
      ? "Signing in the rest automatically..."
      : `Still signing in: ${names}${notReady.length > 3 ? "…" : ""}. You can scan now; these may be slower.`;
  }

  const toneStyles = {
    ok: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200",
    busy: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-200",
    warn: "border-amber-200 bg-amber-50 text-amber-900 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
  };

  return (
    <div role="status" className={`mt-4 flex items-center gap-3 rounded-2xl border px-4 py-3 text-sm ${toneStyles[tone]}`}>
      {tone === "busy" ? (
        <Spinner className="h-5 w-5 shrink-0 border-current border-r-transparent" />
      ) : tone === "ok" ? (
        <CheckIcon className="h-5 w-5 shrink-0" />
      ) : (
        <AlertIcon className="h-5 w-5 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <p className="font-semibold">{title}</p>
        <p className="mt-0.5 text-xs opacity-80">{detail}</p>
      </div>
      {status && total === 0 && !isHostedVariant ? (
        <Link href="/add" className="shrink-0 rounded-xl bg-amber-600 px-3 py-2 text-xs font-semibold text-white hover:bg-amber-700">
          Add account
        </Link>
      ) : tone === "warn" && total !== 0 ? (
        <button
          type="button"
          onClick={onWarm}
          disabled={busy}
          className="shrink-0 rounded-xl border border-current px-3 py-2 text-xs font-semibold disabled:opacity-50"
        >
          Try again
        </button>
      ) : null}
    </div>
  );
}

function CameraHelp({ error, onRetry }: { error: { kind: CameraError; detail: string }; onRetry: () => void }) {
  const content: Record<CameraError, { title: string; steps: string[] }> = {
    insecure: {
      title: "Camera needs a secure (https) link",
      steps: [
        "Browsers only allow the camera on https:// pages or localhost.",
        "Open this app using its https:// address, or upload a photo of the QR code below."
      ]
    },
    permission: {
      title: "Camera access is blocked",
      steps: [
        "Tap the lock or camera icon next to the address bar.",
        "Set Camera to Allow, then tap Try again.",
        "On iPhone: Settings → Safari → Camera → Allow."
      ]
    },
    "no-camera": {
      title: "No camera found",
      steps: ["This device doesn't seem to have a camera, or another app is using it.", "Close other apps using the camera, or upload a photo of the QR code."]
    },
    other: {
      title: "Couldn't start the camera",
      steps: ["Close other apps or tabs that may be using the camera, then try again.", "You can also upload a photo of the QR code instead."]
    }
  };
  const c = content[error.kind];

  return (
    <div className="mt-5 rounded-3xl border border-amber-200 bg-amber-50 p-5 text-amber-950 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-100">
      <div className="flex items-center gap-2">
        <CameraIcon className="h-5 w-5" />
        <p className="font-semibold">{c.title}</p>
      </div>
      <ol className="mt-3 list-decimal space-y-1 pl-5 text-sm">
        {c.steps.map((step) => <li key={step}>{step}</li>)}
      </ol>
      {error.kind !== "insecure" ? (
        <button type="button" onClick={onRetry} className="btn-primary mt-4 w-full">Try again</button>
      ) : null}
      {error.detail ? <p className="mt-3 text-xs opacity-60">Details: {error.detail}</p> : null}
    </div>
  );
}

function ProgressCard({ message, progress }: { message: string; progress: CheckProgress }) {
  const percent = progress.total > 0 ? Math.round((progress.checked / progress.total) * 100) : 0;
  return (
    <div role="status" aria-live="polite" className="mt-5 flex min-h-[260px] flex-col items-center justify-center gap-4 rounded-3xl border border-blue-200 bg-blue-50 p-8 text-center text-blue-900 dark:border-blue-900 dark:bg-blue-950/40 dark:text-blue-100">
      <Spinner className="h-12 w-12 border-blue-200 border-t-blue-600 dark:border-blue-900 dark:border-t-blue-400" />
      <p className="text-lg font-bold">{message}</p>
      {progress.total > 0 ? (
        <div className="w-full max-w-xs">
          <div className="h-2 overflow-hidden rounded-full bg-blue-200 dark:bg-blue-900">
            <div className="h-full rounded-full bg-blue-600 transition-all dark:bg-blue-400" style={{ width: `${percent}%` }} />
          </div>
          <p className="mt-2 text-sm tabular-nums">{progress.checked} of {progress.total} accounts done</p>
        </div>
      ) : null}
      <p className="text-xs opacity-70">Please keep this page open.</p>
    </div>
  );
}

function ResultCard({ result, data }: { result: ResultState; data: AttendanceResponse | null }) {
  const isDryRun = data?.mode === "dry_run";
  const styles = {
    success: { box: "border-emerald-300 bg-emerald-50 text-emerald-950 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-100", icon: <CheckIcon className="h-12 w-12 text-emerald-600" />, title: isDryRun ? "Test scan complete" : "You're checked in!" },
    already: { box: "border-blue-300 bg-blue-50 text-blue-950 dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-100", icon: <CheckIcon className="h-12 w-12 text-blue-600" />, title: "Already checked in" },
    warning: { box: "border-amber-300 bg-amber-50 text-amber-950 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-100", icon: <AlertIcon className="h-12 w-12 text-amber-600" />, title: "Some accounts need attention" },
    error: { box: "border-red-300 bg-red-50 text-red-950 dark:border-red-800 dark:bg-red-950/40 dark:text-red-100", icon: <XIcon className="h-12 w-12 text-red-600" />, title: "Check-in failed" }
  };
  const s = styles[result.type];
  const results = data?.results ?? [];

  return (
    <div className={`mt-5 rounded-3xl border-2 p-6 ${s.box}`} role="alert">
      <div className="flex flex-col items-center gap-2 text-center">
        {s.icon}
        <p className="text-2xl font-bold">{s.title}</p>
        {result.progress.total > 0 ? (
          <p className="text-sm font-semibold tabular-nums opacity-80">{result.progress.checked} of {result.progress.total} accounts processed</p>
        ) : null}
        <p className="text-sm">{result.message}</p>
        {isDryRun ? (
          <p className="text-xs opacity-70">Test mode is on. Nothing was submitted to Moodle.</p>
        ) : null}
      </div>

      {results.length > 0 ? (
        <ul className="mt-5 divide-y divide-black/5 overflow-hidden rounded-2xl bg-white/70 text-left dark:divide-white/10 dark:bg-slate-900/60">
          {results.map((item, i) => (
            <li key={item.sandboxId ?? i} className="flex items-start gap-3 px-4 py-3">
              {item.ok ? <CheckIcon className="mt-0.5 h-5 w-5 shrink-0 text-emerald-600" /> : <XIcon className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />}
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold">{item.displayName || item.sandboxId || `Account ${i + 1}`}</p>
                <p className="text-xs opacity-75">{STATUS_LABELS[item.status] ?? item.message}</p>
              </div>
            </li>
          ))}
        </ul>
      ) : result.errorMessage && result.errorMessage !== result.message ? (
        <p className="mt-3 text-center text-xs opacity-70">{result.errorMessage}</p>
      ) : null}

      {data ? (
        <details className="mt-4 text-xs opacity-70">
          <summary className="cursor-pointer">Technical details</summary>
          <pre className="mt-2 max-h-64 overflow-auto whitespace-pre-wrap rounded-xl bg-black/5 p-3 dark:bg-white/5">{JSON.stringify(data, null, 2)}</pre>
        </details>
      ) : null}
    </div>
  );
}

function Spinner({ className = "" }: { className?: string }) {
  return <span aria-hidden className={`inline-block animate-spin rounded-full border-4 ${className}`} />;
}

function Svg({ className = "h-5 w-5", children }: { className?: string; children: React.ReactNode }) {
  return (
    <svg aria-hidden viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      {children}
    </svg>
  );
}

function CheckIcon({ className }: { className?: string }) {
  return <Svg className={className}><circle cx="12" cy="12" r="10" /><path d="m8 12 3 3 5-6" /></Svg>;
}

function XIcon({ className }: { className?: string }) {
  return <Svg className={className}><circle cx="12" cy="12" r="10" /><path d="m15 9-6 6M9 9l6 6" /></Svg>;
}

function AlertIcon({ className }: { className?: string }) {
  return <Svg className={className}><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" /><path d="M12 9v4M12 17h.01" /></Svg>;
}

function CameraIcon({ className }: { className?: string }) {
  return <Svg className={className}><path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3Z" /><circle cx="12" cy="13" r="3" /></Svg>;
}

function UploadIcon() {
  return <Svg><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12" /></Svg>;
}
