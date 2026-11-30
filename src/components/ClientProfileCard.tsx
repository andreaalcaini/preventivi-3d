'use client';

import React, { useState } from 'react';
import { Plus, Trash2, Save, Check, NotebookPen, Merge, AlertTriangle } from 'lucide-react';

export interface ClientRecord {
  id: string;
  name: string;
  company: string;
  vatNumber: string;
  taxCode: string;
  email: string;
  phone: string;
  address: string;
  contacts: Array<{ label: string; value: string }>;
  notes: string;
  tags: string[];
  version?: number;
}

type Editable = Omit<ClientRecord, 'id' | 'version'>;

const pickEditable = (c: ClientRecord): Editable => ({
  name: c.name, company: c.company || '', vatNumber: c.vatNumber || '', taxCode: c.taxCode || '', email: c.email || '', phone: c.phone || '',
  address: c.address || '', contacts: c.contacts || [], notes: c.notes || '', tags: c.tags || [],
});

interface Props {
  client: ClientRecord;
  jobCount: number;
  knownContacts: string[];
  others: ClientRecord[];
  onSaved: (c: ClientRecord) => void;
  /** Dopo eliminazione (target vuoto) o unione (target = nome del cliente che resta). */
  onRemoved: (targetName?: string) => void;
}

/** Scheda anagrafica completa: ogni campo è modificabile, nome compreso; il cliente si può unire a un altro o eliminare. */
export default function ClientProfileCard({ client, jobCount, knownContacts, others, onSaved, onRemoved }: Props) {
  const [p, setP] = useState<Editable>(() => {
    const base = pickEditable(client);
    // Recapiti già presenti nei lavori, proposti se la scheda non ne ha
    if (!base.email && !base.phone && !base.contacts.length && knownContacts.length) {
      base.contacts = knownContacts.map(v => ({ label: v.includes('@') ? 'Email' : 'Telefono', value: v }));
    }
    return base;
  });
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState('');
  const [mergeInto, setMergeInto] = useState('');
  const [confirm, setConfirm] = useState<'' | 'delete' | 'merge'>('');

  const upd = (patch: Partial<Editable>) => { setP(prev => ({ ...prev, ...patch })); setDirty(true); setSaved(false); setError(''); };

  const save = async () => {
    if (!p.name.trim()) { setError('Il nome è obbligatorio'); return; }
    setSaving(true);
    const res = await fetch('/api/clients', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: client.id, ...p, tags: p.tags.map(t => t.trim()).filter(Boolean) }),
    });
    const d = await res.json().catch(() => ({}));
    setSaving(false);
    if (!res.ok) { setError(d.error || 'Salvataggio non riuscito'); return; }
    setDirty(false);
    setSaved(true);
    onSaved(d.client);
  };

  const remove = async () => {
    const res = await fetch(`/api/clients?id=${encodeURIComponent(client.id)}`, { method: 'DELETE' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || 'Eliminazione non riuscita'); setConfirm(''); return; }
    onRemoved();
  };

  const merge = async () => {
    const res = await fetch('/api/clients', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mergeFrom: client.id, mergeInto }) });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) { setError(d.error || 'Unione non riuscita'); setConfirm(''); return; }
    onRemoved(d.client?.name);
  };

  const field = (id: keyof Editable, label: string, opts: { type?: string; mono?: boolean; span?: boolean; auto?: string } = {}) => (
    <div className={opts.span ? 'sm:col-span-2' : ''}>
      <label htmlFor={`cp-${id}`} className="label">{label}</label>
      <input
        id={`cp-${id}`}
        type={opts.type || 'text'}
        autoComplete={opts.auto || 'off'}
        className={`field ${opts.mono ? 'font-mono' : ''}`}
        value={String(p[id] ?? '')}
        onChange={e => upd({ [id]: e.target.value } as Partial<Editable>)}
      />
    </div>
  );

  const mergeTarget = others.find(o => o.id === mergeInto);

  return (
    <section className="rounded-xl border border-line bg-surface p-4 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2 text-sm font-semibold text-ink"><NotebookPen className="h-4 w-4 text-ink-faint" /> Scheda</h3>
        <button onClick={save} disabled={!dirty || saving} className="btn btn-secondary btn-sm">
          {saved && !dirty ? <><Check className="h-3.5 w-3.5 text-accent" /> Salvata</> : <><Save className="h-3.5 w-3.5" /> {saving ? 'Salvataggio…' : 'Salva'}</>}
        </button>
      </div>

      {error && <p role="alert" className="rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-ink">{error}</p>}

      <div className="grid gap-3 sm:grid-cols-2">
        {field('name', 'Nome')}
        {field('company', 'Azienda')}
        {field('email', 'Email', { type: 'email', mono: true })}
        {field('phone', 'Telefono', { type: 'tel', mono: true })}
        {field('vatNumber', 'Partita IVA', { mono: true })}
        {field('taxCode', 'Codice fiscale', { mono: true })}
        {field('address', 'Indirizzo', { span: true })}
        <div className="sm:col-span-2">
          <label htmlFor="cp-tags" className="label">Etichette</label>
          <input id="cp-tags" className="field" value={p.tags.join(', ')} onChange={e => upd({ tags: e.target.value.split(',').map(t => t.trimStart()) })} aria-describedby="cp-tags-help" />
          <p id="cp-tags-help" className="mt-1 text-xs text-ink-faint">Separate da virgola, es. ricorrente, B2B</p>
        </div>
      </div>
      {p.name.trim() !== client.name && jobCount > 0 && (
        <p className="text-xs text-ink-muted">Salvando, il nuovo nome viene applicato anche ai {jobCount} lavori del cliente.</p>
      )}

      <div className="space-y-2">
        <p className="label mb-0">Altri recapiti</p>
        {p.contacts.map((c, i) => (
          <div key={i} className="grid grid-cols-[110px_1fr_auto] gap-2">
            <input aria-label="Tipo recapito" className="field" value={c.label} onChange={e => upd({ contacts: p.contacts.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
            <input aria-label="Recapito" className="field font-mono" value={c.value} onChange={e => upd({ contacts: p.contacts.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)) })} />
            <button onClick={() => upd({ contacts: p.contacts.filter((_, j) => j !== i) })} aria-label="Rimuovi recapito" className="grid h-10 w-10 place-items-center rounded-lg text-ink-faint hover:bg-danger-soft hover:text-danger-ink"><Trash2 className="h-4 w-4" /></button>
          </div>
        ))}
        <button onClick={() => upd({ contacts: [...p.contacts, { label: 'Telefono', value: '' }] })} className="btn btn-secondary btn-sm"><Plus className="h-3.5 w-3.5" /> Recapito</button>
      </div>

      <div>
        <label htmlFor="cp-notes" className="label">Note interne</label>
        <textarea id="cp-notes" rows={3} className="field" value={p.notes} onChange={e => upd({ notes: e.target.value })} aria-describedby="cp-notes-help" />
        <p id="cp-notes-help" className="mt-1 text-xs text-ink-faint">Preferenze, accordi sui prezzi, materiali abituali. Non sono visibili al cliente.</p>
      </div>

      <div className="space-y-3 border-t border-line pt-4">
        {others.length > 0 && (
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[180px] flex-1">
              <label htmlFor="cp-merge" className="label">Unisci a un altro cliente</label>
              <select id="cp-merge" className="field" value={mergeInto} onChange={e => { setMergeInto(e.target.value); setConfirm(''); }}>
                <option value="">Scegli il cliente che resta…</option>
                {others.map(o => <option key={o.id} value={o.id}>{o.name}{o.company ? ` (${o.company})` : ''}</option>)}
              </select>
            </div>
            <button disabled={!mergeInto} onClick={() => setConfirm('merge')} className="btn btn-secondary btn-sm"><Merge className="h-3.5 w-3.5" /> Unisci</button>
          </div>
        )}
        {confirm === 'merge' && mergeTarget && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-warn-line bg-warn-soft px-3 py-2 text-xs text-warn-ink">
            <AlertTriangle className="h-4 w-4" />
            <span className="flex-1">I {jobCount} lavori, i recapiti e le note di {client.name} passano a {mergeTarget.name}; questa scheda viene eliminata.</span>
            <button onClick={merge} className="btn btn-primary btn-sm">Conferma unione</button>
            <button onClick={() => setConfirm('')} className="btn btn-secondary btn-sm">Annulla</button>
          </div>
        )}
        {confirm === 'delete' ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-danger-line bg-danger-soft px-3 py-2 text-xs text-danger-ink">
            <span className="flex-1">Eliminare definitivamente la scheda di {client.name}?</span>
            <button onClick={remove} className="btn btn-danger btn-sm">Elimina</button>
            <button onClick={() => setConfirm('')} className="btn btn-secondary btn-sm">Annulla</button>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <button
              onClick={() => setConfirm('delete')}
              disabled={jobCount > 0}
              className="btn btn-secondary btn-sm text-danger-ink"
              aria-describedby={jobCount > 0 ? 'cp-del-help' : undefined}
            >
              <Trash2 className="h-3.5 w-3.5" /> Elimina cliente
            </button>
            {jobCount > 0 && <span id="cp-del-help" className="text-xs text-ink-faint">Ha dei lavori: uniscilo a un altro cliente per eliminarlo.</span>}
          </div>
        )}
      </div>
    </section>
  );
}
