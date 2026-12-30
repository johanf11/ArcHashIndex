"use client";

import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";

interface KpiInfoTooltipProps {
  label: string;
  title?: string;
  definition: string;
  formula: string;
  actionHref?: string;
  actionLabel?: string;
  /** Desktop horizontal alignment to prevent viewport edge clipping on outer cards. */
  desktopAlign?: "left" | "right" | "center";
}

export function KpiInfoTooltip({
  label,
  title,
  definition,
  formula,
  actionHref,
  actionLabel,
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
    desktopAlign === "center"
      ? "left-1/2 -translate-x-1/2"
      : desktopAlign === "left"
        ? "left-0"
        : "right-0";

  return (
    <div
      ref={containerRef}
      className={`relative inline-flex shrink-0 items-center ${isOpen ? "z-50" : "z-10"}`}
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
          className={`pointer-events-auto absolute top-full z-[9999] mt-2 w-[280px] max-w-[calc(100vw-2rem)] whitespace-normal break-words rounded-lg border border-[#E2DFD7] bg-[#FFFFFF] p-3.5 text-left text-[#14171A] shadow-lg [[data-theme=dark]_&]:border-[#252932] [[data-theme=dark]_&]:bg-[#181B20] [[data-theme=dark]_&]:text-[#F3F4F6] ${positionClass}`}
        >
          {title && (
            <p className="mb-1 whitespace-normal break-words font-sans text-[12px] font-semibold tracking-normal text-[#14171A] normal-case [[data-theme=dark]_&]:text-[#F3F4F6]">
              {title}
            </p>
          )}
          <p className="whitespace-normal break-words font-sans text-[12px] leading-relaxed font-normal tracking-normal text-[#14171A] normal-case [[data-theme=dark]_&]:text-[#F3F4F6]">
            {definition}
          </p>
          <div className="mt-2.5 whitespace-normal break-words rounded-lg border border-[#E2DFD7] bg-[#F1EFEA] px-2.5 py-1.5 font-mono text-[11px] leading-snug tracking-normal text-[#4B5563] normal-case [[data-theme=dark]_&]:border-[#252932] [[data-theme=dark]_&]:bg-[#14161A] [[data-theme=dark]_&]:text-[#9CA3AF]">
            {formula}
          </div>
          {actionHref && actionLabel && (
            <Link
              href={actionHref}
              className="mt-2.5 inline-flex items-center font-sans text-[11px] font-semibold text-[#FF5700] transition-colors hover:text-[#E04D00] hover:underline"
            >
              {actionLabel}
            </Link>
          )}
        </div>
      )}
    </div>
  );
}
