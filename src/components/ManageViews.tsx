import { useState, type FormEvent } from 'react';
import { ArrowLeft, Folder, Plus, Tag, Trash2 } from 'lucide-react';
import {
  createFolder,
  createTag,
  createUtmTemplate,
  deleteFolder,
  deleteTag,
  deleteUtmTemplate,
  updateFolder,
  type FolderRecord,
  type ShortLinkRecord,
  type TagRecord,
  type UtmTemplateRecord,
} from '../api.js';
import { formatCurrency } from '../analytics/insights.js';
import { formatCentsInput, parseDollarsToCents } from '../analytics/phase3.js';

const TAG_SWATCHES = ['#141413', '#0F5132', '#92400E', '#57554F', '#991B1B', '#8A877E'];

interface LibraryViewProps {
  folders: FolderRecord[];
  tags: TagRecord[];
  templates: UtmTemplateRecord[];
  links: ShortLinkRecord[];
  onBackToLinks?: () => void;
  onReload: () => Promise<void>;
  onToast: (msg: string) => void;
}

export function LibraryView({
  folders,
  tags,
  templates,
  links,
  onBackToLinks,
  onReload,
  onToast,
}: LibraryViewProps) {
  const [tab, setTab] = useState<'collections' | 'labels' | 'presets'>('collections');

  const [folderName, setFolderName] = useState('');
  const [folderDesc, setFolderDesc] = useState('');
  const [folderCost, setFolderCost] = useState('');
  const [editingFeeId, setEditingFeeId] = useState<string | null>(null);
  const [editingFeeVal, setEditingFeeVal] = useState('');

  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState(TAG_SWATCHES[0]!);

  const [presetName, setPresetName] = useState('');
  const [utmSource, setUtmSource] = useState('');
  const [utmMedium, setUtmMedium] = useState('');
  const [utmCampaign, setUtmCampaign] = useState('');

  async function handleAddFolder(e: FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    await createFolder(folderName.trim(), folderDesc.trim(), parseDollarsToCents(folderCost));
    setFolderName('');
    setFolderDesc('');
    setFolderCost('');
    await onReload();
    onToast('Folder created');
  }

  async function handleSaveFolderFee(id: string) {
    await updateFolder(id, { costCents: parseDollarsToCents(editingFeeVal) });
    setEditingFeeId(null);
    setEditingFeeVal('');
    await onReload();
    onToast('Updated folder fee');
  }

  async function handleAddTag(e: FormEvent) {
    e.preventDefault();
    if (!tagName.trim()) return;
    await createTag(tagName.trim(), tagColor);
    setTagName('');
    await onReload();
    onToast('Label created');
  }

  async function handleAddPreset(e: FormEvent) {
    e.preventDefault();
    if (!presetName.trim()) return;
    await createUtmTemplate({ name: presetName.trim(), utmSource, utmMedium, utmCampaign });
    setPresetName('');
    setUtmSource('');
    setUtmMedium('');
    setUtmCampaign('');
    await onReload();
    onToast('Saved channel added');
  }

  return (
    <div>
      <div className="page-header">
        <div style={{ minWidth: 0, flex: '1 1 260px' }}>
          {onBackToLinks ? (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              style={{ paddingLeft: 0, marginBottom: 6, minHeight: 28, color: 'var(--ink-secondary)' }}
              onClick={onBackToLinks}
            >
              <ArrowLeft size={14} /> Back to Links
            </button>
          ) : (
            <div className="eyebrow">Organize links</div>
          )}
          <h1 className="page-title">Folders &amp; Labels</h1>
          <p className="page-subtitle">
            Keep your links neat by folder, label, or saved channel.
          </p>
        </div>
      </div>

      <div className="metric-tabs" role="tablist" aria-label="Organization tabs">
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'collections'}
          className={`metric-tab ${tab === 'collections' ? 'active' : ''}`}
          onClick={() => setTab('collections')}
        >
          Folders ({folders.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'labels'}
          className={`metric-tab ${tab === 'labels' ? 'active' : ''}`}
          onClick={() => setTab('labels')}
        >
          Labels ({tags.length})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'presets'}
          className={`metric-tab ${tab === 'presets' ? 'active' : ''}`}
          onClick={() => setTab('presets')}
        >
          Saved Channels ({templates.length})
        </button>
      </div>

      <div style={{ display: 'grid', gap: 18 }}>
        {tab === 'collections' && (
          <>
            <form onSubmit={handleAddFolder} className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <strong style={{ fontSize: 15, color: 'var(--ink)' }}>Create a folder</strong>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="folder-name-input">
                    Folder name
                  </label>
                  <input
                    id="folder-name-input"
                    className="input"
                    placeholder="e.g. Spring Launch"
                    value={folderName}
                    onChange={(e) => setFolderName(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="folder-desc-input">
                    Description (optional)
                  </label>
                  <input
                    id="folder-desc-input"
                    className="input"
                    placeholder="e.g. Reels and TikTok bio links"
                    value={folderDesc}
                    onChange={(e) => setFolderDesc(e.target.value)}
                  />
                </div>
              </div>
              <div className="field-group" style={{ maxWidth: 280 }}>
                <label className="field-label" htmlFor="folder-cost-input">
                  Campaign or retainer fee ($, optional)
                </label>
                <input
                  id="folder-cost-input"
                  className="input mono"
                  inputMode="decimal"
                  placeholder="e.g. 500"
                  value={folderCost}
                  onChange={(e) => setFolderCost(e.target.value)}
                />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }}>
                <Plus size={14} /> Add Folder
              </button>
            </form>

            <div className="ledger-card">
              <div className="ledger-header">
                <strong style={{ fontSize: 13.5 }}>Saved Folders</strong>
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {folders.length} total
                </span>
              </div>
              {folders.length === 0 ? (
                <div style={{ padding: '28px 20px', color: 'var(--ink-muted)', fontSize: 13.5 }}>
                  No folders yet. Create your first folder above to group campaign links.
                </div>
              ) : (
                <div>
                  {folders.map((f, idx) => {
                    const count = links.filter((l) => l.folderId === f.id).length;
                    return (
                      <div
                        key={f.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: '13px 18px',
                          borderTop: idx === 0 ? 'none' : '1px solid var(--line)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                          <div
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: 10,
                              background: 'var(--emerald-bg)',
                              color: 'var(--emerald-ink)',
                              display: 'grid',
                              placeItems: 'center',
                              flexShrink: 0,
                            }}
                          >
                            <Folder size={16} />
                          </div>
                          <div style={{ minWidth: 0 }}>
                            <div className="truncate" style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>
                              {f.name}
                            </div>
                            <div className="truncate" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                              {f.description || 'No description'}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                          {editingFeeId === f.id ? (
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <input
                                className="input mono"
                                inputMode="decimal"
                                style={{ width: 92, minHeight: 30, padding: '4px 8px', fontSize: 12.5 }}
                                value={editingFeeVal}
                                onChange={(e) => setEditingFeeVal(e.target.value)}
                                placeholder="$ fee"
                                aria-label={`Fee for ${f.name}`}
                              />
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => void handleSaveFolderFee(f.id)}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                className="btn btn-ghost btn-sm"
                                onClick={() => setEditingFeeId(null)}
                              >
                                Cancel
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              className={f.costCents && f.costCents > 0 ? 'pill-yes mono' : 'pill-neutral'}
                              style={{ border: f.costCents && f.costCents > 0 ? undefined : '1px solid var(--line-strong)', cursor: 'pointer' }}
                              onClick={() => {
                                setEditingFeeId(f.id);
                                setEditingFeeVal(formatCentsInput(f.costCents));
                              }}
                            >
                              {f.costCents && f.costCents > 0 ? `${formatCurrency(f.costCents)} fee` : 'Set fee'}
                            </button>
                          )}
                          <span className="pill-neutral tabular">
                            {count} {count === 1 ? 'link' : 'links'}
                          </span>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ color: 'var(--danger-ink)' }}
                            aria-label={`Delete ${f.name}`}
                            onClick={async () => {
                              await deleteFolder(f.id);
                              await onReload();
                              onToast('Folder removed');
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'labels' && (
          <>
            <form onSubmit={handleAddTag} className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <strong style={{ fontSize: 15, color: 'var(--ink)' }}>Create a label</strong>
              <div className="form-2col" style={{ alignItems: 'end' }}>
                <div className="field-group">
                  <label className="field-label" htmlFor="label-name-input">
                    Label name
                  </label>
                  <input
                    id="label-name-input"
                    className="input"
                    placeholder="e.g. Bio Link"
                    value={tagName}
                    onChange={(e) => setTagName(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <span className="field-label">Color</span>
                  <div style={{ display: 'flex', gap: 10, alignItems: 'center', minHeight: 40, flexWrap: 'wrap' }}>
                    {TAG_SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        aria-label={`Label color ${c}`}
                        className={`color-swatch ${tagColor === c ? 'active' : ''}`}
                        style={{ background: c }}
                        onClick={() => setTagColor(c)}
                      />
                    ))}
                  </div>
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }}>
                <Plus size={14} /> Add Label
              </button>
            </form>

            <div className="ledger-card">
              <div className="ledger-header">
                <strong style={{ fontSize: 13.5 }}>Saved Labels</strong>
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {tags.length} total
                </span>
              </div>
              {tags.length === 0 ? (
                <div style={{ padding: '28px 20px', color: 'var(--ink-muted)', fontSize: 13.5 }}>
                  No labels yet. Add labels like Bio Link, Reel, or Sponsor to filter your links.
                </div>
              ) : (
                <div>
                  {tags.map((t, idx) => {
                    const count = links.filter((l) => l.tagIds.includes(t.id)).length;
                    return (
                      <div
                        key={t.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: '13px 18px',
                          borderTop: idx === 0 ? 'none' : '1px solid var(--line)',
                        }}
                      >
                        <span
                          className="status-badge"
                          style={{ background: `${t.color}18`, color: 'var(--ink)', gap: 7 }}
                        >
                          <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.color }} />
                          {t.name}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
                          <span className="pill-neutral tabular">
                            {count} {count === 1 ? 'link' : 'links'}
                          </span>
                          <button
                            type="button"
                            className="icon-btn"
                            style={{ color: 'var(--danger-ink)' }}
                            aria-label={`Delete ${t.name}`}
                            onClick={async () => {
                              await deleteTag(t.id);
                              await onReload();
                              onToast('Label deleted');
                            }}
                          >
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </>
        )}

        {tab === 'presets' && (
          <>
            <form onSubmit={handleAddPreset} className="surface-card" style={{ display: 'grid', gap: 14 }}>
              <strong style={{ fontSize: 15, color: 'var(--ink)' }}>Save a channel template</strong>
              <div className="form-2col">
                <div className="field-group">
                  <label className="field-label" htmlFor="channel-name-input">
                    Channel name
                  </label>
                  <input
                    id="channel-name-input"
                    className="input"
                    placeholder="e.g. Instagram Bio"
                    value={presetName}
                    onChange={(e) => setPresetName(e.target.value)}
                    required
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="channel-source-input">
                    Source (where posted)
                  </label>
                  <input
                    id="channel-source-input"
                    className="input"
                    placeholder="e.g. instagram"
                    value={utmSource}
                    onChange={(e) => setUtmSource(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="channel-medium-input">
                    Medium (channel type)
                  </label>
                  <input
                    id="channel-medium-input"
                    className="input"
                    placeholder="e.g. social"
                    value={utmMedium}
                    onChange={(e) => setUtmMedium(e.target.value)}
                  />
                </div>
                <div className="field-group">
                  <label className="field-label" htmlFor="channel-campaign-input">
                    Campaign (optional)
                  </label>
                  <input
                    id="channel-campaign-input"
                    className="input"
                    placeholder="e.g. spring-drop"
                    value={utmCampaign}
                    onChange={(e) => setUtmCampaign(e.target.value)}
                  />
                </div>
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ justifySelf: 'start' }}>
                <Plus size={14} /> Save Channel
              </button>
            </form>

            <div className="ledger-card">
              <div className="ledger-header">
                <strong style={{ fontSize: 13.5 }}>Saved Channels</strong>
                <span className="mono" style={{ fontSize: 11, color: 'var(--ink-muted)' }}>
                  {templates.length} total
                </span>
              </div>
              {templates.length === 0 ? (
                <div style={{ padding: '28px 20px', color: 'var(--ink-muted)', fontSize: 13.5 }}>
                  No saved channels yet. Save reusable channel tags to apply them in one click when creating links.
                </div>
              ) : (
                <div>
                  {templates.map((t, idx) => (
                    <div
                      key={t.id}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '13px 18px',
                        borderTop: idx === 0 ? 'none' : '1px solid var(--line)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                        <div
                          style={{
                            width: 34,
                            height: 34,
                            borderRadius: 10,
                            background: 'var(--surface-subtle)',
                            color: 'var(--ink-secondary)',
                            display: 'grid',
                            placeItems: 'center',
                            flexShrink: 0,
                          }}
                        >
                          <Tag size={15} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="truncate" style={{ fontWeight: 600, fontSize: 14, color: 'var(--ink)' }}>
                            {t.name}
                          </div>
                          <div className="truncate" style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>
                            Source: {t.utmSource || '—'} · Medium: {t.utmMedium || '—'} · Campaign: {t.utmCampaign || '—'}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className="icon-btn"
                        style={{ color: 'var(--danger-ink)', flexShrink: 0 }}
                        aria-label={`Delete ${t.name}`}
                        onClick={async () => {
                          await deleteUtmTemplate(t.id);
                          await onReload();
                          onToast('Saved channel removed');
                        }}
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
