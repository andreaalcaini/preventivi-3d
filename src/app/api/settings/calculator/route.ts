import { NextRequest, NextResponse } from 'next/server';
import { verifySessionToken, SESSION_COOKIE_NAME } from '@/lib/auth';
import { readCalcSettings, writeCalcSettings } from '@/lib/calcSettingsStore';
import { PRICING_PRESETS } from '@/lib/quoteCalc';

/** Impostazioni del calcolatore (costi energia, usura, manodopera, rischio, margine, arrotondamento). */
export async function GET(request: NextRequest) {
  if (!verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value)) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  return NextResponse.json({ ...readCalcSettings(), presets: PRICING_PRESETS });
}

export async function PUT(request: NextRequest) {
  if (!verifySessionToken(request.cookies.get(SESSION_COOKIE_NAME)?.value)) return NextResponse.json({ error: 'Non autorizzato' }, { status: 401 });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Richiesta non valida' }, { status: 400 });
  return NextResponse.json({ settings: writeCalcSettings(body), saved: true });
}
