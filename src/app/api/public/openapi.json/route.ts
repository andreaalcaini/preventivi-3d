import { NextRequest, NextResponse } from 'next/server';
import pkg from '../../../../../package.json';
import { RESOURCES } from '@/lib/apiScopes';
import { requestOrigin } from '@/lib/requestOrigin';
import { WEBHOOK_EVENTS } from '@/lib/webhooks';

/**
 * Specifica OpenAPI 3.1 dell'API per integrazioni. Pubblica (non contiene dati):
 * la importano ChatGPT Actions, agenti MCP con bridge OpenAPI, n8n, LangChain e simili.
 */
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  const statusEnum = ['richiesta', 'in_attesa', 'in_stampa', 'pronto', 'saldato'];
  const movementTypes = ['scarico_lavoro', 'reintegro', 'pesata', 'correzione_manuale', 'nuova_bobina', 'nuovo_componente', 'scarto', 'archiviazione'];
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` });
  const json = (schema: object) => ({ 'application/json': { schema } });
  const obj = (properties: Record<string, object>, required?: string[]) => ({ type: 'object', properties, ...(required ? { required } : {}) });
  const arr = (items: object) => ({ type: 'array', items });
  const S = { type: 'string' }, N = { type: 'number' }, I = { type: 'integer' }, B = { type: 'boolean' };
  const nullable = (t: string) => ({ type: [t, 'null'] });
  const E = ref('Error');
  const errors = {
    '400': { description: 'Dati non validi', content: json(E) },
    '401': { description: 'Chiave mancante, non valida, revocata o scaduta', content: json(E) },
    '403': { description: 'Permesso mancante o IP non consentito', content: json(E) },
    '404': { description: 'Risorsa non trovata', content: json(E) },
    '429': { description: 'Limite di richieste al minuto superato (vedi Retry-After)', content: json(E) },
  };
  const conflict = { '409': { description: 'Conflitto: versione cambiata (If-Match), duplicato, tara mancante o Idempotency-Key riusata con un corpo diverso', content: json(E) } };
  const pathId = (name = 'id', description?: string) => ({ name, in: 'path', required: true, schema: S, ...(description ? { description } : {}) });
  const ifMatch = { name: 'If-Match', in: 'header', schema: S, description: 'ETag letto in precedenza (es. W/"id-3"): se la risorsa è cambiata nel frattempo risponde 409' };
  const idem = { name: 'Idempotency-Key', in: 'header', schema: S, description: 'Chiave univoca della richiesta: ripetendola entro 24 ore si riceve la stessa risposta senza duplicati' };
  const q = (name: string, schema: object, description?: string) => ({ name, in: 'query', schema, ...(description ? { description } : {}) });
  const body = (schema: object, required = true) => ({ required, content: json(schema) });
  const ok = (schema: object, description = 'OK', code = '200') => ({ [code]: { description, content: json(schema) } });
  const op = (operationId: string, summary: string, scope: string, extra: { description?: string; parameters?: object[]; requestBody?: object; responses?: object } = {}) => ({
    operationId,
    summary,
    description: [extra.description, `Permesso richiesto: \`${scope}\`.`].filter(Boolean).join('\n\n'),
    'x-required-scope': scope,
    ...(extra.parameters ? { parameters: extra.parameters } : {}),
    ...(extra.requestBody ? { requestBody: extra.requestBody } : {}),
    responses: { ...(extra.responses || { '200': { description: 'OK' } }), ...errors },
  });

  const quoteInput = obj({
    name: S, clientId: S, clientName: S, clientContact: S, description: S, notes: S, makerWorldUrl: S,
    material: S, color: S, spoolId: { ...S, description: 'Bobina da usare: imposta materiale e costo al kg' }, spoolCost: { ...N, description: 'Costo bobina €/kg' },
    weight: { ...N, description: 'Grammi per pezzo' }, weightGrams: { ...N, description: 'Alias di weight' }, purgeWeight: N,
    hours: I, mins: I, printTimeMinutes: { ...N, description: 'Alternativa a hours/mins' }, prepMins: N, postMins: N,
    quantity: { type: 'integer', minimum: 1 }, pricingType: { type: 'string', enum: ['amico', 'collega', 'commerciale'] },
    roundingMode: { type: 'string', enum: ['none', 'up', 'nearest'] }, cadCost: N, urgencyCost: N, discount: N,
    extraBom: arr(obj({ name: S, qty: N, cost: N, hardwareId: { ...S, description: 'Componente di magazzino: scaricato quando il lavoro va in stampa' }, code: S })),
    status: { type: 'string', enum: statusEnum }, totalCalculated: { ...N, description: 'Prezzo forzato; se assente viene calcolato' },
  });
  const inventoryChanges = { ...arr(ref('StockChange')), description: 'Movimenti di magazzino generati dalla richiesta' };

  const spec = {
    openapi: '3.1.0',
    info: {
      title: 'Preventivi 3D API',
      version: pkg.version,
      description: [
        'API del gestionale di stampa 3D: lavori e preventivi con file e stime, clienti, magazzino con pesate e movimenti, manutenzione, pagamenti registrati, webhook e statistiche.',
        'Autenticazione con una chiave personale creata in Integrazioni API: header `Authorization: Bearer p3d_...` oppure `X-API-Key`.',
        'Ogni chiave ha permessi per risorsa (`risorsa:read` / `risorsa:write`), può essere limitata a indirizzi IP e ha un limite di richieste al minuto (`X-RateLimit-Limit`, `X-RateLimit-Remaining`).',
        'Concorrenza: le risorse modificabili restituiscono `ETag`; inviandolo in `If-Match` una modifica concorrente risponde 409. Le creazioni accettano `Idempotency-Key`.',
        'Gli ID sono stringhe stabili (UUID per bobine, componenti e clienti).',
        'Webhook: corpo JSON firmato con `X-P3D-Signature: sha256=<HMAC-SHA256 del corpo grezzo con il segreto>`, più `X-P3D-Event`, `X-P3D-Delivery`, `X-P3D-Timestamp`.',
        'Chiama prima `getMe` per sapere quali permessi ha la chiave.',
        `Permessi disponibili: ${RESOURCES.map(r => `${r.id} (${r.actions.join('/')}): ${r.description}`).join(' | ')}`,
      ].join('\n\n'),
    },
    servers: [{ url: origin }],
    security: [{ bearerAuth: [] }, { apiKeyHeader: [] }],
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', description: 'Chiave API p3d_...' },
        apiKeyHeader: { type: 'apiKey', in: 'header', name: 'X-API-Key' },
      },
      schemas: {
        Error: obj({ error: S }, ['error']),
        QuoteSummary: obj({
          id: S, name: S, clientId: S, clientName: S, clientContact: S, material: S, quantity: I, weightGrams: N, printTimeMinutes: N,
          total: { ...N, description: 'Prezzo totale in euro' }, status: { type: 'string', enum: statusEnum }, savedAt: S, updatedAt: S, version: I,
        }),
        Quote: { ...obj({
          id: S, name: S, clientId: S, clientName: S, status: { type: 'string', enum: statusEnum }, material: S, spoolId: nullable('string'),
          weight: N, purgeWeight: N, hours: I, mins: I, printTimeMinutes: N, quantity: I, pricingType: S, extraBom: arr(obj({})),
          totalCalculated: N, total: N, estimatedProfit: N, inventoryDeducted: B, payments: arr(ref('Payment')),
          createdAt: S, updatedAt: S, savedAt: S, version: I,
        }), additionalProperties: true },
        Totals: obj({
          total: N, unitPrice: N, estimatedProfit: N, printTimeMinutes: N, quantity: I,
          costs: obj({ material: N, energy: N, wear: N, labor: N, hardware: N, services: N, subtotal: N, withRisk: N, discount: N, rounding: N }),
        }),
        StockChange: obj({ spoolId: S, hardwareId: S, deltaGrams: N, deltaQty: N, balanceAfter: N, reason: S }),
        Movement: obj({ id: S, date: S, spoolId: S, hardwareId: S, deltaGrams: N, deltaQty: N, balanceAfter: N, type: { type: 'string', enum: movementTypes }, quoteId: S, user: S, apiKey: S, note: S }),
        Spool: obj({
          id: S, brand: S, material: S, color: S, colorHex: nullable('string'), cost: { ...N, description: '€ per bobina' }, weightTotal: N,
          weightRemaining: { ...N, description: 'Grammi netti residui' }, spoolTypeId: nullable('string'), spoolTypeName: nullable('string'),
          tareGrams: { type: ['number', 'null'], description: 'Peso della bobina vuota' }, lowStock: B, notes: S, archived: B, createdAt: S, updatedAt: S, version: I,
        }),
        SpoolInput: obj({ brand: S, material: S, color: S, colorHex: S, cost: N, weightTotal: N, weightRemaining: N, spoolTypeId: S, tareGrams: N, notes: S }),
        SpoolType: obj({ id: S, name: S, brand: S, tareGrams: N, material: { type: 'string', enum: ['plastica', 'cartone', 'riutilizzabile', 'altro'] }, reusable: B, description: S }),
        Hardware: obj({ id: S, name: S, code: S, qty: N, cost: N, minQty: N, lowStock: B, archived: B, createdAt: S, updatedAt: S, version: I }),
        WeighResult: obj({ spoolId: S, grossWeight: N, tareGrams: N, netWeight: N, previous: N, deltaGrams: N }),
        Client: obj({
          id: S, name: S, company: S, vatNumber: S, taxCode: S, email: S, phone: S, address: S,
          contacts: arr(obj({ label: S, value: S })), notes: S, tags: arr(S), createdAt: S, updatedAt: S, version: I,
          stats: obj({ jobs: I, openJobs: I, total: N, paid: N, due: N, lastJobAt: S }),
        }),
        ClientInput: obj({ name: S, company: S, vatNumber: S, taxCode: S, email: S, phone: S, address: S, contacts: arr(obj({ label: S, value: S })), notes: S, tags: arr(S) }),
        Payment: obj({ id: S, amount: N, date: { ...S, format: 'date' }, method: S, note: S, recordedAt: S, by: S }),
        QuoteFile: obj({ id: S, name: S, kind: { type: 'string', enum: ['model', 'sliced', 'image', 'other'] }, size: I, mime: S, uploadedAt: S, uploadedBy: S, url: S, readOnly: B }),
        PlateAnalysis: obj({
          slicer: S, totalWeightGrams: N, totalPrintTimeMinutes: N, material: S, multiColor: B,
          plates: arr(obj({ index: I, name: S, weightGrams: N, printTimeMinutes: N, filament: S, filaments: arr(obj({})), objects: arr(S) })),
        }),
        PrintLog: obj({ id: S, printerId: S, plate: nullable('integer'), start: S, end: S, minutes: N, outcome: { type: 'string', enum: ['ok', 'fallita', 'annullata'] }, grams: N, spoolId: nullable('string'), note: S, recordedAt: S, by: S }),
        Printer: { ...obj({
          id: S, name: S, model: S, nozzleType: S, totalPrintHours: N, nozzleInstalledAtHours: N, nozzleLifespanHours: N,
          lastLubricationHours: N, lubricationIntervalHours: N, lastBeltsCheckHours: N, beltsCheckIntervalHours: N,
          status: { type: 'string', enum: ['operativa', 'in_manutenzione', 'ferma'] }, notes: S, logs: arr(ref('Intervention')), version: I,
        }) },
        Intervention: obj({ id: S, date: S, printerId: S, type: { type: 'string', enum: ['nozzle', 'lubrificazione', 'pulizia', 'cinghie', 'altro'] }, description: S, hoursAtLog: N, parts: arr(obj({ name: S, qty: N, hardwareId: S })), by: S }),
        Webhook: obj({ id: S, url: S, events: arr({ type: 'string', enum: [...WEBHOOK_EVENTS] }), active: B, description: S, createdAt: S, createdBy: S, secretPreview: S, failures: I, lastDelivery: { type: ['object', 'null'] } }),
        AuditEvent: obj({ at: S, method: S, path: S, ip: S, status: { ...I, description: 'Esito del controllo di accesso (200 = autorizzata, 401/403/429 = rifiutata)' }, keyId: S, keyName: S, owner: S }),
      },
    },
    paths: {
      '/api/v1/me': {
        get: op('getMe', 'Identità della chiave, proprietario e permessi effettivi', 'nessuno (basta una chiave valida)'),
      },

      /* ---------------- lavori ---------------- */
      '/api/v1/quotes': {
        get: op('listQuotes', 'Elenca lavori e preventivi, dal più recente', 'quotes:read', {
          parameters: [
            q('status', { type: 'string', enum: statusEnum }), q('client', S, 'Filtro parziale sul nome cliente'), q('clientId', S),
            q('q', S, 'Ricerca su nome, materiale e cliente'), q('limit', { type: 'integer', minimum: 1, maximum: 500, default: 50 }),
          ],
          responses: ok(obj({ total: I, items: arr(ref('QuoteSummary')) }), 'Elenco'),
        }),
        post: op('createQuote', 'Crea un lavoro completo (calcola il prezzo se totalCalculated manca)', 'quotes:write', {
          description: 'Con stato in_stampa o saldato scarica subito bobina e componenti. Il cliente si indica con clientId oppure clientName (la scheda viene creata se manca).',
          parameters: [idem], requestBody: body({ ...quoteInput, required: ['name'] }),
          responses: { ...ok(obj({ success: B, id: S, trackingUrl: S, quote: ref('Quote'), totals: ref('Totals'), inventory: inventoryChanges }), 'Creato', '201'), ...conflict },
        }),
      },
      '/api/v1/quotes/estimate': {
        post: op('estimateQuote', 'Calcola prezzo, costi e utile senza salvare nulla', 'quotes:read', {
          requestBody: body(quoteInput), responses: ok({ ...ref('Totals') }),
        }),
      },
      '/api/v1/quotes/{id}': {
        parameters: [pathId()],
        get: op('getQuote', 'Dettaglio completo di un lavoro (costi, distinta, file, pagamenti)', 'quotes:read', { responses: ok(ref('Quote')) }),
        patch: op('updateQuote', 'Modifica qualsiasi campo del lavoro', 'quotes:write', {
          description: 'Se il lavoro aveva già scaricato il magazzino, le differenze di peso, bobina o componenti vengono riconciliate (scarico o reintegro del solo delta) e riportate in `inventory`. `?recalculate=true` ricalcola il prezzo.',
          parameters: [ifMatch, q('recalculate', B)], requestBody: body(quoteInput),
          responses: { ...ok(obj({ success: B, changed: arr(S), quote: ref('Quote'), inventory: inventoryChanges, totals: ref('Totals') })), ...conflict },
        }),
        delete: op('deleteQuote', 'Elimina il lavoro, reintegra il magazzino e lo archivia', 'quotes:write', {
          responses: ok(obj({ success: B, archived: B, inventory: inventoryChanges })),
        }),
      },
      '/api/v1/quotes/{id}/recalculate': {
        parameters: [pathId()],
        post: op('recalculateQuote', 'Ricalcola il prezzo con le impostazioni attuali del calcolatore', 'quotes:write', {
          parameters: [ifMatch], responses: { ...ok(obj({ success: B, previousTotal: N, totals: ref('Totals'), quote: ref('Quote') })), ...conflict },
        }),
      },
      '/api/v1/quotes/{id}/duplicate': {
        parameters: [pathId()],
        post: op('duplicateQuote', 'Duplica il lavoro (file compresi) come nuova richiesta', 'quotes:write', {
          parameters: [idem], requestBody: body(obj({ name: S, clientId: S, clientName: S, quantity: I }), false),
          responses: ok(obj({ success: B, quote: ref('Quote') }), 'Creato', '201'),
        }),
      },
      '/api/v1/quotes/{id}/history': {
        parameters: [pathId()],
        get: op('getQuoteHistory', 'Storico: modifiche, cambi di stato e movimenti di magazzino del lavoro', 'quotes:read', {
          responses: ok(obj({ id: S, createdAt: S, updatedAt: S, version: I, events: arr(obj({ date: S, user: S, area: S, description: S })), inventoryMovements: arr(ref('Movement')) })),
        }),
      },
      '/api/v1/quotes/{id}/files': {
        parameters: [pathId()],
        get: op('listQuoteFiles', 'File del lavoro (modelli, file slicati, immagini)', 'quotes:read', { responses: ok(obj({ items: arr(ref('QuoteFile')) })) }),
        post: op('uploadQuoteFile', 'Carica un file (multipart/form-data, campo "file", max 150 MB)', 'quotes:write', {
          requestBody: { required: true, content: { 'multipart/form-data': { schema: obj({ file: { type: 'string', format: 'binary' } }, ['file']) } } },
          responses: ok(obj({ success: B, file: ref('QuoteFile') }), 'Caricato', '201'),
        }),
      },
      '/api/v1/quotes/{id}/files/{fileId}': {
        parameters: [pathId(), pathId('fileId')],
        get: op('downloadQuoteFile', 'Scarica il file', 'quotes:read', { responses: { '200': { description: 'Contenuto del file', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } }, '302': { description: 'Modello del portale: redirect al file' } } }),
        delete: op('deleteQuoteFile', 'Elimina il file', 'quotes:write', { responses: ok(obj({ success: B })) }),
      },
      '/api/v1/quotes/{id}/files/{fileId}/analyze': {
        parameters: [pathId(), pathId('fileId')],
        post: op('analyzeQuoteFile', 'Legge peso e tempo per piatto da un .gcode.3mf', 'quotes:write', {
          description: 'Con `?apply=true` scrive peso e tempo per pezzo (totale diviso per la quantità), materiale e multicolore nel lavoro, riconcilia il magazzino e ricalcola il prezzo.',
          parameters: [q('apply', B)],
          responses: ok({ allOf: [ref('PlateAnalysis'), obj({ applied: B, perPiece: obj({ weightGrams: N, printTimeMinutes: N }), quote: ref('Quote'), totals: ref('Totals'), inventory: inventoryChanges })] }),
        }),
      },
      '/api/v1/quotes/{id}/payments': {
        parameters: [pathId()],
        get: op('listPayments', 'Pagamenti registrati, totale pagato e saldo', 'payments:read', {
          responses: ok(obj({ total: N, paid: N, balance: N, status: S, items: arr(ref('Payment')) })),
        }),
        post: op('recordPayment', 'Registra un acconto o un saldo (solo registrazione, nessun incasso)', 'payments:write', {
          description: 'Quando il saldo arriva a zero il lavoro passa a "saldato" (e scarica il magazzino se non l\'aveva già fatto).',
          parameters: [idem], requestBody: body(obj({ amount: N, date: { ...S, format: 'date' }, method: S, note: S }, ['amount'])),
          responses: ok(obj({ success: B, payment: ref('Payment'), total: N, paid: N, balance: N, status: S, items: arr(ref('Payment')) }), 'Registrato', '201'),
        }),
      },
      '/api/v1/quotes/{id}/document': {
        parameters: [pathId()],
        get: op('getQuoteDocument', 'PDF del preventivo o della ricevuta (non è una fattura)', 'quotes:read', {
          parameters: [q('type', { type: 'string', enum: ['preventivo', 'ricevuta'], default: 'preventivo' })],
          responses: { '200': { description: 'PDF', content: { 'application/pdf': { schema: { type: 'string', format: 'binary' } } } } },
        }),
      },
      '/api/v1/quotes/{id}/print-log': {
        parameters: [pathId()],
        get: op('listPrintLogs', 'Stampe registrate per il lavoro', 'quotes:read', { responses: ok(obj({ items: arr(ref('PrintLog')) })) }),
        post: op('recordPrint', 'Registra una stampa eseguita (ok, fallita, annullata)', 'quotes:write', {
          description: 'ok: il lavoro va in stampa, si scarica la stima e gli eventuali grammi in più; fallita/annullata: i grammi diventano scarto. Le ore si sommano al contatore della stampante.',
          parameters: [idem],
          requestBody: body(obj({ printerId: S, plate: I, start: { ...S, format: 'date-time' }, end: { ...S, format: 'date-time' }, outcome: { type: 'string', enum: ['ok', 'fallita', 'annullata'] }, grams: N, spoolId: S, note: S }, ['printerId', 'start', 'end', 'outcome'])),
          responses: ok(obj({ success: B, log: ref('PrintLog'), printer: obj({ id: S, name: S, totalPrintHours: N }), quote: ref('Quote'), inventory: inventoryChanges }), 'Registrata', '201'),
        }),
      },

      /* ---------------- clienti ---------------- */
      '/api/v1/clients': {
        get: op('listClients', 'Schede clienti con totali, pagato e da saldare', 'clients:read', {
          parameters: [q('q', S, 'Nome, azienda, email, telefono, P. IVA'), q('tag', S)],
          responses: ok(obj({ total: I, items: arr(ref('Client')) })),
        }),
        post: op('createClient', 'Crea una scheda cliente, oppure unisce due schede con { mergeFrom, mergeInto }', 'clients:write', {
          parameters: [idem], requestBody: body({ oneOf: [ref('ClientInput'), obj({ mergeFrom: S, mergeInto: S }, ['mergeFrom', 'mergeInto'])] }),
          responses: { ...ok(obj({ success: B, client: ref('Client'), movedJobs: I }), 'Creato o unito', '201'), ...conflict },
        }),
      },
      '/api/v1/clients/{id}': {
        parameters: [pathId()],
        get: op('getClient', 'Scheda, totali e lavori del cliente', 'clients:read', { responses: ok({ allOf: [ref('Client'), obj({ jobs: arr(ref('QuoteSummary')) })] }) }),
        patch: op('updateClient', 'Modifica qualsiasi campo; il nuovo nome si applica anche ai lavori', 'clients:write', {
          parameters: [ifMatch], requestBody: body(ref('ClientInput')),
          responses: { ...ok(obj({ success: B, client: ref('Client'), renamedJobs: I })), ...conflict },
        }),
        delete: op('deleteClient', 'Elimina una scheda senza lavori (con lavori: 409, unirla prima)', 'clients:write', { responses: { ...ok(obj({ success: B })), ...conflict } }),
      },

      /* ---------------- magazzino ---------------- */
      '/api/v1/inventory': {
        get: op('getInventory', 'Bobine (con tara e tipo) e componenti', 'inventory:read', {
          parameters: [q('material', S), q('lowStock', B, 'Solo sotto scorta'), q('archived', B, 'Includi gli archiviati')],
          responses: ok(obj({ spools: arr(ref('Spool')), hardware: arr(ref('Hardware')) })),
        }),
      },
      '/api/v1/inventory/spools': {
        post: op('createSpool', 'Nuova bobina', 'inventory:write', {
          parameters: [idem], requestBody: body(ref('SpoolInput')), responses: ok(obj({ success: B, spool: ref('Spool') }), 'Creata', '201'),
        }),
        patch: op('weighSpools', 'Pesata di più bobine: [{ id, grossWeight }]', 'inventory:write', {
          requestBody: body(arr(obj({ id: S, grossWeight: N }, ['id', 'grossWeight']))),
          responses: ok(obj({ updated: I, failed: I, results: arr({ allOf: [ref('WeighResult'), obj({ id: S, ok: B, status: I, error: S })] }) })),
        }),
      },
      '/api/v1/inventory/spools/{id}': {
        parameters: [pathId()],
        get: op('getSpool', 'Dettaglio bobina', 'inventory:read', { responses: ok(ref('Spool')) }),
        patch: op('updateSpool', 'Modifica la bobina; weightRemaining (correzione) o gramsUsed (consumo) lasciano un movimento', 'inventory:write', {
          parameters: [ifMatch], requestBody: body({ allOf: [ref('SpoolInput'), obj({ gramsUsed: N, quoteId: S, note: S })] }),
          responses: { ...ok(obj({ success: B, spool: ref('Spool'), inventory: inventoryChanges })), ...conflict },
        }),
        delete: op('archiveSpool', 'Archivia la bobina', 'inventory:write', { parameters: [ifMatch], responses: ok(obj({ success: B, archived: B })) }),
      },
      '/api/v1/inventory/spools/{id}/weigh': {
        parameters: [pathId()],
        post: op('weighSpool', 'Pesata: peso lordo dalla bilancia, il netto si calcola togliendo la tara', 'inventory:write', {
          requestBody: body(obj({ grossWeight: N, note: S }, ['grossWeight'])),
          responses: { ...ok({ allOf: [obj({ success: B }), ref('WeighResult')] }), '409': { description: 'Tara non registrata per la bobina', content: json(E) } },
        }),
      },
      '/api/v1/inventory/spool-types': {
        get: op('listSpoolTypes', 'Tipi di bobina e relative tare', 'inventory:read', { responses: ok(obj({ items: arr(ref('SpoolType')) })) }),
        post: op('createSpoolType', 'Nuovo tipo di bobina', 'inventory:write', {
          requestBody: body(obj({ name: S, tareGrams: N, material: S, reusable: B, brand: S, description: S }, ['name', 'tareGrams'])),
          responses: { ...ok(obj({ success: B, type: ref('SpoolType') }), 'Creato', '201'), ...conflict },
        }),
      },
      '/api/v1/inventory/spool-types/{id}': {
        parameters: [pathId()],
        patch: op('updateSpoolType', 'Modifica il tipo (la nuova tara si applica alle bobine collegate)', 'inventory:write', {
          requestBody: body(obj({ name: S, tareGrams: N, material: S, reusable: B, brand: S, description: S })),
          responses: ok(obj({ success: B, type: ref('SpoolType'), linkedSpools: I })),
        }),
        delete: op('deleteSpoolType', 'Elimina un tipo non usato da bobine attive', 'inventory:write', { responses: { ...ok(obj({ success: B })), ...conflict } }),
      },
      '/api/v1/inventory/hardware': {
        get: op('listHardware', 'Componenti di magazzino', 'inventory:read', { parameters: [q('archived', B)], responses: ok(obj({ items: arr(ref('Hardware')) })) }),
        post: op('createHardware', 'Nuovo componente', 'inventory:write', {
          parameters: [idem], requestBody: body(obj({ name: S, code: S, qty: N, cost: N, minQty: N }, ['name'])),
          responses: { ...ok(obj({ success: B, hardware: ref('Hardware') }), 'Creato', '201'), ...conflict },
        }),
      },
      '/api/v1/inventory/hardware/{id}': {
        parameters: [pathId()],
        get: op('getHardware', 'Dettaglio componente', 'inventory:read', { responses: ok(ref('Hardware')) }),
        patch: op('updateHardware', 'Modifica il componente; deltaQty carica (+) o scarica (-) lasciando un movimento', 'inventory:write', {
          parameters: [ifMatch], requestBody: body(obj({ name: S, code: S, cost: N, minQty: N, qty: N, deltaQty: N, quoteId: S, note: S })),
          responses: { ...ok(obj({ success: B, hardware: ref('Hardware'), inventory: inventoryChanges })), ...conflict },
        }),
        delete: op('archiveHardware', 'Archivia il componente', 'inventory:write', { responses: ok(obj({ success: B, archived: B })) }),
      },
      '/api/v1/inventory/movements': {
        get: op('listMovements', 'Storico dei movimenti di magazzino, dal più recente', 'inventory:read', {
          parameters: [q('spoolId', S), q('hardwareId', S), q('quoteId', S), q('type', { type: 'string', enum: movementTypes }), q('from', S, 'Data ISO'), q('to', S, 'Data ISO'), q('limit', { type: 'integer', minimum: 1, maximum: 5000, default: 200 })],
          responses: ok(obj({ total: I, items: arr(ref('Movement')) })),
        }),
      },

      /* ---------------- manutenzione ---------------- */
      '/api/v1/maintenance': {
        get: op('getMaintenance', 'Stampanti, contatori ore e interventi, con ore totali del parco', 'maintenance:read', { responses: ok(obj({ printers: arr(ref('Printer')), totalFleetHours: N })) }),
      },
      '/api/v1/maintenance/printers': {
        get: op('listPrinters', 'Stampanti', 'maintenance:read', { responses: ok(obj({ items: arr(ref('Printer')) })) }),
        post: op('createPrinter', 'Nuova stampante', 'maintenance:write', {
          parameters: [idem],
          requestBody: body(obj({ name: S, model: S, nozzleType: S, totalPrintHours: N, nozzleLifespanHours: N, lubricationIntervalHours: N, beltsCheckIntervalHours: N, status: S, notes: S }, ['name'])),
          responses: ok(obj({ success: B, printer: ref('Printer') }), 'Creata', '201'),
        }),
      },
      '/api/v1/maintenance/printers/{id}': {
        parameters: [pathId()],
        get: op('getPrinter', 'Dettaglio stampante', 'maintenance:read', { responses: ok(ref('Printer')) }),
        patch: op('updatePrinter', 'Modifica la stampante; addHours somma ore al contatore', 'maintenance:write', {
          parameters: [ifMatch],
          requestBody: body(obj({ name: S, model: S, nozzleType: S, status: S, notes: S, totalPrintHours: N, addHours: N, nozzleLifespanHours: N, lubricationIntervalHours: N, beltsCheckIntervalHours: N })),
          responses: { ...ok(obj({ success: B, printer: ref('Printer') })), ...conflict },
        }),
        delete: op('deletePrinter', 'Rimuove la stampante', 'maintenance:write', { responses: ok(obj({ success: B })) }),
      },
      '/api/v1/maintenance/printers/{id}/interventions': {
        parameters: [pathId()],
        get: op('listInterventions', 'Interventi della stampante', 'maintenance:read', { responses: ok(obj({ items: arr(ref('Intervention')) })) }),
        post: op('recordIntervention', 'Registra un intervento, azzera il contatore e scarica i ricambi', 'maintenance:write', {
          parameters: [idem],
          requestBody: body(obj({ type: { type: 'string', enum: ['nozzle', 'lubrificazione', 'pulizia', 'cinghie', 'altro'] }, description: S, nozzleType: S, resetCounter: { ...B, default: true }, parts: arr(obj({ hardwareId: S, name: S, qty: N })) }, ['type'])),
          responses: ok(obj({ success: B, intervention: ref('Intervention'), printer: ref('Printer'), inventory: inventoryChanges }), 'Registrato', '201'),
        }),
      },

      /* ---------------- integrazione ---------------- */
      '/api/v1/webhooks': {
        get: op('listWebhooks', 'Webhook configurati ed eventi disponibili (solo amministratori)', 'webhooks:read', { responses: ok(obj({ events: arr(S), items: arr(ref('Webhook')) })) }),
        post: op('createWebhook', 'Crea un webhook verso un URL https pubblico; il segreto viene mostrato solo qui', 'webhooks:write', {
          requestBody: body(obj({ url: S, events: arr({ type: 'string', enum: [...WEBHOOK_EVENTS] }), description: S, active: B }, ['url', 'events'])),
          responses: ok(obj({ success: B, webhook: ref('Webhook'), secret: S }), 'Creato', '201'),
        }),
      },
      '/api/v1/webhooks/{id}': {
        parameters: [pathId()],
        patch: op('updateWebhook', 'Modifica, attiva/disattiva, rigenera il segreto (rotateSecret) o invia un ping di prova (test)', 'webhooks:write', {
          requestBody: body(obj({ url: S, events: arr(S), description: S, active: B, rotateSecret: B, test: B })),
          responses: ok(obj({ success: B, webhook: ref('Webhook'), secret: S, test: obj({ at: S, status: nullable('integer'), error: S }) })),
        }),
        delete: op('deleteWebhook', 'Elimina il webhook', 'webhooks:write', { responses: ok(obj({ success: B })) }),
      },
      '/api/v1/audit': {
        get: op('listAudit', 'Registro di tutte le richieste fatte con chiavi API (solo amministratori)', 'audit:read', {
          parameters: [q('keyId', S), q('owner', S), q('method', S), q('path', S, 'Prefisso del percorso'), q('status', S, 'Codice (404) o classe (4xx)'), q('from', S), q('to', S), q('limit', I)],
          responses: ok(obj({ total: I, items: arr(ref('AuditEvent')) })),
        }),
      },
      '/api/v1/analytics': {
        get: op('getAnalytics', 'Fatturato, utile, margine, ore di stampa, materiali e clienti principali', 'analytics:read'),
      },
    },
    webhooks: Object.fromEntries(WEBHOOK_EVENTS.map(ev => [ev, {
      post: {
        summary: `Evento ${ev}`,
        parameters: [
          { name: 'X-P3D-Event', in: 'header', schema: S }, { name: 'X-P3D-Delivery', in: 'header', schema: S },
          { name: 'X-P3D-Timestamp', in: 'header', schema: S }, { name: 'X-P3D-Signature', in: 'header', schema: S, description: 'sha256=<HMAC-SHA256 del corpo con il segreto del webhook>' },
        ],
        requestBody: body(obj({ id: S, event: { const: ev }, createdAt: S, data: { type: 'object' } })),
        responses: { '200': { description: 'Ricevuto' } },
      },
    }])),
  };

  return NextResponse.json(spec, {
    headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=300' },
  });
}
