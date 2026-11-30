import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

/**
 * Anagrafica clienti: schede con ID, modificabili in ogni campo. I lavori puntano alla scheda con clientId;
 * clientName nei lavori resta come copia del nome (compatibilità) e si aggiorna quando il cliente viene rinominato.
 */

export interface Client {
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
  createdAt: string;
  updatedAt: string;
  version: number;
}

export interface ClientStats { jobs: number; openJobs: number; total: number; paid: number; due: number; lastJobAt: string }

type QuoteLike = Record<string, unknown> & { id: string; clientName?: string; clientId?: string; clientContact?: string; status?: string; totalCalculated?: number; payments?: Array<{ amount: number }>; savedAt?: string };

const dataDir = path.join(process.cwd(), 'data');
const filePath = path.join(dataDir, 'clients.json');
const quotesPath = path.join(dataDir, 'quotes.json');

const norm = (s: unknown) => String(s ?? '').trim().toLowerCase();

function readJson<T>(file: string, fallback: T): T {
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf-8')) as T;
  } catch { /* file danneggiato */ }
  return fallback;
}

function writeJson(file: string, value: unknown) {
  if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

function blank(name: string): Client {
  const now = new Date().toISOString();
  return { id: crypto.randomUUID(), name: name.trim() || 'Senza nome', company: '', vatNumber: '', taxCode: '', email: '', phone: '', address: '', contacts: [], notes: '', tags: [], createdAt: now, updatedAt: now, version: 1 };
}

function readQuotesRaw(): QuoteLike[] {
  const q = readJson<QuoteLike[]>(quotesPath, []);
  return Array.isArray(q) ? q : [];
}

/**
 * Legge le schede e tiene allineati i lavori: converte il vecchio formato (profili per nome),
 * crea una scheda per ogni nome cliente senza scheda e collega i lavori con clientId.
 */
export function readClients(): Client[] {
  const raw = readJson<unknown>(filePath, []);
  let clients: Client[];
  let changed = false;
  if (Array.isArray(raw)) {
    clients = raw as Client[];
  } else {
    // Formato precedente: { "nome": { name, company, contacts, address, notes, tags } }
    clients = Object.values((raw || {}) as Record<string, Partial<Client>>).map(p => ({
      ...blank(String(p.name || '')),
      company: String(p.company || ''),
      address: String(p.address || ''),
      notes: String(p.notes || ''),
      tags: Array.isArray(p.tags) ? p.tags : [],
      contacts: Array.isArray(p.contacts) ? p.contacts : [],
    }));
    for (const c of clients) {
      const email = c.contacts.find(x => x.value.includes('@'));
      const phone = c.contacts.find(x => /\d{6,}/.test(x.value.replace(/\D/g, '')) && !x.value.includes('@'));
      if (email) c.email = email.value;
      if (phone) c.phone = phone.value;
    }
    changed = true;
  }

  const byName = new Map(clients.map(c => [norm(c.name), c]));
  const byId = new Map(clients.map(c => [c.id, c]));
  const quotes = readQuotesRaw();
  let quotesChanged = false;
  for (const q of quotes) {
    if (q.clientId && byId.has(String(q.clientId))) continue;
    const name = String(q.clientName || '').trim();
    if (!name) continue;
    let c = byName.get(norm(name));
    if (!c) {
      c = blank(name);
      const contact = String(q.clientContact || '').trim();
      if (contact.includes('@')) c.email = contact; else if (contact) c.phone = contact;
      clients.push(c);
      byName.set(norm(name), c);
      byId.set(c.id, c);
      changed = true;
    }
    q.clientId = c.id;
    quotesChanged = true;
  }
  if (changed) writeJson(filePath, clients);
  if (quotesChanged) writeJson(quotesPath, quotes);
  return clients;
}

export function writeClients(clients: Client[]) {
  writeJson(filePath, clients);
}

export function getClient(id: string) {
  return readClients().find(c => c.id === id) || null;
}

export function findClientByName(name: string) {
  return readClients().find(c => norm(c.name) === norm(name)) || null;
}

export function clientStats(clientId: string, quotes = readQuotesRaw()): ClientStats {
  const mine = quotes.filter(q => q.clientId === clientId);
  let total = 0, paid = 0, due = 0, openJobs = 0, lastJobAt = '';
  for (const q of mine) {
    const t = Number(q.totalCalculated) || 0;
    const p = (q.payments || []).reduce((s, x) => s + (Number(x.amount) || 0), 0);
    total += t;
    paid += q.status === 'saldato' ? Math.max(p, t) : p;
    if (q.status !== 'saldato') { due += Math.max(0, t - p); openJobs++; }
    if (String(q.savedAt || '') > lastJobAt) lastJobAt = String(q.savedAt || '');
  }
  const r = (v: number) => Math.round(v * 100) / 100;
  return { jobs: mine.length, openJobs, total: r(total), paid: r(paid), due: r(due), lastJobAt };
}

const str = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max);

