import { NextRequest, NextResponse } from 'next/server';
import type { QuoteRecord } from '@/lib/labData';
import { requestActor } from '@/lib/requestActor';
import { applyQuoteFields, recalcQuote } from '@/lib/quoteFields';
import { err, unauthorized, readJsonBody } from '@/lib/apiHelpers';

/**
 * POST /api/v1/quotes/estimate: stessi campi della creazione, restituisce prezzo, costi e utile senza salvare nulla.
 * Accetta anche printTimeMinutes e weightGrams.
 */
export async function POST(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const { json: body } = await readJsonBody(request);
  if (!body) return err(400, 'Corpo JSON mancante o non valido');
  const input: Record<string, unknown> = { ...body, name: body.name || 'Stima' };
  if (input.printTimeMinutes !== undefined && input.hours === undefined) {
    const m = Math.max(0, Number(input.printTimeMinutes) || 0);
    input.hours = Math.floor(m / 60);
    input.mins = Math.round(m % 60);
  }
  if (input.weightGrams !== undefined && input.weight === undefined) input.weight = input.weightGrams;
  const q: QuoteRecord = { id: 'stima', name: 'Stima', pricingType: 'collega', spoolCost: 25, weight: 0, purgeWeight: 0, hours: 0, mins: 0, prepMins: 0, postMins: 0, extraBom: [], cadCost: 0, urgencyCost: 0, discount: 0, quantity: 1 };
  const { errors } = applyQuoteFields(q, input);
  if (errors.length) return err(400, errors.join('; '), { errors });
  const totals = recalcQuote(q);
  return NextResponse.json({
    ...totals,
    input: { pricingType: q.pricingType, weight: q.weight, purgeWeight: q.purgeWeight, hours: q.hours, mins: q.mins, quantity: q.quantity, spoolCost: q.spoolCost, material: q.material },
  });
}
