"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { Monogram } from "@/components/Monogram";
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

const noticeTone = { info: "text-ink-2", success: "text-valid", error: "text-void" };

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
      <>
        <Nav />
        <main className="mx-auto max-w-xl px-4 pt-10">
          <h1 className="text-[clamp(2rem,8vw,2.75rem)] font-extrabold leading-none tracking-[-0.035em]">Accounts are managed locally</h1>
          <p className="mt-3 text-[15px] text-ink-2">
            This online version can only scan. To add or remove accounts, run the app on your own computer.
          </p>
          <Link href="/scan" className="btn-primary mt-8 w-full">Open scanner</Link>
        </main>
      </>
    );
  }

  const preview = username.trim();

  return (
    <>
      <Nav wide />
      <main className="mx-auto grid max-w-4xl gap-10 px-4 pb-16 pt-8 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:gap-12">
        <section>
          <h1 className="text-[clamp(2rem,6vw,2.75rem)] font-extrabold leading-none tracking-[-0.035em]">Issue a card</h1>
          <p className="mt-3 max-w-[46ch] text-[15px] text-ink-2">
            Use the same login you use on moodle.vgu.edu.vn. Your password is encrypted before it is saved.
          </p>

          <form onSubmit={onSubmit} className="mt-6 overflow-hidden rounded-[20px] bg-card shadow-card">
            <div aria-hidden className="flex h-7 items-center justify-center bg-band">
              <span className="h-1.5 w-14 rounded-full bg-ground" />
            </div>
            <div className="grid gap-5 p-5">
              <div className="flex items-center gap-4">
                <Monogram id={preview} name={preview || "?"} size={56} />
                <div className="min-w-0">
                  <p className="truncate text-xl font-extrabold tracking-[-0.02em]">{preview || "Username"}</p>
                  <p className="font-mono text-xs text-ink-2">{DEFAULT_MOODLE_URL.replace("https://", "")}</p>
                </div>
              </div>

              <label className="grid gap-1.5">
                <span className="text-sm font-bold">Username</span>
                <input
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  className="input font-mono"
                  placeholder="e.g. 10421000"
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                  required
                />
              </label>

              <label className="grid gap-1.5">
                <span className="text-sm font-bold">Password</span>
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
                    className="absolute inset-y-1.5 right-1.5 rounded-lg px-3 text-sm font-bold text-ink-2 hover:bg-ground hover:text-ink"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </label>

              <button type="submit" disabled={busy} className="btn-primary">
                {busy ? "Saving…" : "Save account"}
              </button>

              {notice ? (
                <p role="status" className={`text-sm font-semibold ${noticeTone[notice.tone]}`}>
                  {notice.text}
                </p>
              ) : null}
            </div>
          </form>
        </section>

        <section>
          <div className="flex items-baseline justify-between gap-3">
            <h2 className="text-xl font-extrabold tracking-[-0.02em]">
              Saved accounts{sandboxes?.length ? <span className="ml-2 font-mono text-base text-ink-2">{sandboxes.length}</span> : null}
            </h2>
            {sandboxes?.length ? <Link href="/scan" className="rounded text-sm font-bold text-band-deep underline-offset-4 hover:underline dark:text-ink">Go scan</Link> : null}
          </div>
          <p className="mt-1 text-sm text-ink-2">Every scan uses all saved accounts.</p>

          <ul className="mt-4 grid gap-2">
            {sandboxes === null ? (
              [0, 1, 2].map((i) => <li key={i} className="h-[68px] animate-pulse rounded-xl bg-card opacity-60 shadow-card" />)
            ) : sandboxes.length === 0 ? (
              <li className="rounded-xl border-2 border-dashed border-line p-6 text-center text-sm text-ink-2">
                No accounts yet. Issue your first card on the left.
              </li>
            ) : (
              sandboxes.map((sandbox) => (
                <li key={sandbox.sandboxId} className="flex min-h-[68px] items-center gap-3 rounded-xl bg-card py-3 pl-3.5 pr-3 shadow-card">
                  <Monogram id={sandbox.sandboxId} name={sandbox.displayName} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-bold">{sandbox.displayName}</p>
                    <p className="truncate text-xs text-ink-2">
                      <span className="font-mono">{sandbox.usernameHint}</span> · updated {new Date(sandbox.updatedAt).toLocaleDateString()}
                    </p>
                  </div>
                  {confirmDelete === sandbox.sandboxId ? (
                    <div className="flex shrink-0 gap-1.5">
                      <button type="button" onClick={() => setConfirmDelete(null)} className="rounded-lg px-3 py-2 text-sm font-bold text-ink-2 hover:bg-ground">
                        Cancel
                      </button>
                      <button type="button" onClick={() => void deleteVault(sandbox)} disabled={busy} className="rounded-lg bg-void px-3 py-2 text-sm font-bold text-white disabled:opacity-45">
                        Remove
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(sandbox.sandboxId)}
                      disabled={busy}
                      aria-label={`Remove ${sandbox.displayName}`}
                      className="shrink-0 rounded-lg px-3 py-2 text-sm font-bold text-void hover:bg-ground disabled:opacity-45"
                    >
                      Remove
                    </button>
                  )}
                </li>
              ))
            )}
          </ul>
        </section>
      </main>
    </>
  );
}
