import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, ShieldAlert, Wallet } from 'lucide-react';
import { BrelMark } from '../BrelMark.js';

interface Chapter {
  num: string;
  label: string;
  title: string;
  body: string;
}

const CHAPTERS: Chapter[] = [
  {
    num: '01',
    label: 'Attribution',
    title: 'Follow every subscriber from $0 trial to month twelve.',
    body: 'Connect a Stripe Restricted Key and add one script tag. Brel tracks custom links, buy.stripe.com Payment Links, $0 trials, and every recurring invoice.paid renewal on pre-tax net revenue.',
  },
  {
    num: '02',
    label: 'Protection',
    title: 'Stop paying partners for clicks your ads already bought.',
    body: 'Organic YouTube, podcast, and X mentions pass right through even with a code only. Paid Meta or Google sessions with a leaked code, self-referrals, refunds, and disputes pause automatically before payday.',
  },
  {
    num: '03',
    label: 'Payouts & Tax',
    title: 'Export payday CSVs without handing over 5% of your payouts.',
    body: 'Once your 14-day or 30-day refund window clears, export ready-to-upload Wise, PayPal, or bank ACH CSVs plus a 2026 $2,000 1099-NEC summary at $0 Brel payout markup.',
  },
];

export function ScrollStory() {
  const [active, setActive] = useState(0);
  const [heldDecision, setHeldDecision] = useState<'hold' | 'approve'>('hold');
  const chapterRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    const els = chapterRefs.current.filter((el): el is HTMLButtonElement => Boolean(el));
    if (els.length === 0 || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            const idx = Number((entry.target as HTMLElement).dataset.idx);
            if (!Number.isNaN(idx)) setActive(idx);
          }
        }
      },
      { rootMargin: '-38% 0px -38% 0px', threshold: 0.1 },
    );
    for (const el of els) obs.observe(el);
    return () => obs.disconnect();
  }, []);

  return (
    <section id="story" className="lp-section lp-story-section">
      <div className="lp-container">
        <div className="lp-section-head" data-reveal>
          <span className="lp-eyebrow">How Brel works on Stripe</span>
          <h2 className="lp-h2">One Stripe connection. Clean numbers from click to payout.</h2>
        </div>

        {/* Mobile chapter switcher */}
        <div className="lp-story-mobile-tabs" role="tablist" aria-label="Story chapters">
          {CHAPTERS.map((ch, idx) => (
            <button
              key={ch.num}
              type="button"
              role="tab"
              aria-selected={active === idx}
              className={`lp-story-pill ${active === idx ? 'active' : ''}`}
              onClick={() => setActive(idx)}
            >
              {ch.num} {ch.label}
            </button>
          ))}
        </div>

        <div className="lp-story-grid">
          <div className="lp-story-rail">
            {CHAPTERS.map((ch, idx) => (
              <button
                key={ch.num}
                ref={(el) => {
                  chapterRefs.current[idx] = el;
                }}
                data-idx={idx}
                type="button"
                className={`lp-chapter ${active === idx ? 'active' : ''}`}
                onClick={() => setActive(idx)}
              >
                <span className="lp-chapter-meta mono">
                  {ch.num} · {ch.label}
                </span>
                <h3>{ch.title}</h3>
                <p>{ch.body}</p>
                <span className="lp-chapter-bar" aria-hidden="true" />
              </button>
            ))}
          </div>

          <div className="lp-story-sticky">
            <div className="lp-cinema">
              <div className="lp-cinema-top">
                <span className="mono lp-cinema-tag">
                  {CHAPTERS[active]!.num} / 03 · {CHAPTERS[active]!.label}
                </span>
                <span className="lp-sample-badge">Sample SaaS data</span>
              </div>

              {active === 0 && (
                <div key="ch0" className="lp-scene-fade lp-pipeline-scene">
                  <svg className="lp-pipeline-svg" viewBox="0 0 584 270" role="img" aria-label="Traffic sources flowing through Brel into verified net sales">
                    <defs>
                      <linearGradient id="lpPipeGlow" x1="0" y1="0" x2="1" y2="0">
                        <stop offset="0%" stopColor="#34D399" stopOpacity="0.25" />
                        <stop offset="50%" stopColor="#34D399" stopOpacity="0.95" />
                        <stop offset="100%" stopColor="#10B981" stopOpacity="0.55" />
                      </linearGradient>
                    </defs>

                    {/* Curves: sources -> hub */}
                    <g fill="none" stroke="rgba(214,245,227,0.12)" strokeWidth="2">
                      <path d="M168 48 C228 48, 224 135, 270 135" />
                      <path d="M168 106 C224 106, 224 135, 270 135" />
                      <path d="M168 164 C224 164, 224 135, 270 135" />
                      <path d="M168 222 C228 222, 224 135, 270 135" />
                      <path d="M330 135 C372 135, 376 92, 412 92" />
                      <path d="M330 135 C372 135, 376 178, 412 178" />
                    </g>

                    {/* Animated flow pulses */}
                    <g fill="none" stroke="url(#lpPipeGlow)" strokeWidth="2.4" strokeLinecap="round" className="lp-flow-paths">
                      <path d="M168 48 C228 48, 224 135, 270 135" />
                      <path d="M168 106 C224 106, 224 135, 270 135" />
                      <path d="M168 164 C224 164, 224 135, 270 135" />
                      <path d="M168 222 C228 222, 224 135, 270 135" />
                      <path d="M330 135 C372 135, 376 92, 412 92" />
                      <path d="M330 135 C372 135, 376 178, 412 178" />
                    </g>

                    {/* Source nodes */}
                    {[
                      { y: 26, title: 'Partner Links', sub: 'go.yourapp.com/maya' },
                      { y: 84, title: 'Promo Codes', sub: 'MAYA20 at checkout' },
                      { y: 142, title: 'Paid Ads', sub: 'Meta, Google, TikTok' },
                      { y: 200, title: 'AI & Email', sub: 'ChatGPT, Perplexity' },
                    ].map((n) => (
                      <g key={n.title} transform={`translate(10, ${n.y})`}>
                        <rect width="158" height="44" rx="10" fill="rgba(16,36,27,0.92)" stroke="rgba(214,245,227,0.16)" />
                        <text x="14" y="19" fill="#F4F7F5" fontSize="11.5" fontWeight="600" fontFamily="Plus Jakarta Sans, sans-serif">
                          {n.title}
                        </text>
                        <text x="14" y="34" fill="#6EE7B7" fontSize="9.8" fontFamily="JetBrains Mono, monospace">
                          {n.sub}
                        </text>
                      </g>
                    ))}

                    {/* Hub glow */}
                    <circle cx="300" cy="135" r="46" fill="rgba(52,211,153,0.12)" />
                    <rect x="270" y="105" width="60" height="60" rx="16" fill="#0F5132" stroke="rgba(110,231,183,0.4)" />
                    <text x="300" y="142" textAnchor="middle" fill="#FAF8F4" fontSize="22" fontWeight="700" fontFamily="Fraunces, Georgia, serif">
                      br
                    </text>

                    {/* Output nodes */}
                    <g transform="translate(412, 62)">
                      <rect width="160" height="60" rx="12" fill="rgba(16,36,27,0.95)" stroke="rgba(52,211,153,0.34)" />
                      <text x="14" y="23" fill="#9CB3A6" fontSize="10.5" fontFamily="Plus Jakarta Sans, sans-serif">
                        Net MRR &amp; Renewals
                      </text>
                      <text x="14" y="44" fill="#34D399" fontSize="13.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                        $19.80 (20% net)
                      </text>
                    </g>

                    <g transform="translate(412, 148)">
                      <rect width="160" height="60" rx="12" fill="rgba(16,36,27,0.95)" stroke="rgba(245,158,11,0.38)" />
                      <text x="14" y="23" fill="#9CB3A6" fontSize="10.5" fontFamily="Plus Jakarta Sans, sans-serif">
                        Paid-ad conflict
                      </text>
                      <text x="14" y="44" fill="#FCD34D" fontSize="12.5" fontWeight="600" fontFamily="JetBrains Mono, monospace">
                        Held before payday
                      </text>
                    </g>
                  </svg>

                  <div className="lp-pipeline-foot">
                    <div className="lp-inline-brand">
                      <BrelMark size={20} />
                      <span>Zero-code Payment Links · Stripe webhooks</span>
                    </div>
                    <span className="lp-mint-inline mono">Tax &amp; refunds deducted</span>
                  </div>
                </div>
              )}

              {active === 1 && (
                <div key="ch1" className="lp-scene-fade lp-radar-scene">
                  <div className="lp-radar-card">
                    <div className="lp-radar-pulse" aria-hidden="true" />
                    <div className="lp-radar-head">
                      <span className="lp-amber-icon">
                        <ShieldAlert size={18} />
                      </span>
                      <div>
                        <strong>Invoice in_1Q9x flagged</strong>
                        <span className="mono">Code MAYA20 · $149.00 Annual Pro net</span>
                      </div>
                      <span className="lp-amber-pill">
                        {heldDecision === 'hold' ? 'Held' : 'Approved'}
                      </span>
                    </div>

                    <div className="lp-radar-signals">
                      <div className="lp-sig-row">
                        <span>Session source</span>
                        <strong className="mono warn">Google Ad click</strong>
                      </div>
                      <div className="lp-sig-row">
                        <span>Maya link click</span>
                        <strong className="mono warn">None in 30 days</strong>
                      </div>
                      <div className="lp-sig-row">
                        <span>Commission held (20%)</span>
                        <strong className="mono">$29.80</strong>
                      </div>
                    </div>

                    <div className="lp-radar-actions">
                      <button
                        type="button"
                        className={`lp-scene-btn ${heldDecision === 'hold' ? 'primary' : ''}`}
                        onClick={() => setHeldDecision('hold')}
                      >
                        Keep hold ($29.80 saved)
                      </button>
                      <button
                        type="button"
                        className={`lp-scene-btn ${heldDecision === 'approve' ? 'primary' : ''}`}
                        onClick={() => setHeldDecision('approve')}
                      >
                        Approve anyway
                      </button>
                    </div>
                  </div>

                  <div className="lp-protected-strip">
                    <span>Cleared payout batch</span>
                    <strong className="mono">{heldDecision === 'hold' ? '$2,140.00' : '$2,169.80'}</strong>
                  </div>
                </div>
              )}

              {active === 2 && (
                <div key="ch2" className="lp-scene-fade lp-batch-scene">
                  <div className="lp-batch-card">
                    <div className="lp-radar-head">
                      <span className="lp-emerald-icon">
                        <Wallet size={18} />
                      </span>
                      <div>
                        <strong>Ready to export · 3 partners</strong>
                        <span className="mono">30-day refund hold cleared</span>
                      </div>
                      <span className="lp-mint-pill mono">Batch #12</span>
                    </div>

                    <div className="lp-compare-fees">
                      <div className="lp-fee-box good">
                        <span>Brel payout fee</span>
                        <strong className="mono">$0.00</strong>
                        <small>Export CSV free</small>
                      </div>
                      <div className="lp-fee-box bad">
                        <span>At 5% payout fee</span>
                        <strong className="mono">$107.00</strong>
                        <small>On $2,140 batch</small>
                      </div>
                    </div>

                    <div className="lp-rail-chips">
                      <span><CheckCircle2 size={14} /> Wise CSV</span>
                      <span><CheckCircle2 size={14} /> PayPal CSV</span>
                      <span><CheckCircle2 size={14} /> Bank ACH</span>
                      <span><CheckCircle2 size={14} /> 1099-NEC CSV</span>
                    </div>
                  </div>

                  <div className="lp-protected-strip">
                    <span>Total batch ready</span>
                    <strong className="mono">$2,140.00</strong>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
