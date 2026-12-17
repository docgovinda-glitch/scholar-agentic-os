/**
 * ASK SCHOLAR logo component — reusable across all headers, navigation, and workspaces.
 *
 * Renders the crisp vector "Apex Monogram" mark (Option B):
 * - Geometric "A" apex + calligraphic nib crossbar & precision point
 * - Inherits `currentColor` for seamless monochrome contrast in both Light and Dark themes
 */

interface ScholarCoreLogoProps {
  /** Size variant: 'sm' (24px), 'md' (32px), 'lg' (48px), 'xl' (64px) */
  size?: "sm" | "md" | "lg" | "xl";
  /** Whether to include the wordmark "ASK SCHOLAR" text */
  withText?: boolean;
  /** CSS class to apply to the container */
  className?: string;
  /** Accessible label when used standalone (defaults to decorative empty string) */
  alt?: string;
}

export function ScholarCoreLogo({
  size = "md",
  withText = false,
  className = "",
  alt = "",
}: ScholarCoreLogoProps) {
  const sizes = {
    sm: { mark: 18, box: 24, text: 12, gap: 8 },
    md: { mark: 20, box: 32, text: 14, gap: 10 },
    lg: { mark: 30, box: 48, text: 16, gap: 12 },
    xl: { mark: 40, box: 64, text: 18, gap: 16 },
  };
  const { mark, text, gap } = sizes[size];

  const logoMark = (
    <div
      className="relative inline-flex items-center justify-center flex-shrink-0"
      style={{ width: `${mark}px`, height: `${mark}px` }}
      data-testid="scholar-core-animated-logo"
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={!alt ? true : undefined}
    >
      <svg
        viewBox="0 0 24 24"
        width={mark}
        height={mark}
        fill="none"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="select-none pointer-events-none"
      >
        <path d="M5.5 19L12 4.5L18.5 19" />
        <path d="M9 13.5C10.5 12 13.5 12 15 13.5" />
        <circle cx="12" cy="17.5" r="1.45" fill="currentColor" stroke="none" />
      </svg>
    </div>
  );

  if (!withText) {
    return <div className={`inline-flex items-center justify-center ${className}`}>{logoMark}</div>;
  }

  return (
    <div className={`inline-flex items-center ${className}`} style={{ gap: `${gap}px` }}>
      {logoMark}
      <div className="flex flex-col leading-tight select-none">
        <span
          className="font-bold tracking-tight text-[color:var(--text-primary)]"
          style={{ fontSize: `${text}px` }}
        >
          ASK SCHOLAR
        </span>
        <span
          className="font-semibold text-[color:var(--text-secondary)]"
          style={{ fontSize: `${text * 0.75}px` }}
        >
          WORKSPACE
        </span>
      </div>
    </div>
  );
}

export default ScholarCoreLogo;
