import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Check, Copy, ExternalLink, Plus, Trash2 } from 'lucide-react';
import {
  callMcpRpc,
  createAgentKey,
  deleteAgentKey,
  fetchAgentActivity,
  toggleUndoAgentActivity,
  type AgentActivityRecord,
  type AgentKeyRecord,
  type AuthMode,
  type ShortLinkRecord,
} from '../api.js';

interface AgentsMcpViewProps {
  authMode: AuthMode;
  agentKeys: AgentKeyRecord[];
  links: ShortLinkRecord[];
  onRequireStepUp?: (reason: string, onComplete?: () => void | Promise<void>) => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

const STARTER_PROMPTS = [
  {
    label: 'How much did my links earn this month?',
    tool: 'get_engagement_summary',
    args: { interval: '30d' },
  },
  {
    label: 'Compare my top 2 links side by side',
    tool: 'compare_links',
    args: { slugs: ['bio', 'flyer-qr'], interval: '30d' },
  },
  {
    label: 'Make a new promo link for my newsletter',
    tool: 'create_link',
    args: {
      url: 'https://yourstore.com/promo',
      slug: `copilot-${Math.floor(100 + Math.random() * 900)}`,
      title: 'Newsletter Promo Link',
      source: 'newsletter',
      promo_code: 'FALL15',
    },
  },
];

const QUICK_ASK_ITEMS = [
  { label: "What's my best link?", tool: 'get_engagement_summary', args: { interval: '30d' } },
  { label: 'Latest clicks?', tool: 'get_recent_activity', args: { limit: 4 } },
  { label: 'Compare top links', tool: 'compare_links', args: { slugs: ['bio', 'youtube-new'], interval: '30d' } },
];

// Replace URLs below with approved affiliate/partner links once enrolled (Raycast, Make, n8n).
const PARTNERS = [
  {
    eyebrow: 'MACOS & MCP SPEED',
    name: 'Raycast Pro',
    desc: 'Native MCP support lets you query Brel sales and mint short links straight from your keyboard.',
    url: 'https://www.raycast.com/pro',
    primary: true,
  },
  {
    eyebrow: 'VISUAL AUTOMATIONS',
    name: 'Make',
    desc: 'Connect Brel sales events to Shopify, Slack, email, and spreadsheets with no-code workflows.',
    url: 'https://www.make.com/en/pricing',
    primary: false,
  },
  {
    eyebrow: 'AI AGENT WORKFLOWS',
    name: 'n8n Cloud',
    desc: 'Build automated AI reporting agents that read your Brel links and send daily sales summaries.',
    url: 'https://n8n.io/pricing/',
    primary: false,
  },
];

function extractMcpText(result: unknown): string {
  const r = result as { content?: Array<{ type?: string; text?: string }> };
  const textPart = r?.content?.find((c) => c.type === 'text' && typeof c.text === 'string');
  return textPart?.text || JSON.stringify(result, null, 2);
}

export function AgentsMcpView({ authMode, agentKeys, links, onRequireStepUp, onReload, onToast }: AgentsMcpViewProps) {
  const [path, setPath] = useState<'existing' | 'partner'>('existing');
  const [activities, setActivities] = useState<AgentActivityRecord[]>([]);
  const [expandedDiffId, setExpandedDiffId] = useState<string | null>(null);
  const [undoBusyId, setUndoBusyId] = useState<string | null>(null);

  const [promptBusy, setPromptBusy] = useState(false);
  const [promptResult, setPromptResult] = useState<string>('');
  const [activePromptIdx, setActivePromptIdx] = useState<number>(0);

  const [partnerPicked, setPartnerPicked] = useState<string>('');
  const [partnerPaired, setPartnerPaired] = useState<boolean>(false);
  const [quickAskBusy, setQuickAskBusy] = useState(false);
  const [quickAskIdx, setQuickAskIdx] = useState(0);
  const [quickAskAnswer, setQuickAskAnswer] = useState('');

  const [keyName, setKeyName] = useState('Claude Desktop');
  const [busyKey, setBusyKey] = useState(false);
  const [newToken, setNewToken] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const mcpEndpoint = `${window.location.origin}/mcp`;

  const loadActivities = useCallback(async () => {
    try {
      const list = await fetchAgentActivity();
      setActivities(list);
    } catch {
      setActivities([]);
    }
  }, []);

  useEffect(() => {
    void loadActivities();
  }, [loadActivities]);

  async function copyText(id: string, text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      onToast(label);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      onToast('Could not copy');
    }
  }

