import { useMemo, useState } from 'react';
import { Check, Download } from 'lucide-react';
import { encode } from 'uqr';
import type { QrStyleConfig } from '../api.js';

const QR_SWATCHES = [
  { label: 'Charcoal', hex: '#141413' },
  { label: 'Espresso', hex: '#3B2417' },
  { label: 'Forest', hex: '#0F5132' },
  { label: 'Navy', hex: '#1E3A5F' },
  { label: 'Yellow', hex: '#EAB308' },
];

export const DEFAULT_QR_STYLE: QrStyleConfig = {
  fgColor: '#141413',
  bgColor: '#FFFFFF',
  logoMode: 'initials',
  logoText: 'br',
  layout: 'card',
  brandTitle: 'Brel',
  caption: 'Scan to shop',
};

function relLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return 0;
  const rgb = [0, 2, 4].map((i) => {
    const c = parseInt(clean.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rgb[0]! + 0.7152 * rgb[1]! + 0.0722 * rgb[2]!;
}

export function getContrastRatio(fg: string, bg = '#FFFFFF'): number {
  const l1 = Math.max(relLuminance(fg), relLuminance(bg));
  const l2 = Math.min(relLuminance(fg), relLuminance(bg));
  return (l1 + 0.05) / (l2 + 0.05);
}

function escapeXml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function buildBrandedQrSvg(url: string, style: QrStyleConfig): string {
  const qr = encode(url, {
    ecc: style.logoMode === 'initials' ? 'H' : 'M',
    border: 2,
  });
  const count = qr.size;
  const cell = 10;
  const total = count * cell;
  const centerStart = Math.floor(count * 0.38);
  const centerEnd = Math.ceil(count * 0.62);
  let rects = '';

  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (style.logoMode === 'initials' && r >= centerStart && r < centerEnd && c >= centerStart && c < centerEnd) {
        continue;
      }
      if (qr.data[r]?.[c]) {
        rects += `<rect x="${c * cell}" y="${r * cell}" width="${cell}" height="${cell}" rx="1.5" fill="${style.fgColor}" />`;
      }
    }
  }

  let badge = '';
  if (style.logoMode === 'initials' && style.logoText.trim()) {
    const bx = centerStart * cell;
    const bw = (centerEnd - centerStart) * cell;
    const fontSize = Math.round(bw * 0.42);
    badge = `
      <rect x="${bx}" y="${bx}" width="${bw}" height="${bw}" rx="${Math.round(bw * 0.22)}" fill="${style.bgColor}" stroke="${style.fgColor}" stroke-width="4" />
      <text x="${total / 2}" y="${total / 2 + fontSize * 0.34}" text-anchor="middle" font-family="Plus Jakarta Sans, sans-serif" font-weight="700" font-size="${fontSize}" fill="${style.fgColor}">${escapeXml(style.logoText.trim().slice(0, 3))}</text>
    `;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" width="184" height="184" style="display:block;width:100%;max-width:184px;height:auto;" role="img" aria-label="QR code">
    <rect width="${total}" height="${total}" fill="${style.bgColor}" />
    ${rects}
    ${badge}
  </svg>`;
}

function downloadBlob(blob: Blob, filename: string) {
  const objUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objUrl;
  a.download = filename;
  a.click();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
}

interface QrStudioPanelProps {
  compact?: boolean;
  qrUrl: string;
  displayLink: string;
  slug: string;
  value: QrStyleConfig;
  onChange: (next: QrStyleConfig) => void;
  onSave?: (style: QrStyleConfig) => Promise<void> | void;
  saving?: boolean;
  onToast: (msg: string) => void;
}

export function QrStudioPanel({
  compact = false,
  qrUrl,
  displayLink,
  slug,
  value,
  onChange,
  onSave,
  saving,
  onToast,
}: QrStudioPanelProps) {
  const [downloading, setDownloading] = useState(false);

  const svgMarkup = useMemo(() => buildBrandedQrSvg(qrUrl, value), [qrUrl, value]);
  const ratio = getContrastRatio(value.fgColor, value.bgColor);
  const lowContrast = ratio < 3.0;

  function handleDownloadSvg() {
    const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
    downloadBlob(blob, `brel-${slug}-qr.svg`);
    onToast(`Downloaded print SVG for ${slug}`);
  }

  function handleDownloadPng() {
    setDownloading(true);
    try {
      const img = new Image();
      const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
      const blobUrl = URL.createObjectURL(svgBlob);
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = 1200;
        canvas.height = 1200;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = value.bgColor;
          ctx.fillRect(0, 0, 1200, 1200);
          ctx.drawImage(img, 0, 0, 1200, 1200);
          canvas.toBlob((png) => {
            if (png) {
              downloadBlob(png, `brel-${slug}-qr.png`);
              onToast(`Downloaded high-res PNG for ${slug}`);
            }
            URL.revokeObjectURL(blobUrl);
            setDownloading(false);
          }, 'image/png');
        } else {
          URL.revokeObjectURL(blobUrl);
          setDownloading(false);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(blobUrl);
        setDownloading(false);
        onToast('Could not generate PNG');
      };
      img.src = blobUrl;
    } catch {
      setDownloading(false);
      onToast('Could not generate PNG');
    }
  }

  return (
    <div className={`qr-studio-layout${compact ? ' compact' : ''}`}>
      <div className="qr-controls">
        <div className="field-group">
          <span className="field-label">Ink color</span>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            {QR_SWATCHES.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                aria-label={sw.label}
                title={sw.label}
                data-qr-swatch={sw.hex}
                className={`color-swatch ${value.fgColor.toUpperCase() === sw.hex ? 'active' : ''}`}
                style={{ background: sw.hex }}
                onClick={() => onChange({ ...value, fgColor: sw.hex })}
              />
            ))}
          </div>
        </div>

        {lowContrast ? (
          <div id="qr-contrast-warning" className="alert-amber">
            <span>
              <strong>Hard to scan:</strong> Too faint on white paper ({ratio.toFixed(1)}:1 contrast).
            </span>
            <button
              id="qr-fix-contrast-btn"
              type="button"
              className="btn btn-primary btn-sm"
              onClick={() => onChange({ ...value, fgColor: '#0F5132' })}
            >
              Fix Contrast
            </button>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: 'var(--emerald-ink)', fontWeight: 600 }}>
            Print-safe contrast: {ratio.toFixed(1)}:1 — scans cleanly on paper and screens.
          </div>
        )}

        <div className="qr-toggle-grid">
          <div className="field-group">
            <span className="field-label">Center badge</span>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${value.logoMode === 'none' ? 'active' : ''}`}
                onClick={() => onChange({ ...value, logoMode: 'none' })}
              >
                None
              </button>
              <button
                type="button"
                className={`seg-btn ${value.logoMode === 'initials' ? 'active' : ''}`}
                onClick={() => onChange({ ...value, logoMode: 'initials' })}
              >
                Initials
              </button>
            </div>
          </div>

          <div className="field-group">
            <span className="field-label">Layout</span>
            <div className="segmented">
              <button
                type="button"
                className={`seg-btn ${value.layout === 'plain' ? 'active' : ''}`}
                onClick={() => onChange({ ...value, layout: 'plain' })}
              >
                Plain QR
              </button>
              <button
                type="button"
                className={`seg-btn ${value.layout === 'card' ? 'active' : ''}`}
                onClick={() => onChange({ ...value, layout: 'card' })}
              >
                Print Card
              </button>
            </div>
          </div>
        </div>

        {(value.logoMode === 'initials' || value.layout === 'card') && (
          <div
            style={{
              display: 'grid',
              gridTemplateColumns:
                value.logoMode === 'initials' && value.layout === 'card'
                  ? '100px minmax(0, 1fr)'
                  : 'minmax(0, 1fr)',
              gap: 10,
            }}
          >
            {value.logoMode === 'initials' && (
              <div className="field-group">
                <label className="field-label" htmlFor={`qr-initials-${slug}`}>Badge letters</label>
                <input
                  id={`qr-initials-${slug}`}
                  className="input mono"
                  maxLength={3}
                  value={value.logoText}
                  onChange={(e) => onChange({ ...value, logoText: e.target.value })}
                  placeholder="br"
                />
              </div>
            )}

            {value.layout === 'card' && (
              <div className="field-group">
                <label className="field-label" htmlFor={`qr-brand-${slug}`}>Brand name</label>
                <input
                  id={`qr-brand-${slug}`}
                  className="input"
                  maxLength={48}
                  value={value.brandTitle}
                  onChange={(e) => onChange({ ...value, brandTitle: e.target.value })}
                  placeholder="Your Brand"
                />
              </div>
            )}
          </div>
        )}

        {value.layout === 'card' && (
          <div className="field-group">
            <label className="field-label" htmlFor={`qr-caption-${slug}`}>Card caption</label>
            <input
              id={`qr-caption-${slug}`}
              className="input"
              maxLength={80}
              value={value.caption}
              onChange={(e) => onChange({ ...value, caption: e.target.value })}
              placeholder="Scan to shop"
            />
          </div>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {onSave && (
            <button
              id="qr-save-style-btn"
              type="button"
              className="btn btn-primary btn-sm"
              disabled={saving}
              onClick={() => void onSave(value)}
            >
              <Check size={14} /> {saving ? 'Saving…' : 'Save QR Style'}
            </button>
          )}
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadSvg}>
            <Download size={14} /> Download SVG
          </button>
          <button type="button" className="btn btn-secondary btn-sm" disabled={downloading} onClick={handleDownloadPng}>
            <Download size={14} /> {downloading ? 'Rendering…' : 'Download PNG'}
          </button>
        </div>
      </div>

      <div className="qr-preview-stage">
        {value.layout === 'card' ? (
          <div className="qr-card-frame">
            <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: 'var(--ink-muted)' }}>
              {value.brandTitle || 'Brel'}
            </div>
            <div className="qr-svg-wrap" dangerouslySetInnerHTML={{ __html: svgMarkup }} />
            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--ink)', lineHeight: 1.3 }}>
              {value.caption || 'Scan to shop'}
            </div>
            <div className="mono truncate" style={{ fontSize: 11.5, color: 'var(--ink-muted)', maxWidth: '100%' }}>
              {displayLink}
            </div>
          </div>
        ) : (
          <div
            className="qr-svg-wrap"
            style={{
              background: value.bgColor,
              padding: 16,
              borderRadius: 12,
              border: '1px solid var(--line-strong)',
            }}
            dangerouslySetInnerHTML={{ __html: svgMarkup }}
          />
        )}
        <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>Scans count separately from regular clicks.</span>
      </div>
    </div>
  );
}
