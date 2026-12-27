"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Download, ExternalLink, FileSpreadsheet, X } from "lucide-react";

interface ImportDataModalProps {
  open: boolean;
  onClose: () => void;
  siteUrl: string;
  googleSheetUrl: string;
}

export function ImportDataModal({
  open,
  onClose,
  siteUrl,
  googleSheetUrl,
}: ImportDataModalProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) {
    return null;
  }

  const csvUrl = `${siteUrl.replace(/\/+$/, "")}/api/v1/arc-hash-index.csv`;
  const formula = `=IMPORTDATA("${csvUrl}")`;

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(formula);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      const input = document.createElement("input");
      input.value = formula;
      document.body.appendChild(input);
      input.select();
      document.execCommand("copy");
      document.body.removeChild(input);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    }
  }

  return (
    <div
      id="importdata-modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-labelledby="importdata-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="panel w-full max-w-xl p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-amber" aria-hidden="true" />
            <div>
              <h2 id="importdata-modal-title" className="text-base font-semibold text-ink">
                Free Google Sheets CSV Feed
              </h2>
              <p className="mt-0.5 text-xs text-ink-muted">
                19-column delayed <code className="font-mono text-ink-secondary">xbt_blake2b</code>{" "}
                feed for spreadsheet arbitrage models
              </p>
            </div>
          </div>

          <button
            id="close-importdata-modal-btn"
            type="button"
            onClick={onClose}
            aria-label="Close Google Sheet modal"
            className="rounded border border-hairline p-1.5 text-ink-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-ink-secondary">
          Paste the formula below into cell <code className="font-mono text-ink">A1</code> of any
          Google Sheet to stream delayed clearing rates, spot ratios, difficulty, and break-even
          columns automatically.
        </p>

        <div className="panel-subtle mt-3 flex items-center gap-2 px-3 py-2.5">
          <code
            id="modal-importdata-formula"
            className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs text-amber"
          >
            {formula}
          </code>
          <button
            id="modal-copy-importdata-btn"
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

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={googleSheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-md bg-amber px-3.5 py-2 text-xs font-semibold text-[#0b0e11] transition-opacity hover:opacity-90"
            >
              <span>Open Free Google Sheet</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <a
              href="/api/v1/arc-hash-index.csv"
              className="inline-flex items-center gap-1.5 rounded-md border border-hairline-strong px-3.5 py-2 text-xs font-medium text-ink-secondary transition-colors hover:border-ink-muted hover:text-ink"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download CSV</span>
            </a>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="font-mono text-xs text-ink-muted hover:text-ink"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
