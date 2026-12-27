"use client";

import Link from "next/link";
import { useState } from "react";
import { ArrowRight, Check, Copy, Download, ExternalLink, Lock } from "lucide-react";

interface ImportDataCtaBannerProps {
  siteUrl: string;
  googleSheetUrl: string;
}

export function ImportDataCtaBanner({ siteUrl, googleSheetUrl }: ImportDataCtaBannerProps) {
  const [copied, setCopied] = useState(false);

  const normalizedOrigin = siteUrl.replace(/\/+$/, "");
  const csvUrl = `${normalizedOrigin}/api/v1/arc-hash-index.csv`;
  const importFormula = `=IMPORTDATA("${csvUrl}")`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(importFormula);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      // Fallback for non-HTTPS clipboard environments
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
      aria-label="Free Google Sheet Feed and Upcoming Pro Web Calculator"
      className="grid grid-cols-1 gap-4 lg:grid-cols-12"
    >
      {/* Free Google Sheets CSV Feed */}
      <div className="panel flex flex-col justify-between p-5 lg:col-span-7">
        <div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-ink">
              Free Google Sheets Live CSV Feed
            </h2>
            <span className="font-mono text-[11px] text-ink-muted uppercase">
              Public · 22 Columns
            </span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            Pull delayed <code className="font-mono text-xs text-ink">xbt_blake2b</code> survey
            observations straight into your own spreadsheet model using the formula below.
          </p>

          <div className="panel-subtle mt-4 flex items-center gap-2 px-3 py-2">
            <code
              id="importdata-formula-text"
              className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-amber"
            >
              {importFormula}
            </code>
            <button
              id="copy-importdata-btn"
              type="button"
              onClick={handleCopy}
              className="inline-flex shrink-0 items-center gap-1.5 rounded border border-hairline-strong bg-surface-elevated px-2.5 py-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:border-amber/60 hover:text-amber"
            >
              {copied ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#34d399]" aria-hidden="true" />
                  <span>Copied</span>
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

        <div className="mt-4 flex flex-wrap items-center gap-3">
          <a
            id="open-google-sheet-link"
            href={googleSheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 rounded-md bg-amber px-3.5 py-2 text-xs font-semibold text-[#0b0e11] transition-opacity hover:opacity-90"
          >
            <span>Open Free Google Sheet</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
          <a
            id="download-xbt-csv-link"
            href="/api/v1/arc-hash-index.csv"
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline-strong px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-ink-muted hover:text-ink"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Download Raw CSV</span>
          </a>
        </div>
      </div>

      {/* Upcoming Pro Web Calculator */}
      <div className="panel flex flex-col justify-between p-5 lg:col-span-5">
        <div>
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold tracking-tight text-ink">
              Pro Web Calculator
            </h2>
            <span className="inline-flex items-center gap-1 rounded border border-amber/40 bg-amber/10 px-2 py-0.5 font-mono text-[10px] font-semibold tracking-[0.08em] text-amber uppercase">
              <Lock className="h-3 w-3" aria-hidden="true" />
              Wallet-Gated
            </span>
          </div>
          <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary">
            Real-time XBT wallet-gated arbitrage calculator powered by{" "}
            <code className="font-mono text-xs text-ink">v_pro_index_live</code> with zero delay.
          </p>
          <ul className="mt-3.5 space-y-1.5 text-xs text-ink-secondary">
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-amber" aria-hidden="true" />
              Full real-time P10–P90 distribution matrix &amp; P25 bargain scanner
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-amber" aria-hidden="true" />
              Live delivered vs. posted efficiency &amp; RPI reliability telemetry
            </li>
            <li className="flex items-center gap-2">
              <span className="h-1 w-1 rounded-full bg-amber" aria-hidden="true" />
              Interactive break-even XBT/BTC, spread %, and net daily profit engine
            </li>
          </ul>
        </div>

        <div className="mt-4 border-t border-hairline pt-3">
          <Link
            id="open-pro-calculator-link"
            href="/calculator"
            className="inline-flex items-center gap-1.5 rounded-md border border-hairline-strong bg-surface-elevated px-3.5 py-2 text-xs font-semibold text-ink transition-colors hover:border-amber/60 hover:text-amber"
          >
            <span>Launch Pro Calculator</span>
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}
