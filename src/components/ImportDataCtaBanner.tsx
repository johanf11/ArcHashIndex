"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Check, Copy, Download, ExternalLink, Lock } from "lucide-react";
import { DASHBOARD_COPY, type Locale } from "@/lib/i18n";

interface ImportDataCtaBannerProps {
  siteUrl: string;
  googleSheetUrl: string;
  locale?: Locale;
}

export function ImportDataCtaBanner({
  siteUrl,
  googleSheetUrl,
  locale = "en",
}: ImportDataCtaBannerProps) {
  const [copied, setCopied] = useState(false);
  const copy = DASHBOARD_COPY[locale];

  const rawOrigin = siteUrl.replace(/\/+$/, "");
  const normalizedOrigin =
    !rawOrigin || /^https?:\/\/(www\.)?arcxbt\.net$/i.test(rawOrigin)
      ? "https://index.arcxbt.com"
      : rawOrigin;
  const csvUrl = `${normalizedOrigin}/api/v1/arc-hash-index.csv`;
  const importFormula = `=IMPORTDATA("${csvUrl}")`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(importFormula);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const input = document.createElement("input");
      input.value = importFormula;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  }

  return (
    <section
      aria-label="Free Google Sheet Feed and Pro Web Calculator"
      className="grid grid-cols-1 gap-10 border-t border-hairline pt-8 lg:grid-cols-12"
    >
      {/* Free Google Sheets CSV Feed (Calm Airy Column) */}
      <div className="flex flex-col justify-between lg:col-span-7">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              {copy.sheetTitle}
            </h2>
            <span className="rounded-full border border-hairline bg-surface px-2.5 py-0.5 font-mono text-[11px] font-medium text-muted">
              Public · 22 Columns
            </span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted">
            {copy.sheetDescPrefix}{" "}
            <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-xs text-ink">
              xbt_blake2b
            </code>{" "}
            {copy.sheetDescSuffix}
          </p>

          <div className="mt-4 flex items-center gap-2 rounded-xl border border-hairline bg-surface px-3.5 py-2.5">
            <code
              id="importdata-formula-text"
              className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink"
            >
              {importFormula}
            </code>
            <button
              id="copy-importdata-btn"
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-3 py-1 font-mono text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-status-healthy" aria-hidden="true" />
                  <span className="text-status-healthy">Copied</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Copy</span>
                </>
              )}
            </button>
          </div>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <a
            id="open-google-sheet-link"
            href={googleSheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-full bg-baton px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
          >
            <span>{copy.sheetOpen}</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <a
            id="download-xbt-csv-link"
            href="/api/v1/arc-hash-index.csv"
            className="inline-flex items-center gap-1.5 rounded-full border border-hairline bg-surface-elevated px-4 py-2 text-xs font-medium text-ink transition-colors hover:border-hairline-strong hover:bg-surface"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{copy.sheetDownload}</span>
          </a>
        </div>
      </div>

      {/* Pro Web Calculator (Calm Airy Column) */}
      <div className="flex flex-col justify-between lg:col-span-5 lg:border-l lg:border-hairline lg:pl-10">
        <div>
          <div className="flex items-center gap-2.5">
            <h2 className="text-base font-semibold tracking-[-0.015em] text-ink">
              {copy.proTitle}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full border border-baton/30 bg-baton/10 px-2.5 py-0.5 text-[11px] font-semibold text-baton">
              <Lock className="h-3 w-3" aria-hidden="true" />
              {copy.proBadge}
            </span>
          </div>
          <p className="mt-2 text-sm leading-relaxed text-muted">{copy.proDesc}</p>
          <ul className="mt-4 space-y-2 text-xs text-muted">
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-baton" aria-hidden="true" />
              <span>{copy.proBullet1}</span>
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-baton" aria-hidden="true" />
              <span>{copy.proBullet2}</span>
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-baton" aria-hidden="true" />
              <span>{copy.proBullet3}</span>
            </li>
          </ul>
        </div>

        <div className="mt-5">
          <Link
            id="open-pro-calculator-link"
            href="/calculator"
            className="inline-flex items-center gap-1.5 rounded-full bg-ink px-4 py-2 text-xs font-semibold text-canvas transition-colors hover:bg-baton hover:text-white"
          >
            <span>{copy.proLaunch}</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
