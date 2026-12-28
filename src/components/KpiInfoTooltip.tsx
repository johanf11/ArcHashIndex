"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";

interface KpiInfoTooltipProps {
  label: string;
  title?: string;
  definition: string;
  formula: string;
  /** Desktop horizontal alignment to prevent viewport edge clipping on outer cards. */
  desktopAlign?: "left" | "right";
}

export function KpiInfoTooltip({
  label,
  title,
  definition,
  formula,
  desktopAlign = "right",
}: KpiInfoTooltipProps) {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [pinnedOpen, setPinnedOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const tooltipId = useId();

  const isOpen = hoverOpen || pinnedOpen;

  useEffect(() => {
    if (!isOpen) return;

    function handlePointerDown(event: MouseEvent | TouchEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setPinnedOpen(false);
        setHoverOpen(false);
      }
    }

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("touchstart", handlePointerDown, { passive: true });
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("touchstart", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  const positionClass =
    desktopAlign === "left"
      ? "right-0 lg:left-0 lg:right-auto"
      : "right-0";

  return (
    <div
      ref={containerRef}
      className="relative inline-flex shrink-0 items-center"
      onMouseEnter={() => setHoverOpen(true)}
      onMouseLeave={() => setHoverOpen(false)}
    >
      <button
        type="button"
        aria-label={`Info about ${label}`}
        aria-expanded={isOpen}
        aria-controls={tooltipId}
        onClick={() => setPinnedOpen((prev) => !prev)}
        className={`inline-flex h-5 w-5 items-center justify-center rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-baton/30 ${
          isOpen ? "text-baton" : "text-muted hover:text-baton"
        }`}
      >
        <Info className="h-3.5 w-3.5" aria-hidden="true" />
      </button>

      {isOpen && (
        <div
          id={tooltipId}
          role="tooltip"
          className={`absolute top-full z-30 mt-2 w-[280px] max-w-[calc(100vw-3rem)] rounded-lg border border-hairline bg-surface-elevated p-3 text-left shadow-[0_6px_20px_rgba(12,13,15,0.08)] ${positionClass}`}
        >
          {title && (
            <p className="mb-1 font-sans text-[12px] font-semibold text-ink normal-case tracking-normal">
              {title}
            </p>
          )}
          <p className="font-sans text-[12px] leading-relaxed font-normal text-ink normal-case tracking-normal">
            {definition}
          </p>
          <div className="mt-2.5 rounded-md border border-hairline bg-surface px-2.5 py-1.5 font-mono text-[11px] leading-snug text-muted normal-case tracking-normal break-words">
            {formula}
          </div>
        </div>
      )}
    </div>
  );
}
