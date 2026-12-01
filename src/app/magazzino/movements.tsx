'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { History, X } from 'lucide-react';

export interface MovementRow {
  id: string;
  date: string;
  spoolId?: string;
  hardwareId?: string;
  deltaGrams?: number | null;
  deltaQty?: number | null;
  balanceAfter: number;
  type: string;
  quoteId?: string;
  user?: string;
  apiKey?: string;
  note?: string;
}

export interface SpoolRef {
  id: string;
  brand: string;
  material: string;
  color: string;
}

export const MOVEMENT_LABELS: Record<string, string> = {
  scarico_lavoro: 'Scarico lavoro',
  reintegro: 'Reintegro',
  pesata: 'Pesata',
  correzione_manuale: 'Correzione',
  nuova_bobina: 'Nuova bobina',
  scarto: 'Scarto',
  archiviazione: 'Archiviazione',
  nuovo_componente: 'Nuovo componente',
};

export const spoolLabel = (s: SpoolRef) => [s.brand, s.material, s.color].filter(Boolean).join(' ');

const fmt1 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const fmtDate = new Intl.DateTimeFormat('it-IT', { dateStyle: 'short', timeStyle: 'short' });

interface Filters { spoolId?: string; type?: string; from?: string; to?: string }

/** Carica i movimenti dalla stessa sorgente dell'API pubblica (limit 200). */
function useMovements(filters: Filters) {
  const { spoolId, type, from, to } = filters;
  const qs = new URLSearchParams({ limit: '200' });
  if (spoolId) qs.set('spoolId', spoolId);
  if (type) qs.set('type', type);
  if (from) qs.set('from', from);
  if (to) qs.set('to', `${to}T23:59:59`);
  const query = qs.toString();
  // Il risultato è legato alla query che l'ha prodotto: se la query cambia, siamo in caricamento
  const [state, setState] = useState<{ query: string; error: string; items: MovementRow[] } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(`/api/v1/inventory/movements?${query}`, { signal: ctrl.signal })
      .then(async r => {
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d?.error || `Errore ${r.status}`);
        setState({ query, error: '', items: Array.isArray(d.items) ? d.items : [] });
      })
      .catch(e => { if (e?.name !== 'AbortError') setState({ query, error: e?.message || 'Errore di caricamento', items: [] }); });
    return () => ctrl.abort();
  }, [query]);
  const ready = state?.query === query;
  return { loading: !ready, error: ready ? state.error : '', items: ready ? state.items : [] };
}

const miniBadge = 'inline-block text-[10px] px-1.5 py-px rounded';

