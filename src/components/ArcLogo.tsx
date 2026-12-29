interface ArcLogoProps {
  variant?: "auto" | "dark" | "light";
  className?: string;
}

/**
 * Official ArcXBT horizontal wordmark lockup (DESIGN.md v2.0 Section 5):
 * 180-degree half-arch stroke terminating in a Baton Orange (#FF5700) node dot,
 * thin vertical divider rule, and ArcXBT wordmark.
 */
export function ArcLogo({ variant = "auto", className = "" }: ArcLogoProps) {
  const arcTextClass =
    variant === "dark"
      ? "text-white"
      : variant === "light"
        ? "text-charcoal"
        : "text-ink";
  const dividerClass =
    variant === "dark"
      ? "bg-white/20"
      : variant === "light"
        ? "bg-cloud-border"
        : "bg-hairline";

  return (
    <span className={`inline-flex items-center gap-2.5 select-none ${className}`}>
      <svg
        viewBox="0 0 120 80"
        className={`h-5 w-7 shrink-0 ${arcTextClass}`}
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
        <path
          d="M16 62 A34 34 0 0 1 78 42"
          stroke="currentColor"
          strokeWidth="10"
          strokeLinecap="round"
        />
        <circle cx="88" cy="60" r="10" fill="#FF5700" />
      </svg>
      <span className={`h-4 w-px ${dividerClass}`} aria-hidden="true" />
      <span className="text-base font-bold tracking-[-0.025em] leading-none">
        <span className={arcTextClass}>Arc</span>
        <span className="text-baton">XBT</span>
      </span>
    </span>
  );
}
