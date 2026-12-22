import { useState, type FormEvent } from 'react';
import { ArrowLeft, Folder, Plus, Tag, Trash2 } from 'lucide-react';
import {
  createFolder,
  createTag,
  createUtmTemplate,
  deleteFolder,
  deleteTag,
  deleteUtmTemplate,
  type FolderRecord,
  type ShortLinkRecord,
  type TagRecord,
  type UtmTemplateRecord,
} from '../api.js';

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

  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState(TAG_SWATCHES[0]!);

  const [presetName, setPresetName] = useState('');
  const [utmSource, setUtmSource] = useState('');
  const [utmMedium, setUtmMedium] = useState('');
  const [utmCampaign, setUtmCampaign] = useState('');

  async function handleAddFolder(e: FormEvent) {
    e.preventDefault();
    if (!folderName.trim()) return;
    await createFolder(folderName.trim(), folderDesc.trim());
    setFolderName('');
    setFolderDesc('');
    await onReload();
    onToast('Folder created');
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
    <>
      <div className="page-header">
        <div className="page-header-meta">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            {onBackToLinks && (
              <button type="button" className="btn btn-ghost btn-sm" style={{ paddingLeft: 0 }} onClick={onBackToLinks}>
                <ArrowLeft size={16} /> Links
              </button>
            )}
            <h1 className="page-title">Folders &amp; Labels</h1>
          </div>
          <p className="page-subtitle">Keep your links neat by folder, label, or where you share them</p>
        </div>
      </div>

      <div className="page-body">
        <div className="segmented" style={{ maxWidth: 420 }}>
          <button type="button" className={tab === 'collections' ? 'active' : ''} onClick={() => setTab('collections')}>
            Folders ({folders.length})
          </button>
          <button type="button" className={tab === 'labels' ? 'active' : ''} onClick={() => setTab('labels')}>
            Labels ({tags.length})
          </button>
          <button type="button" className={tab === 'presets' ? 'active' : ''} onClick={() => setTab('presets')}>
            Saved Channels ({templates.length})
          </button>
        </div>

        {tab === 'collections' && (
          <>
            <form onSubmit={handleAddFolder} className="ios-group ios-row-stack">
              <div className="form-two-col">
                <input className="input" placeholder="Folder name" value={folderName} onChange={(e) => setFolderName(e.target.value)} required />
                <input className="input" placeholder="Description" value={folderDesc} onChange={(e) => setFolderDesc(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                <Plus size={15} /> Add Folder
              </button>
            </form>

            <section className="ios-section">
              <div className="ios-section-header">
                <h2 className="ios-section-title">Saved Folders</h2>
              </div>
              <div className="ios-group ios-divided">
                {folders.map((f) => {
                  const count = links.filter((l) => l.folderId === f.id).length;
                  return (
                    <div key={f.id} className="ios-row">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                        <div className="link-favicon" style={{ background: 'var(--tint-fill)', color: 'var(--tint)' }}>
                          <Folder size={17} />
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <div className="truncate" style={{ fontWeight: 600, fontSize: 15 }}>{f.name}</div>
                          <div className="truncate" style={{ fontSize: 13, color: 'var(--label-secondary)' }}>
                            {f.description || 'No description'}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                        <span className="nav-pill tnum">{count} links</span>
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          aria-label={`Delete ${f.name}`}
                          onClick={async () => { await deleteFolder(f.id); await onReload(); onToast('Folder removed'); }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === 'labels' && (
          <>
            <form onSubmit={handleAddTag} className="ios-group ios-row-stack">
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                <input className="input" style={{ flex: '1 1 200px' }} placeholder="Label name (e.g. Bio Link)" value={tagName} onChange={(e) => setTagName(e.target.value)} required />
                <div style={{ display: 'flex', gap: 8 }}>
                  {TAG_SWATCHES.map((c) => (
                    <button
                      key={c}
                      type="button"
                      aria-label={`Label color ${c}`}
                      onClick={() => setTagColor(c)}
                      style={{
                        width: 24,
                        height: 24,
                        borderRadius: '50%',
                        background: c,
                        border: tagColor === c ? '2px solid var(--tint)' : '2px solid #ffffff',
                        boxShadow: '0 0 0 1px rgba(60, 60, 67, 0.2)',
                        cursor: 'pointer',
                      }}
                    />
                  ))}
                </div>
                <button type="submit" className="btn btn-primary btn-sm">
                  <Plus size={15} /> Add Label
                </button>
              </div>
            </form>

            <section className="ios-section">
              <div className="ios-section-header">
                <h2 className="ios-section-title">Saved Labels</h2>
              </div>
              <div className="ios-group ios-divided">
                {tags.map((t) => {
                  const count = links.filter((l) => l.tagIds.includes(t.id)).length;
                  return (
                    <div key={t.id} className="ios-row">
                      <span className="status-badge" style={{ background: `${t.color}20`, color: 'var(--label-primary)' }}>
                        <span style={{ width: 8, height: 8, borderRadius: '50%', background: t.color }} />
                        {t.name}
                      </span>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <span className="nav-pill tnum">{count} links</span>
                        <button
                          type="button"
                          className="icon-btn icon-btn-danger"
                          aria-label={`Delete ${t.name}`}
                          onClick={async () => { await deleteTag(t.id); await onReload(); onToast('Label deleted'); }}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          </>
        )}

        {tab === 'presets' && (
          <>
            <form onSubmit={handleAddPreset} className="ios-group ios-row-stack">
              <div className="form-two-col">
                <input className="input" placeholder="Name (e.g. Instagram Bio)" value={presetName} onChange={(e) => setPresetName(e.target.value)} required />
                <input className="input" placeholder="Where posted (e.g. instagram)" value={utmSource} onChange={(e) => setUtmSource(e.target.value)} />
                <input className="input" placeholder="Type (e.g. social)" value={utmMedium} onChange={(e) => setUtmMedium(e.target.value)} />
                <input className="input" placeholder="Promotion name" value={utmCampaign} onChange={(e) => setUtmCampaign(e.target.value)} />
              </div>
              <button type="submit" className="btn btn-primary btn-sm" style={{ alignSelf: 'flex-start' }}>
                <Plus size={15} /> Save Channel
              </button>
            </form>

            <section className="ios-section">
              <div className="ios-section-header">
                <h2 className="ios-section-title">Saved Channels</h2>
              </div>
              <div className="ios-group ios-divided">
                {templates.map((t) => (
                  <div key={t.id} className="ios-row">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}>
                      <div className="link-favicon">
                        <Tag size={15} />
                      </div>
                      <div style={{ minWidth: 0 }}>
                        <div className="truncate" style={{ fontWeight: 600, fontSize: 15 }}>{t.name}</div>
                        <div className="truncate" style={{ fontSize: 13, color: 'var(--label-secondary)' }}>
                          Source: {t.utmSource || '—'} · Channel: {t.utmMedium || '—'} · Campaign: {t.utmCampaign || '—'}
                        </div>
                      </div>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 }}>
                      <Tag size={14} style={{ color: 'var(--label-tertiary)' }} />
                      <button
                        type="button"
                        className="icon-btn icon-btn-danger"
                        aria-label={`Delete ${t.name}`}
                        onClick={async () => { await deleteUtmTemplate(t.id); await onReload(); onToast('Saved channel removed'); }}
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </>
        )}
      </div>
    </>
  );
}