function MovementsTable({ items, loading, error, spools, showSpool, emptyText, shadow }: {
  items: MovementRow[]; loading: boolean; error: string; spools: SpoolRef[];
  showSpool: boolean; emptyText: string; shadow: boolean;
}) {
  const cols = showSpool ? 7 : 6;
  const byId = new Map(spools.map(s => [s.id, s]));
  const th = 'px-3.5 py-3 font-semibold border-b border-line sticky top-0 bg-sunken whitespace-nowrap';
  const td = 'px-3.5 py-3 border-t border-line align-top';
  return (
    <div className={`bg-surface border border-line rounded-xl overflow-auto ${shadow ? 'shadow-lg' : ''}`}>
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-sunken text-ink-muted text-[11px]">
          <tr>
            <th className={th}>Data</th>
            {showSpool && <th className={th}>Bobina</th>}
            <th className={th}>Tipo</th>
            <th className={`${th} text-right`}>Grammi</th>
            <th className={`${th} text-right`}>Residuo</th>
            <th className={th}>Nota</th>
            <th className={th}>Da</th>
          </tr>
        </thead>
        <tbody className="[&>tr:first-child>td]:border-t-0">
          {loading ? (
            <tr><td colSpan={cols} className={`${td} text-ink-faint`}>Caricamento…</td></tr>
          ) : error ? (
            <tr><td colSpan={cols} className={`${td} text-danger-ink`}>{error}</td></tr>
          ) : items.length === 0 ? (
            <tr><td colSpan={cols} className={`${td} text-center py-12 text-ink-faint`}>{emptyText}</td></tr>
          ) : items.map(m => {
            const s = m.spoolId ? byId.get(m.spoolId) : undefined;
            const delta = m.deltaGrams ?? m.deltaQty ?? 0;
            const tone = delta > 0 ? 'text-accent-ink' : delta < 0 ? 'text-danger-ink' : 'text-ink';
            const d = new Date(m.date);
            return (
              <tr key={m.id} className="hover:bg-raised">
                <td className={`${td} font-mono tabular-nums whitespace-nowrap`}>{Number.isNaN(d.getTime()) ? m.date : fmtDate.format(d)}</td>
                {showSpool && <td className={`${td} font-medium`}>{s ? spoolLabel(s) : (m.spoolId || m.hardwareId || '—')}</td>}
                <td className={td}><span className={`${miniBadge} bg-raised text-ink-muted whitespace-nowrap`}>{MOVEMENT_LABELS[m.type] || m.type}</span></td>
                <td className={`${td} font-mono font-semibold text-right whitespace-nowrap ${tone}`}>{delta > 0 ? '+' : ''}{fmt1.format(delta)}</td>
                <td className={`${td} font-mono text-right whitespace-nowrap`}>{fmt1.format(Number(m.balanceAfter) || 0)}</td>
                <td className={td}>
                  {m.note}
                  {m.quoteId && (
                    <Link href={`/preventivi?cerca=${encodeURIComponent(m.quoteId)}`} className={`${miniBadge} bg-info-soft text-info-ink ${m.note ? 'ml-1.5' : ''} hover:underline`}>
                      lavoro {m.quoteId}
                    </Link>
                  )}
                </td>
                <td className={`${td} text-ink-faint text-[11px]`}>{[m.user, m.apiKey].filter(Boolean).join(' · ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const control = 'h-7 bg-surface border border-line-strong rounded-lg px-2 py-1 text-[11px] text-ink outline-none focus:border-accent';

/** Scheda "Movimenti": filtri + tabella di tutti i movimenti di magazzino. */
export function MovementsTab({ spools }: { spools: SpoolRef[] }) {
  const [filters, setFilters] = useState<Filters>({});
  const { loading, error, items } = useMovements(filters);
  const set = (k: keyof Filters) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) =>
    setFilters(f => ({ ...f, [k]: e.target.value || undefined }));
  return (
    <div className="flex-1 min-h-0 flex flex-col gap-2">
      <div className="flex-shrink-0 flex flex-wrap items-center gap-2">
        <select value={filters.spoolId || ''} onChange={set('spoolId')} className={control}>
          <option value="">Tutte le bobine</option>
          {spools.map(s => <option key={s.id} value={s.id}>{spoolLabel(s)}</option>)}
        </select>
        <select value={filters.type || ''} onChange={set('type')} className={control}>
          <option value="">Tutti i tipi</option>
          {Object.entries(MOVEMENT_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
        </select>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          Dal <input type="date" value={filters.from || ''} onChange={set('from')} className={control} />
        </label>
        <label className="flex items-center gap-1.5 text-[11px] text-ink-muted">
          Al <input type="date" value={filters.to || ''} onChange={set('to')} className={control} />
        </label>
      </div>
      <div className="flex-1 min-h-0 flex flex-col">
        <MovementsTable items={items} loading={loading} error={error} spools={spools} showSpool emptyText="Nessun movimento con questi filtri." shadow />
      </div>
    </div>
  );
}

/** Modale "Storico Bobina": movimenti della singola bobina. */
export function SpoolHistoryModal({ spool, onClose }: { spool: SpoolRef; onClose: () => void }) {
  const { loading, error, items } = useMovements({ spoolId: spool.id });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div className="fixed inset-0 bg-scrim z-50 flex items-center justify-center p-4 animate-in fade-in duration-200" onClick={onClose}>
      <div className="bg-surface border border-line rounded-xl w-full max-w-3xl max-h-[90vh] overflow-y-auto shadow-lg p-6 space-y-5" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between pb-3 border-b border-line">
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-accent-soft border border-accent-line rounded-xl">
              <History className="w-5 h-5 text-accent-ink" />
            </div>
            <div>
              <h2 className="text-base font-bold text-ink">Storico Bobina</h2>
              <p className="text-xs text-ink-muted">{spoolLabel(spool)}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 hover:bg-raised rounded-lg text-ink-muted hover:text-ink transition-colors" title="Chiudi">
            <X className="w-5 h-5" />
          </button>
        </div>
        <MovementsTable items={items} loading={loading} error={error} spools={[spool]} showSpool={false} emptyText="Nessun movimento." shadow={false} />
      </div>
    </div>
  );
}
