interface BrelMarkProps {
  size?: number;
  className?: string;
}

/**
 * Geometric Brel "b" monogram in Obsidian (#141413) with a crisp white stem/loop
 * and a restrained Revenue Emerald (#10B981) dot.
 */
export function BrelMark({ size = 28, className }: BrelMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="64" height="64" rx="16" fill="#141413" />
      <rect x="19" y="13" width="8.5" height="38" rx="4.25" fill="#FAF9F6" />
      <circle cx="34.5" cy="39.5" r="11.5" stroke="#FAF9F6" strokeWidth="7.5" />
      <circle cx="47.5" cy="18.5" r="4.25" fill="#10B981" />
    </svg>
  );
}
