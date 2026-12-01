"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { Nav } from "@/components/Nav";

const DEFAULT_MOODLE_URL = "https://moodle.vgu.edu.vn";
const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";
const appToken = process.env.NEXT_PUBLIC_APP_TOKEN || "";

type SandboxStatus = {
  sandboxId: string;
  displayName: string;
  updatedAt: string;
  moodleBaseUrlHint: string;
  usernameHint: string;
};

type Notice = { tone: "info" | "success" | "error"; text: string } | null;

const noticeStyles = {
  info: "border-blue-200 bg-blue-50 text-blue-900 dark:border-blue-900 dark:bg-blue-950/50 dark:text-blue-200",
  success: "border-emerald-200 bg-emerald-50 text-emerald-900 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-200",
  error: "border-red-200 bg-red-50 text-red-900 dark:border-red-900 dark:bg-red-950/50 dark:text-red-200"
};

export default function AddPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [sandboxes, setSandboxes] = useState<SandboxStatus[] | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  async function loadVaultStatus() {
    const res = await fetch("/api/vault/status", {
      headers: { "x-app-token": appToken },
      signal: AbortSignal.timeout(15000)
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Could not load saved accounts.");
    setSandboxes(data.sandboxes || []);
  }

  useEffect(() => {
    if (isHostedVariant) return;
    const timer = window.setTimeout(() => {
      loadVaultStatus().catch((err) => {
        setSandboxes([]);
        setNotice({ tone: "error", text: err instanceof Error ? err.message : "Could not load saved accounts." });
      });
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setNotice({ tone: "info", text: "Saving account securely..." });

    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-app-token": appToken },
        body: JSON.stringify({ moodleBaseUrl: DEFAULT_MOODLE_URL, username: username.trim(), password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed.");
      setNotice({ tone: "success", text: `Account "${username.trim()}" saved. It will be included in every scan.` });
      setUsername("");
      setPassword("");
      setShowPassword(false);
      await loadVaultStatus();
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Save failed." });
    } finally {
      setBusy(false);
    }
  }

  async function deleteVault(sandbox: SandboxStatus) {
    setBusy(true);
    setConfirmDelete(null);
    try {
      const res = await fetch(`/api/vault/delete?sandboxId=${encodeURIComponent(sandbox.sandboxId)}`, {
        method: "DELETE",
        headers: { "x-app-token": appToken }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed.");
      setNotice({ tone: "success", text: `Removed ${sandbox.displayName}.` });
      await loadVaultStatus();
    } catch (error) {
      setNotice({ tone: "error", text: error instanceof Error ? error.message : "Delete failed." });
    } finally {
      setBusy(false);
    }
  }

  if (isHostedVariant) {
    return (
      <main className="min-h-screen px-4 py-5">
        <Nav />
        <section className="card mx-auto max-w-3xl">
          <h1 className="text-2xl font-bold">Accounts are managed locally</h1>
          <p className="mt-2 text-slate-600 dark:text-slate-400">
            This online version can only scan. To add or remove accounts, run the app on your own computer.
          </p>
          <Link href="/scan" className="btn-primary mt-6 w-full">Open scanner</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen px-4 py-5">
      <Nav />
      <div className="mx-auto grid max-w-3xl gap-4">
        <section className="card">
          <h1 className="text-2xl font-bold">Add a Moodle account</h1>
          <p className="mt-1 text-slate-600 dark:text-slate-400">
            Use the same login you use on moodle.vgu.edu.vn. Your password is encrypted before it is saved.
          </p>

          <form onSubmit={onSubmit} className="mt-6 grid gap-4">
            <label className="grid gap-1.5">
              <span className="text-sm font-semibold">Username</span>
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="input"
                placeholder="e.g. 10421000"
                autoComplete="username"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </label>

            <label className="grid gap-1.5">
              <span className="text-sm font-semibold">Password</span>
              <div className="relative">
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="input pr-20"
                  placeholder="Your Moodle password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="current-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-pressed={showPassword}
                  className="absolute inset-y-1.5 right-1.5 rounded-xl px-3 text-sm font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                >
                  {showPassword ? "Hide" : "Show"}
                </button>
              </div>
            </label>

            <button type="submit" disabled={busy} className="btn-primary">
              {busy ? "Saving..." : "Save account"}
            </button>
          </form>

          {notice ? (
            <div role="status" className={`mt-4 rounded-2xl border px-4 py-3 text-sm ${noticeStyles[notice.tone]}`}>
              {notice.text}
            </div>
          ) : null}
        </section>

        <section className="card">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-lg font-bold">
              Saved accounts{sandboxes?.length ? <span className="ml-2 text-slate-500">({sandboxes.length})</span> : null}
            </h2>
            {sandboxes?.length ? <Link href="/scan" className="text-sm font-semibold text-blue-600 hover:underline dark:text-blue-400">Go scan →</Link> : null}
          </div>

          <div className="mt-4 grid gap-2">
            {sandboxes === null ? (
              <p className="animate-pulse rounded-2xl bg-slate-100 p-4 text-sm text-slate-500 dark:bg-slate-800">Loading accounts...</p>
            ) : sandboxes.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-slate-500 dark:border-slate-700">
                No accounts yet. Add your first one above. Every scan uses all saved accounts.
              </p>
            ) : (
              sandboxes.map((sandbox) => (
                <article
                  key={sandbox.sandboxId}
                  className="flex items-center justify-between gap-3 rounded-2xl border border-slate-200 p-4 dark:border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{sandbox.displayName}</p>
                    <p className="truncate text-sm text-slate-500">
                      {sandbox.usernameHint} · updated {new Date(sandbox.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  {confirmDelete === sandbox.sandboxId ? (
                    <div className="flex shrink-0 gap-2">
                      <button type="button" onClick={() => setConfirmDelete(null)} className="rounded-xl px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:hover:bg-slate-800">
                        Cancel
                      </button>
                      <button type="button" onClick={() => void deleteVault(sandbox)} disabled={busy} className="rounded-xl bg-red-600 px-3 py-2 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50">
                        Remove
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(sandbox.sandboxId)}
                      disabled={busy}
                      aria-label={`Remove ${sandbox.displayName}`}
                      className="shrink-0 rounded-xl border border-slate-200 px-3 py-2 text-sm font-medium text-red-600 hover:bg-red-50 disabled:opacity-50 dark:border-slate-700 dark:text-red-400 dark:hover:bg-red-950/40"
                    >
                      Remove
                    </button>
                  )}
                </article>
              ))
            )}
          </div>
        </section>
      </div>
    </main>
  );
}