  async function handleCreateKey(e?: FormEvent, customName?: string) {
    e?.preventDefault();
    const label = (customName ?? keyName).trim() || 'AI Assistant';
    setBusyKey(true);
    try {
      const { token } = await createAgentKey(label);
      setNewToken(token);
      await onReload();
      onToast(`Created token for ${label}`);
      return token;
    } catch (err) {
      if ((err as { code?: string })?.code === 'MFA_REQUIRED' && onRequireStepUp) {
        onRequireStepUp('Confirm it’s you before creating a Copilot access key.', async () => {
          await handleCreateKey(undefined, label);
        });
        return null;
      }
      onToast(err instanceof Error ? err.message : 'Could not create token');
      return null;
    } finally {
      setBusyKey(false);
    }
  }

  async function handleRunStarter(idx: number) {
    const item = STARTER_PROMPTS[idx]!;
    setActivePromptIdx(idx);
    setPromptBusy(true);
    try {
      let sampleUrl = 'https://yourstore.com/promo';
      if (links[0]?.url) {
        try {
          sampleUrl = `${new URL(links[0].url).origin}/promo`;
        } catch {
          sampleUrl = 'https://yourstore.com/promo';
        }
      }
      const args =
        item.tool === 'create_link'
          ? { ...item.args, url: sampleUrl, slug: `copilot-${Math.floor(100 + Math.random() * 900)}` }
          : item.tool === 'compare_links' && links.length >= 2
            ? { slugs: [links[0]!.key, links[1]!.key], interval: '30d' }
            : item.args;
      const res = await callMcpRpc('tools/call', { name: item.tool, arguments: args });
      setPromptResult(extractMcpText(res));
      if (item.tool === 'create_link') {
        await Promise.all([onReload(), loadActivities()]);
        onToast('New link created! You can undo it anytime on the right.');
      }
    } catch (err) {
      setPromptResult(err instanceof Error ? err.message : 'Could not run that right now.');
    } finally {
      setPromptBusy(false);
    }
  }

  async function handleRunQuickAsk(idx: number) {
    const item = QUICK_ASK_ITEMS[idx]!;
    setQuickAskIdx(idx);
    setQuickAskBusy(true);
    try {
      const args =
        item.tool === 'compare_links' && links.length >= 2
          ? { slugs: [links[0]!.key, links[1]!.key], interval: '30d' }
          : item.args;
      const res = await callMcpRpc('tools/call', { name: item.tool, arguments: args });
      setQuickAskAnswer(extractMcpText(res));
    } catch (err) {
      setQuickAskAnswer(err instanceof Error ? err.message : 'Could not answer right now.');
    } finally {
      setQuickAskBusy(false);
    }
  }

  async function handleToggleUndo(id: string) {
    setUndoBusyId(id);
    try {
      const res = await toggleUndoAgentActivity(id);
      await Promise.all([loadActivities(), onReload()]);
      onToast(res.activity.undone ? 'Undid AI change' : 'Restored AI change');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not undo change');
    } finally {
      setUndoBusyId(null);
    }
  }

  async function handleCompletePartnerPair() {
    const tok = await handleCreateKey(undefined, partnerPicked);
    if (tok) {
      setPartnerPaired(true);
      onToast(`Connected ${partnerPicked}!`);
    }
  }

  const claudeSnippet = JSON.stringify(
    {
      mcpServers: {
        brel: {
          command: 'npx',
          args: [
            '-y',
            'mcp-remote',
            mcpEndpoint,
            '--header',
            `Authorization:Bearer ${newToken ?? 'YOUR_AGENT_KEY'}`,
          ],
        },
      },
    },
    null,
    2,
  );

