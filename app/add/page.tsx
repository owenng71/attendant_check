"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";
import { Nav } from "@/components/Nav";

const DEFAULT_MOODLE_URL = "https://moodle.vgu.edu.vn";
const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";

type VaultStatus = {
  exists: boolean;
  sandboxId?: string;
  displayName?: string;
  updatedAt?: string;
  moodleBaseUrlHint?: string;
  usernameHint?: string;
  sandboxes?: SandboxStatus[];
};

type SandboxStatus = {
  sandboxId: string;
  displayName: string;
  updatedAt: string;
  moodleBaseUrlHint: string;
  usernameHint: string;
};

export default function AddPage() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [sandboxes, setSandboxes] = useState<SandboxStatus[]>([]);
  const [status, setStatus] = useState(
    isHostedVariant ? "Credential management is disabled in hosted mode." : "Loading vault status..."
  );
  const [busy, setBusy] = useState(false);

  async function loadVaultStatus() {
    const res = await fetch("/api/vault/status", {
      headers: { "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || "" },
      signal: AbortSignal.timeout(15000)
    });
    const data = (await res.json()) as VaultStatus;
    if (!res.ok) throw new Error("error" in data ? String(data.error) : "Could not load vault status.");

    setSandboxes(data.sandboxes || []);
    if (data.sandboxes?.length) {
      setStatus(`Loaded ${data.sandboxes.length} sandbox account(s).`);
    } else {
      setStatus("No sandbox accounts yet. Add one below.");
    }
  }

  useEffect(() => {
    if (isHostedVariant) return;

    const timer = window.setTimeout(() => {
      loadVaultStatus().catch((err) => setStatus(err instanceof Error ? err.message : "Could not load vault status."));
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (isHostedVariant) {
      setStatus("Run the local version to add or update credentials.");
      return;
    }

    setBusy(true);
    setStatus("Saving encrypted sandbox to MongoDB...");

    try {
      const res = await fetch("/api/vault", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || ""
        },
        body: JSON.stringify({ moodleBaseUrl: DEFAULT_MOODLE_URL, username, password })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Save failed");
      setStatus(`Saved account ${data.sandboxId || username} to MongoDB.`);
      setUsername("");
      setPassword("");
      await loadVaultStatus();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Save failed");
    } finally {
      setBusy(false);
    }
  }

  async function deleteVault(targetSandboxId: string) {
    if (isHostedVariant) {
      setStatus("Run the local version to delete credentials.");
      return;
    }

    if (!confirm(`Delete sandbox ${targetSandboxId} from MongoDB?`)) return;
    setBusy(true);
    setStatus("Deleting sandbox...");
    try {
      const res = await fetch(`/api/vault/delete?sandboxId=${encodeURIComponent(targetSandboxId)}`, {
        method: "DELETE",
        headers: { "x-app-token": process.env.NEXT_PUBLIC_APP_TOKEN || "" }
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Delete failed");
      setStatus(`Sandbox ${targetSandboxId} deleted.`);
      await loadVaultStatus();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  if (isHostedVariant) {
    return (
      <main className="min-h-screen bg-slate-50 px-4 py-5 text-slate-950">
        <Nav />
        <section className="mx-auto max-w-3xl rounded-3xl bg-white p-5 shadow-soft sm:p-8">
          <p className="text-sm font-medium uppercase tracking-wide text-slate-500">/add</p>
          <h1 className="mt-2 text-3xl font-bold">Credential Management Disabled</h1>
          <div className="mt-6 grid gap-4 rounded-2xl bg-slate-100 p-5 text-slate-700">
            <p className="font-semibold text-slate-950">Hosted mode is scanner-only.</p>
            <p>
              Add or update the encrypted App vault from the local version, then deploy the hosted version with the same
              MongoDB and AES settings.
            </p>
            <Link href="/scan" className="rounded-2xl bg-slate-950 px-5 py-4 text-center font-semibold text-white">
              Open Scanner
            </Link>
          </div>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-slate-50 px-4 py-5 text-slate-950">
      <Nav />
      <section className="mx-auto max-w-3xl rounded-3xl bg-white p-5 shadow-soft sm:p-8">
        <p className="text-sm font-medium uppercase tracking-wide text-slate-500">/add</p>
        <h1 className="mt-2 text-3xl font-bold">Add App Account</h1>
        <p className="mt-2 text-slate-600">
          Saves your App credentials encrypted in MongoDB. Used by the scanner to log in and submit QR requests automatically.
        </p>

        <form onSubmit={onSubmit} className="mt-6 grid gap-4">
          <label className="grid gap-2">
            <span className="font-medium">Username</span>
            <input
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              className="rounded-2xl border border-slate-200 px-4 py-3 outline-none focus:border-slate-900"
              placeholder="Your App username"
              autoComplete="username"
              required
            />
          </label>

          <label className="grid gap-2">
            <span className="font-medium">Password</span>
            <input
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-2xl border border-slate-200 px-4 py-3 outline-none focus:border-slate-900"
              placeholder="Your App password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>

          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-2xl bg-slate-950 px-5 py-4 font-semibold text-white disabled:opacity-60"
            >
              {busy ? "Saving..." : "Save to MongoDB"}
            </button>
            <Link href="/scan" className="rounded-2xl border border-slate-200 px-5 py-4 text-center font-semibold text-slate-800">
              Go to Scanner
            </Link>
          </div>
        </form>

        <div className="mt-5 rounded-2xl bg-slate-100 p-4 text-sm text-slate-700">{status}</div>

        <section className="mt-5">
          <h2 className="text-lg font-semibold">Saved Accounts</h2>
          <div className="mt-3 grid gap-3">
            {sandboxes.length ? (
              sandboxes.map((sandbox) => (
                <article key={sandbox.sandboxId} className="rounded-2xl border border-slate-200 p-4">
                  <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-start">
                    <div>
                      <p className="font-semibold text-slate-950">{sandbox.displayName}</p>
                      <p className="mt-1 text-sm text-slate-600">
                        {sandbox.sandboxId} · {sandbox.usernameHint}
                      </p>
                      <p className="mt-1 text-xs text-slate-500">
                        {sandbox.moodleBaseUrlHint} · updated {new Date(sandbox.updatedAt).toLocaleString()}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteVault(sandbox.sandboxId)}
                      disabled={busy}
                      className="rounded-2xl border border-red-200 px-4 py-2 text-sm font-semibold text-red-700 disabled:opacity-60"
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))
            ) : (
              <div className="rounded-2xl border border-dashed border-slate-300 p-4 text-sm text-slate-600">
                No sandbox accounts saved.
              </div>
            )}
          </div>
        </section>
      </section>
    </main>
  );
}
