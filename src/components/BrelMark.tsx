interface BrelMarkProps {
  size?: number;
  className?: string;
}

interface BrelWordmarkProps {
  height?: number;
  color?: string;
  className?: string;
}

/**
 * Audited geometric `br` app icon tile (#0F5132 with #FAF8F4 monogram).
 */
export function BrelMark({ size = 28, className }: BrelMarkProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 256 256"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <rect width="256" height="256" rx="56" fill="#0F5132" />
      <g fill="#FAF8F4" transform="translate(43.4 60.3) scale(0.94)">
        <path
          fillRule="evenodd"
          d="M0.0 0.0 H24.0 V50.7 A50.0 50.0 0 1 1 24.0 137.3 V142.0 H0.0 Z M50.0 65.5 A26.0 28.5 0 1 0 50.0 122.5 A26.0 28.5 0 1 0 50.0 65.5 Z"
        />
        <path d="M120.0 46.0 H144.0 V58.7 A38.0 38.0 0 0 1 174.0 44.0 H180.0 V67.0 H161.0 A17.0 17.0 0 0 0 144.0 84.0 V142.0 H120.0 Z" />
      </g>
    </svg>
  );
}

/**
 * Audited geometric outlined lowercase `brel` wordmark (384×184).
 */
export function BrelWordmark({ height = 24, color = '#171614', className }: BrelWordmarkProps) {
  const width = Math.round(height * (384 / 184));
  return (
    <svg
      width={width}
      height={height}
      viewBox="0 0 384 184"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      role="img"
      aria-label="brel"
      style={{ flexShrink: 0, display: 'block' }}
    >
      <g fill={color}>
        <path
          fillRule="evenodd"
          d="M29.5 20.0 H53.5 V70.7 A50.0 50.0 0 1 1 53.5 157.3 V162.0 H29.5 Z M79.5 85.5 A26.0 28.5 0 1 0 79.5 142.5 A26.0 28.5 0 1 0 79.5 85.5 Z"
        />
        <path
          fillRule="evenodd"
          d="M145.5 66.0 H169.5 V78.7 A38.0 38.0 0 0 1 199.5 64.0 H205.5 V87.0 H186.5 A17.0 17.0 0 0 0 169.5 104.0 V162.0 H145.5 Z"
        />
        <path
          fillRule="evenodd"
          d="M307.8 139.0 A50.0 50.0 0 1 1 313.3 125.0 H239.1 A27.5 29.0 0 0 0 288.6 127.9 Z M238.1 106.0 H290.9 A27.5 29.0 0 0 0 238.1 106.0 Z"
        />
        <path fillRule="evenodd" d="M330.5 20.0 H354.5 V162.0 H330.5 Z" />
      </g>
    </svg>
  );
}
