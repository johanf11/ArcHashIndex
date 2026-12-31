"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Moon, Settings, Sun, Wallet } from "lucide-react";
import { ArcLogo } from "@/components/ArcLogo";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";

interface TopNavHeaderProps {
  locale: Locale;
  onLocaleChange: (next: Locale) => void;
  sectionLabel?: string;
  showBackToIndex?: boolean;
  showProButton?: boolean;
  isProActive?: boolean;
  onLockSession?: () => void;
  walletBalanceUsd?: number | null;
  walletLabel?: string;
  walletBadgeCount?: number;
  onOpenWallet?: () => void;
}

const LOCALES: readonly { code: Locale; label: string }[] = [
  { code: "en", label: "EN" },
  { code: "es", label: "ES" },
  { code: "fr", label: "FR" },
];

export function TopNavHeader({
  locale,
  onLocaleChange,
  sectionLabel,
  showBackToIndex = false,
  showProButton = true,
  isProActive = false,
  onLockSession,
  walletBalanceUsd = null,
  walletLabel,
  walletBadgeCount = 0,
  onOpenWallet,
}: TopNavHeaderProps) {
  const [darkMode, setDarkMode] = useState(false);
  const [langOpen, setLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const copy = DASHBOARD_COPY[locale];

  useEffect(() => {
    try {
      const savedTheme = window.localStorage.getItem("arcxbt-theme");
      const isDark = savedTheme === "dark";
      setDarkMode(isDark);
      document.documentElement.setAttribute("data-theme", isDark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, []);

  useEffect(() => {
    if (!langOpen) return;
    function handleOutside(event: MouseEvent | TouchEvent) {
      if (langRef.current && !langRef.current.contains(event.target as Node)) {
        setLangOpen(false);
      }
    }
    function handleEsc(event: KeyboardEvent) {
      if (event.key === "Escape") setLangOpen(false);
    }
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("touchstart", handleOutside, { passive: true });
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("touchstart", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [langOpen]);

  function toggleTheme() {
    const nextDark = !darkMode;
    setDarkMode(nextDark);
    const theme = nextDark ? "dark" : "light";
    document.documentElement.setAttribute("data-theme", theme);
    try {
      window.localStorage.setItem("arcxbt-theme", theme);
    } catch {
      // ignore
    }
  }

  return (
    <header className="border-b border-hairline bg-canvas/90 backdrop-blur-sm">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-4 px-4 py-3.5 sm:px-6 lg:px-8">
        {/* Left: ArcXBT Logo + Section Label + Optional Back Link */}
        <div className="flex items-center gap-3">
          <Link href="/" className="focus:outline-none">
            <ArcLogo variant="auto" />
          </Link>
          <span className="hidden h-4 w-px bg-hairline sm:inline-block" aria-hidden="true" />
          <span className="hidden text-sm font-medium text-muted sm:inline-block">
            {sectionLabel ?? copy.navHashIndex}
          </span>
          {showBackToIndex && (
            <Link
              href="/"
              className="hidden items-center gap-1 rounded-full border border-hairline bg-surface-elevated px-2.5 py-1 text-xs font-medium text-muted transition-colors hover:border-hairline-strong hover:text-ink md:inline-flex"
            >
              <span>← {copy.navHashIndex}</span>
            </Link>
          )}
        </div>

        {/* Right: Pool Dashboard, Docs, Pro Status/Button, Theme toggle, Gear EN/ES/FR */}
        <nav aria-label="Primary navigation" className="flex items-center gap-2 sm:gap-3.5">
          <a
            href="https://pool.arcxbt.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden text-sm font-medium text-muted transition-colors hover:text-ink md:inline-block"
          >
            {copy.navPoolDashboard}
          </a>
          <a
            href="https://www.arcxbt.com/docs"
            target="_blank"
            rel="noopener noreferrer"
            className="hidden text-sm font-medium text-muted transition-colors hover:text-ink sm:inline-block"
          >
            {copy.navDocs}
          </a>

          {onOpenWallet && (
            <button
              id="header-wallet-btn"
              type="button"
              onClick={onOpenWallet}
              aria-label="Open TideHash Order Checkout Drawer"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-ink transition-colors hover:border-baton hover:text-baton focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30"
            >
              <Wallet className="h-3.5 w-3.5 shrink-0 text-baton" aria-hidden="true" />
              <span className="font-mono text-[11px] font-semibold tabular-nums">
                {walletLabel
                  ? walletLabel
                  : walletBalanceUsd !== null && Number.isFinite(walletBalanceUsd)
                    ? `$${walletBalanceUsd.toLocaleString("en-US", {
                        minimumFractionDigits: 2,
                        maximumFractionDigits: 2,
                      })}`
                    : "Checkout"}
              </span>
              {walletBadgeCount > 0 && (
                <span className="font-mono text-[10px] font-semibold text-baton tabular-nums">
                  ({walletBadgeCount})
                </span>
              )}
            </button>
          )}

          {isProActive && (
            <span className="hidden items-center gap-1.5 text-xs font-medium whitespace-nowrap text-status-healthy sm:inline-flex">
              <span className="h-1.5 w-1.5 rounded-full bg-status-healthy" aria-hidden="true" />
              <span>Pro Active</span>
            </span>
          )}

          {onLockSession && (
            <button
              id="header-lock-session-btn"
              type="button"
              onClick={onLockSession}
              className="inline-flex items-center rounded-full border border-hairline bg-surface-elevated px-3.5 py-1.5 text-xs font-medium text-ink transition-colors hover:border-hairline-strong hover:bg-surface focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30"
            >
              Lock Session
            </button>
          )}

          {showProButton && (
            <Link
              href="/calculator"
              className="inline-flex items-center rounded-full bg-baton px-4 py-1.5 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-baton-hover focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/40"
            >
              {copy.navProCalculator}
            </Link>
          )}

          <button
            id="theme-toggle-btn"
            type="button"
            onClick={toggleTheme}
            aria-label={darkMode ? "Switch to light mode" : "Switch to dark mode"}
            title={darkMode ? "Light mode" : "Carbon dark mode"}
            className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-hairline bg-surface-elevated text-muted transition-colors hover:border-hairline-strong hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30"
          >
            {darkMode ? (
              <Sun className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Moon className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>

          {/* Gear-icon EN / ES / FR language switcher */}
          <div ref={langRef} className="relative">
            <button
              id="language-switcher-btn"
              type="button"
              onClick={() => setLangOpen((prev) => !prev)}
              aria-expanded={langOpen}
              aria-label="Select language"
              className="inline-flex h-8 items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-2.5 text-xs font-medium text-ink transition-colors hover:border-hairline-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30"
            >
              <Settings className="h-3.5 w-3.5 text-muted" aria-hidden="true" />
              <span className="font-mono text-[11px] font-semibold uppercase">{locale}</span>
            </button>

            {langOpen && (
              <div
                role="menu"
                aria-label="Language options"
                className="absolute right-0 top-full z-50 mt-2 w-24 rounded-xl border border-hairline bg-surface-elevated p-1 shadow-lg"
              >
                {LOCALES.map((item) => (
                  <button
                    key={item.code}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onLocaleChange(item.code);
                      setLangOpen(false);
                    }}
                    className={`flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 font-mono text-xs font-medium transition-colors ${
                      locale === item.code
                        ? "bg-baton/10 text-baton"
                        : "text-ink hover:bg-surface"
                    }`}
                  >
                    <span>{item.label}</span>
                    {locale === item.code && (
                      <span className="h-1.5 w-1.5 rounded-full bg-baton" aria-hidden="true" />
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </nav>
      </div>
    </header>
  );
}
