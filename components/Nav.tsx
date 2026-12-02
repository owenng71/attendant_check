"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const isHostedVariant = process.env.NEXT_PUBLIC_APP_VARIANT === "hosted";
const isLiveMode = process.env.NEXT_PUBLIC_ATTENDANCE_MODE === "live";

const links = [
  { href: "/scan", label: "Scan" },
  ...(isHostedVariant ? [] : [{ href: "/add", label: "Accounts" }])
];

// The lanyard band: the one place the brand red owns a whole field.
export function Nav({ wide = false }: { wide?: boolean }) {
  const pathname = usePathname();

  return (
    <header className="sticky top-0 z-20 bg-band pt-[env(safe-area-inset-top)] text-white">
      <nav className={`mx-auto flex h-14 ${wide ? "max-w-4xl" : "max-w-xl"} items-center justify-between gap-3 px-4`}>
        <Link href="/scan" className="flex items-center gap-2.5 rounded-md text-[17px] focus-visible:outline-white font-extrabold tracking-[-0.01em]">
          <svg aria-hidden viewBox="0 0 24 24" className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth={2} strokeLinejoin="round">
            <rect x="3" y="6" width="18" height="13" rx="2.5" />
            <path d="M9 6V3.5h6V6" />
            <circle cx="8.5" cy="12" r="2" />
            <path d="M13 11h5M13 14.5h3.5" strokeLinecap="round" />
          </svg>
          Check-in
          <span
            title={isLiveMode ? "Scans submit real attendance" : "Test mode: scans do not submit attendance"}
            className="ml-1 rounded-[4px] border-[1.5px] border-white/90 px-1.5 py-[3px] font-mono text-[10px] font-bold uppercase leading-none tracking-[0.1em]"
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
                  className={`rounded-lg px-3 py-2 font-bold transition focus-visible:outline-white ${
                    active ? "bg-white text-band-deep" : "text-white/90 hover:bg-band-deep"
                  }`}
                >
                  {link.label}
                </Link>
              );
            })}
          </div>
        ) : null}
      </nav>
    </header>
  );
}
