"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";
const isLiveMode = process.env.NEXT_PUBLIC_ATTENDANCE_MODE === "live";

const links = [
  { href: "/scan", label: "Scan" },
  ...(isHostedVariant ? [] : [{ href: "/add", label: "Accounts" }])
];

export function Nav() {
  const pathname = usePathname();

  return (
    <nav className="mx-auto mb-4 flex max-w-3xl items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 shadow-sm dark:border-slate-800 dark:bg-slate-900">
      <Link href="/scan" className="flex items-center gap-2 font-bold">
        <span>QR Attendance</span>
        <span
          title={isLiveMode ? "Scans submit real attendance" : "Test mode: scans do not submit attendance"}
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${
            isLiveMode
              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-900/50 dark:text-emerald-300"
              : "bg-amber-100 text-amber-800 dark:bg-amber-900/50 dark:text-amber-300"
          }`}
        >
          {isLiveMode ? "Live" : "Test mode"}
        </span>
      </Link>
      {links.length > 1 ? (
        <div className="flex gap-1 text-sm">
          {links.map((link) => {
            const active = pathname === link.href;
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? "page" : undefined}
                className={`rounded-xl px-3 py-2 font-medium transition ${
                  active
                    ? "bg-blue-600 text-white"
                    : "text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {link.label}
              </Link>
            );
          })}
        </div>
      ) : null}
    </nav>
  );
}
