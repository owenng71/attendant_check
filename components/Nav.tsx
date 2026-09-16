import Link from "next/link";

export function Nav() {
  const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";

  return (
    <nav className="mx-auto mb-4 flex max-w-3xl items-center justify-between rounded-2xl bg-white px-4 py-3 shadow-sm">
      <Link href="/" className="font-bold text-slate-950">Startup QR Scanner</Link>
      <div className="flex gap-2 text-sm">
        <Link className="rounded-xl px-3 py-2 text-slate-700 hover:bg-slate-100" href="/scan">Scan</Link>
        {!isHostedVariant ? (
          <Link className="rounded-xl px-3 py-2 text-slate-700 hover:bg-slate-100" href="/add">Add</Link>
        ) : null}
      </div>
    </nav>
  );
}
