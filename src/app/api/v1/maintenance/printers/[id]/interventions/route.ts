import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { readPrinters, writePrinters, touchPrinter, type InterventionType, type MaintenanceLog } from '@/lib/maintenanceStore';
import { readInventoryFile, adjustHardware, matchHardware } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { err, unauthorized, idempotent, readJsonBody } from '@/lib/apiHelpers';
import { logActivity } from '@/lib/activity';

const TYPES: InterventionType[] = ['nozzle', 'lubrificazione', 'pulizia', 'cinghie', 'altro'];
const DEFAULT_TEXT: Record<InterventionType, string> = {
  nozzle: 'Sostituzione ugello',
  lubrificazione: 'Lubrificazione guide e viti',
  pulizia: 'Pulizia',
  cinghie: 'Controllo tensione cinghie',
  altro: 'Intervento di manutenzione',
};

/** GET: interventi della stampante, dal più recente. */
export async function GET(request: NextRequest, ctx: RouteContext<'/api/v1/maintenance/printers/[id]/interventions'>) {
  if (!requestActor(request)) return unauthorized();
  const { id } = await ctx.params;
  const p = readPrinters().find(x => x.id === id);
  if (!p) return err(404, 'Stampante non trovata');
  return NextResponse.json({ items: p.logs || [] });
}

/**
 * POST { type: nozzle|lubrificazione|pulizia|cinghie|altro, description?, nozzleType?, resetCounter?: true,
 *        parts?: [{ hardwareId? | name?, qty }] }
 * Registra l'intervento, azzera il contatore corrispondente (ugello, lubrificazione, cinghie) e scarica i ricambi dal magazzino.
 */
export async function POST(request: NextRequest, ctx: RouteContext<'/api/v1/maintenance/printers/[id]/interventions'>) {
  const actor = requestActor(request);
  if (!actor) return unauthorized();
  const { id } = await ctx.params;
  const { text, json: b } = await readJsonBody(request);
  if (!b) return err(400, 'Corpo JSON mancante o non valido');
  return idempotent(request, actor, text, async () => {
    const list = readPrinters();
    const p = list.find(x => x.id === id);
    if (!p) return err(404, 'Stampante non trovata');
    const type = String(b.type || 'altro') as InterventionType;
    if (!TYPES.includes(type)) return err(400, `type ammessi: ${TYPES.join(', ')}`);

    // Ricambi: tutti devono esistere e avere quantità valida prima di scaricare qualcosa
    const inv = readInventoryFile();
    const parts: Array<{ name: string; qty: number; hardwareId?: string }> = [];
    for (const raw of Array.isArray(b.parts) ? b.parts : []) {
      const qty = Number(raw?.qty);
      if (!(qty > 0)) return err(400, 'Ogni ricambio richiede qty maggiore di zero');
      const hw = matchHardware({ name: String(raw?.name || ''), hardwareId: raw?.hardwareId ? String(raw.hardwareId) : undefined }, inv.hardware.filter(h => !h.archived));
      if (raw?.hardwareId && !hw) return err(404, `Componente ${raw.hardwareId} non trovato`);
      parts.push({ name: hw?.name || String(raw?.name || 'Ricambio').slice(0, 120), qty, ...(hw ? { hardwareId: hw.id } : {}) });
    }

    const reset = b.resetCounter !== false;
    if (reset) {
      if (type === 'nozzle') p.nozzleInstalledAtHours = p.totalPrintHours;
      if (type === 'lubrificazione') p.lastLubricationHours = p.totalPrintHours;
      if (type === 'cinghie') p.lastBeltsCheckHours = p.totalPrintHours;
    }
    if (type === 'nozzle' && b.nozzleType) p.nozzleType = String(b.nozzleType).slice(0, 60);
    const log: MaintenanceLog = {
      id: `log-${crypto.randomUUID()}`,
      date: new Date().toLocaleDateString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }),
      printerId: p.id,
      type,
      description: String(b.description || DEFAULT_TEXT[type]).slice(0, 500),
      hoursAtLog: p.totalPrintHours,
      ...(parts.length ? { parts } : {}),
      by: actor.label,
    };
    p.logs = [log, ...(p.logs || [])];
    touchPrinter(p);
    writePrinters(list);

    const inventory = [];
    for (const part of parts) {
      if (!part.hardwareId) continue;
      const c = adjustHardware(part.hardwareId, -part.qty, { type: 'scarico_lavoro', note: `Ricambio per ${p.name}: ${log.description}`, user: actor.user, apiKey: actor.apiKey });
      if (c) inventory.push(c);
    }
    logActivity(actor.label, 'manutenzione', p.id, `Intervento su ${p.name}: ${log.description}`);
    return NextResponse.json({ success: true, intervention: log, printer: p, inventory }, { status: 201 });
  });
}