  return (
    <div>
      <div className="page-header">
        <div>
          <div className="eyebrow">Save hours every week</div>
          <h1 className="page-title">Copilot</h1>
          <p className="page-subtitle">
            Ask Claude or ChatGPT which links are making money, or have them create links for you — with 1-click Undo on every change.
          </p>
        </div>
        <div className="segmented" role="tablist" aria-label="AI setup path">
          <button
            id="agents-path-existing"
            type="button"
            role="tab"
            aria-selected={path === 'existing'}
            className={`seg-btn ${path === 'existing' ? 'active' : ''}`}
            onClick={() => setPath('existing')}
          >
            Connect my AI
          </button>
          <button
            id="agents-path-partner"
            type="button"
            role="tab"
            aria-selected={path === 'partner'}
            className={`seg-btn ${path === 'partner' ? 'active' : ''}`}
            onClick={() => setPath('partner')}
          >
            Don&apos;t have one yet?
          </button>
        </div>
      </div>

      {path === 'existing' ? (
        <div className="split-2">
          <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              1-CLICK SETUP
            </div>
            <div className="form-2col">
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText('claude', claudeSnippet, 'Copied setup for Claude')}
              >
                {copiedId === 'claude' ? <Check size={14} /> : <Copy size={14} />}
                Connect Claude
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText('chatgpt', mcpEndpoint, 'Copied link for ChatGPT')}
              >
                {copiedId === 'chatgpt' ? <Check size={14} /> : <Copy size={14} />}
                Connect ChatGPT
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText('cursor', claudeSnippet, 'Copied setup for Cursor')}
              >
                {copiedId === 'cursor' ? <Check size={14} /> : <Copy size={14} />}
                Connect Cursor
              </button>
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => void copyText('endpoint', mcpEndpoint, 'Copied private link')}
              >
                {copiedId === 'endpoint' ? <Check size={14} /> : <Copy size={14} />}
                Copy Link
              </button>
            </div>

            <div>
              <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)', marginBottom: 6 }}>
                TRY ASKING RIGHT NOW
              </div>
              <div style={{ display: 'grid', gap: 6 }}>
                {STARTER_PROMPTS.map((item, idx) => (
                  <button
                    key={item.label}
                    type="button"
                    className="surface-card-tight"
                    style={{
                      textAlign: 'left',
                      cursor: 'pointer',
                      fontSize: 13,
                      fontWeight: 500,
                      borderColor: activePromptIdx === idx && promptResult ? 'var(--ink)' : 'var(--line)',
                    }}
                    disabled={promptBusy}
                    onClick={() => void handleRunStarter(idx)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {promptResult && (
              <div
                style={{
                  background: 'var(--emerald-bg)',
                  border: '1px solid var(--emerald-line)',
                  borderRadius: 'var(--r-md)',
                  padding: 12,
                  fontSize: 12.5,
                  whiteSpace: 'pre-wrap',
                }}
              >
                {promptResult}
              </div>
            )}

            <details style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              <summary style={{ cursor: 'pointer', fontWeight: 600, color: 'var(--ink)' }}>
                Advanced setup &amp; private keys ({agentKeys.length} active)
              </summary>
              <div style={{ marginTop: 10, display: 'grid', gap: 10 }}>
                <form onSubmit={(e) => void handleCreateKey(e)} style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: 1, minWidth: 160, padding: '8px 10px', fontSize: 13 }}
                    value={keyName}
                    onChange={(e) => setKeyName(e.target.value)}
                    placeholder="Key label (e.g. My Laptop)"
                  />
                  <button type="submit" className="btn btn-primary btn-sm" disabled={busyKey}>
                    <Plus size={14} /> New Key
                  </button>
                </form>
                {newToken && <pre data-clarity-mask="true">{newToken}</pre>}
                {authMode === 'cloudflare-access' && (
                  <pre>{`Private AI endpoint:\n${mcpEndpoint}`}</pre>
                )}
                {agentKeys.map((k) => (
                  <div
                    key={k.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      padding: '8px 10px',
                      background: 'var(--app-canvas)',
                      borderRadius: 'var(--r-sm)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: 12.5 }}>{k.name}</strong>
                      <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                        {k.prefix}
                      </div>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      style={{ color: 'var(--danger-ink)' }}
                      aria-label={`Revoke ${k.name}`}
                      onClick={async () => {
                        await deleteAgentKey(k.id);
                        await onReload();
                        onToast(`Revoked ${k.name}`);
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>
            </details>
          </div>

          <div className="surface-card" style={{ display: 'grid', gap: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                RECENT AI CHANGES (1-CLICK UNDO)
              </span>
              <span className="pill-neutral">{activities.length} logged</span>
            </div>

            {activities.length === 0 ? (
              <div style={{ display: 'grid', gap: 10, padding: 14, background: 'var(--app-canvas)', borderRadius: 'var(--r-md)', border: '1px solid var(--line)' }}>
                <span style={{ fontSize: 13, color: 'var(--ink-secondary)' }}>
                  No AI changes yet. Whenever Claude or ChatGPT creates or edits a link, it shows up here so you can undo it in one click.
                </span>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 8 }}>
                {activities.slice(0, 6).map((act) => {
                  const isExpanded = expandedDiffId === act.id;
                  return (
                    <div
                      key={act.id}
                      style={{
                        border: '1px solid var(--line)',
                        borderRadius: 'var(--r-md)',
                        padding: 12,
                        background: act.undone ? 'var(--app-canvas)' : 'var(--surface)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, flexWrap: 'wrap' }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <strong
                            style={{
                              fontSize: 13,
                              textDecoration: act.undone ? 'line-through' : 'none',
                              color: act.undone ? 'var(--ink-muted)' : 'var(--ink)',
                              display: 'block',
                            }}
                          >
                            {act.undone ? `Reverted: ${act.summary}` : act.summary}
                          </strong>
                          <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                            {act.actor} · {new Date(act.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </span>
                        </div>
                        <div style={{ display: 'flex', gap: 6 }}>
                          <button
                            type="button"
                            className="btn btn-ghost btn-sm"
                            onClick={() => setExpandedDiffId(isExpanded ? null : act.id)}
                          >
                            {isExpanded ? 'Hide details' : 'Details'}
                          </button>
                          <button
                            type="button"
                            className="btn btn-secondary btn-sm"
                            disabled={undoBusyId === act.id}
                            onClick={() => void handleToggleUndo(act.id)}
                          >
                            {undoBusyId === act.id ? '…' : act.undone ? 'Restore' : 'Undo'}
                          </button>
                        </div>
                      </div>
                      {isExpanded && (
                        <div
                          className="mono"
                          style={{
                            marginTop: 10,
                            paddingTop: 10,
                            borderTop: '1px solid var(--line)',
                            fontSize: 11.5,
                            color: 'var(--emerald-ink)',
                          }}
                        >
                          <div>
                            {act.action === 'delete_link' ? 'Deleted' : act.action === 'update_link' ? 'Updated' : 'Created'} /{act.slug}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)' }}>
              You&apos;re always in control — every link your AI creates or edits can be reversed in one click.
            </p>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 16 }}>
          <div className="surface-card" style={{ display: 'grid', gap: 14 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <strong style={{ fontSize: 15 }}>Pick an AI assistant</strong>
              <span className="pill-neutral" style={{ whiteSpace: 'normal' }}>
                Works with Brel Copilot
              </span>
            </div>

            <div className="partner-grid">
              {PARTNERS.map((partner) => (
                <div key={partner.name} className="surface-card-tight" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div className="mono" style={{ fontSize: 10.5, color: partner.primary ? 'var(--emerald-ink)' : 'var(--ink-muted)' }}>
                    {partner.eyebrow}
                  </div>
                  <strong style={{ fontSize: 14.5 }}>{partner.name}</strong>
                  <p style={{ margin: 0, fontSize: 12.5, color: 'var(--ink-secondary)', flex: 1 }}>
                    {partner.desc}
                  </p>
                  <button
                    type="button"
                    className={`btn btn-sm btn-full ${partner.primary ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => {
                      window.open(partner.url, '_blank', 'noopener,noreferrer');
                      setPartnerPicked(partner.name);
                      setPartnerPaired(false);
                      onToast(`Opened ${partner.name}`);
                    }}
                  >
                    Open &amp; Pair <ExternalLink size={13} />
                  </button>
                </div>
              ))}
            </div>

            {partnerPicked && (
              <div
                style={{
                  background: 'var(--emerald-bg)',
                  border: '1px solid var(--emerald-line)',
                  borderRadius: 'var(--r-md)',
                  padding: 13,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 10,
                  flexWrap: 'wrap',
                }}
              >
                <span style={{ fontSize: 13.5 }}>
                  <strong>
                    {partnerPaired
                      ? `Paired cleanly with ${partnerPicked}!`
                      : `Welcome back from ${partnerPicked}!`}
                  </strong>{' '}
                  {partnerPaired
                    ? 'Connected! Your private key is saved under Advanced setup.'
                    : 'Finish connecting in 1 click.'}
                </span>
                <button
                  id="partner-pair-complete-btn"
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={busyKey || partnerPaired}
                  onClick={() => void handleCompletePartnerPair()}
                >
                  {partnerPaired ? 'Connected' : 'Finish Connecting'}
                </button>
              </div>
            )}
          </div>

          <div className="surface-card" style={{ display: 'grid', gap: 10 }}>
            <div className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
              BUILT-IN QUICK ANSWERS (NO AI ACCOUNT NEEDED)
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {QUICK_ASK_ITEMS.map((item, idx) => (
                <button
                  key={item.label}
                  type="button"
                  className={`btn btn-sm ${quickAskIdx === idx && quickAskAnswer ? 'btn-primary' : 'btn-secondary'}`}
                  disabled={quickAskBusy}
                  onClick={() => void handleRunQuickAsk(idx)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div
              style={{
                background: 'var(--app-canvas)',
                border: '1px solid var(--line)',
                borderRadius: 'var(--r-md)',
                padding: 12,
                fontSize: 13,
                whiteSpace: 'pre-wrap',
                color: quickAskAnswer ? 'var(--ink)' : 'var(--ink-muted)',
              }}
            >
              {quickAskBusy ? 'Checking your links…' : quickAskAnswer || 'Tap any question above to check your live sales and links.'}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