export function sanitizeClientInput(input: Record<string, unknown>, prev?: Client): Omit<Client, 'id' | 'createdAt' | 'updatedAt' | 'version'> {
  const pick = <K extends keyof Client>(k: K, max: number) => (input[k] !== undefined ? str(input[k], max) : String(prev?.[k] ?? ''));
  return {
    name: pick('name', 120),
    company: pick('company', 160),
    vatNumber: pick('vatNumber', 30),
    taxCode: pick('taxCode', 30),
    email: pick('email', 160),
    phone: pick('phone', 60),
    address: pick('address', 300),
    notes: input.notes !== undefined ? String(input.notes ?? '').slice(0, 5000) : prev?.notes || '',
    contacts: Array.isArray(input.contacts)
      ? (input.contacts as Array<{ label?: unknown; value?: unknown }>).map(c => ({ label: str(c.label, 30), value: str(c.value, 160) })).filter(c => c.value).slice(0, 20)
      : prev?.contacts || [],
    tags: Array.isArray(input.tags) ? (input.tags as unknown[]).map(t => str(t, 30)).filter(Boolean).slice(0, 20) : prev?.tags || [],
  };
}

export function createClient(input: Record<string, unknown>): Client | { error: string; status: number } {
  const clients = readClients();
  const data = sanitizeClientInput(input);
  if (!data.name) return { error: 'Il nome del cliente è obbligatorio', status: 400 };
  if (clients.some(c => norm(c.name) === norm(data.name))) return { error: `Esiste già un cliente "${data.name}"`, status: 409 };
  const c: Client = { ...blank(data.name), ...data };
  writeClients([...clients, c]);
  return c;
}

/** Modifica una scheda; se cambia il nome lo aggiorna anche nei lavori collegati. */
export function updateClient(id: string, input: Record<string, unknown>): { client: Client; renamedJobs: number } | { error: string; status: number } {
  const clients = readClients();
  const c = clients.find(x => x.id === id);
  if (!c) return { error: 'Cliente non trovato', status: 404 };
  const data = sanitizeClientInput(input, c);
  if (!data.name) return { error: 'Il nome del cliente è obbligatorio', status: 400 };
  if (clients.some(x => x.id !== id && norm(x.name) === norm(data.name))) {
    return { error: `Esiste già un cliente "${data.name}": usa "Unisci" per accorparli`, status: 409 };
  }
  const renamed = data.name !== c.name;
  Object.assign(c, data, { updatedAt: new Date().toISOString(), version: (c.version || 1) + 1 });
  writeClients(clients);
  let renamedJobs = 0;
  if (renamed) {
    const quotes = readQuotesRaw();
    for (const q of quotes) if (q.clientId === id) { q.clientName = c.name; renamedJobs++; }
    if (renamedJobs) writeJson(quotesPath, quotes);
  }
  return { client: c, renamedJobs };
}

/** Unisce `fromId` in `intoId`: lavori spostati, recapiti ed etichette uniti, note accodate, scheda di origine eliminata. */
export function mergeClients(fromId: string, intoId: string): { client: Client; movedJobs: number } | { error: string; status: number } {
  if (fromId === intoId) return { error: 'Scegli due clienti diversi', status: 400 };
  const clients = readClients();
  const from = clients.find(c => c.id === fromId);
  const into = clients.find(c => c.id === intoId);
  if (!from || !into) return { error: 'Cliente non trovato', status: 404 };
  for (const k of ['company', 'vatNumber', 'taxCode', 'email', 'phone', 'address'] as const) if (!into[k] && from[k]) into[k] = from[k];
  const seen = new Set(into.contacts.map(c => norm(c.value)));
  for (const c of from.contacts) if (!seen.has(norm(c.value))) into.contacts.push(c);
  into.tags = [...new Set([...into.tags, ...from.tags])];
  if (from.notes.trim()) into.notes = [into.notes.trim(), `Da ${from.name}: ${from.notes.trim()}`].filter(Boolean).join('\n\n');
  into.updatedAt = new Date().toISOString();
  into.version = (into.version || 1) + 1;
  writeClients(clients.filter(c => c.id !== fromId));
  const quotes = readQuotesRaw();
  let movedJobs = 0;
  for (const q of quotes) if (q.clientId === fromId) { q.clientId = intoId; q.clientName = into.name; movedJobs++; }
  if (movedJobs) writeJson(quotesPath, quotes);
  return { client: into, movedJobs };
}

/** Elimina una scheda senza lavori; con lavori serve unirla prima a un altro cliente. */
export function deleteClient(id: string): { ok: true } | { error: string; status: number } {
  const clients = readClients();
  if (!clients.some(c => c.id === id)) return { error: 'Cliente non trovato', status: 404 };
  const jobs = readQuotesRaw().filter(q => q.clientId === id).length;
  if (jobs) return { error: `Il cliente ha ${jobs} lavori: uniscilo a un altro cliente prima di eliminarlo`, status: 409 };
  writeClients(clients.filter(c => c.id !== id));
  return { ok: true };
}

/** Collega un lavoro alla scheda: per clientId se valido, altrimenti per nome (creando la scheda se manca). */
export function attachClient(q: QuoteLike, clients = readClients()): { created?: Client } {
  if (q.clientId) {
    const c = clients.find(x => x.id === q.clientId);
    if (c) { q.clientName = c.name; return {}; }
  }
  const name = String(q.clientName || '').trim();
  if (!name) { delete q.clientId; return {}; }
  let c = clients.find(x => norm(x.name) === norm(name));
  let created: Client | undefined;
  if (!c) {
    c = blank(name);
    const contact = String(q.clientContact || '').trim();
    if (contact.includes('@')) c.email = contact; else if (contact) c.phone = contact;
    clients.push(c);
    created = c;
  }
  q.clientId = c.id;
  q.clientName = c.name;
  return { created };
}
