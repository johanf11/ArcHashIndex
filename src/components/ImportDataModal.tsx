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
      className="fixed inset-0 z-50 flex items-center justify-center bg-charcoal/60 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="panel w-full max-w-xl p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-2.5">
            <FileSpreadsheet className="h-5 w-5 text-baton" aria-hidden="true" />
            <div>
              <h2 id="importdata-modal-title" className="text-base font-semibold text-ink">
                Free Google Sheets CSV Feed
              </h2>
              <p className="mt-0.5 text-xs text-muted">
                22-column delayed{" "}
                <code className="rounded bg-surface px-1 py-0.5 font-mono text-[11px] text-ink">
                  xbt_blake2b
                </code>{" "}
                feed for spreadsheet arbitrage models
              </p>
            </div>
          </div>

          <button
            id="close-importdata-modal-btn"
            type="button"
            onClick={onClose}
            aria-label="Close Google Sheet modal"
            className="rounded-lg border border-hairline p-1.5 text-muted transition-colors hover:border-hairline-strong hover:text-ink"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <p className="mt-4 text-xs leading-relaxed text-muted">
          Paste the formula below into cell{" "}
          <code className="rounded bg-surface px-1.5 py-0.5 font-mono text-ink">A1</code> of any
          Google Sheet to stream delayed clearing rates, spot ratios, difficulty, and break-even
          columns automatically.
        </p>

        <div className="panel-subtle mt-3 flex items-center gap-2 px-3 py-2.5">
          <code
            id="modal-importdata-formula"
            className="min-w-0 flex-1 overflow-x-auto whitespace-nowrap font-mono text-xs font-medium text-ink"
          >
            {formula}
          </code>
          <button
            id="modal-copy-importdata-btn"
            type="button"
            onClick={handleCopy}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-2.5 py-1.5 font-mono text-[11px] font-medium text-ink transition-colors hover:border-baton hover:text-baton"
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

        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <a
              href={googleSheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 rounded-lg bg-baton px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-baton-hover"
            >
              <span>Open Free Google Sheet</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </a>
            <a
              href="/api/v1/arc-hash-index.csv"
              className="inline-flex items-center gap-1.5 rounded-lg border border-hairline bg-surface-elevated px-4 py-2 text-xs font-medium text-ink transition-colors hover:border-hairline-strong hover:bg-surface"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Download CSV</span>
            </a>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="font-mono text-xs font-medium text-muted transition-colors hover:text-ink"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
