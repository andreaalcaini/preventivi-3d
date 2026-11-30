import fs from 'fs';
import path from 'path';
import { DEFAULT_CALC_SETTINGS, type CalcSettings, type RoundingMode } from '@/lib/quoteCalc';

const filePath = path.join(process.cwd(), 'data', 'calc_settings.json');

export function readCalcSettings(): { settings: CalcSettings; saved: boolean } {
  try {
    if (fs.existsSync(filePath)) return { settings: { ...DEFAULT_CALC_SETTINGS, ...JSON.parse(fs.readFileSync(filePath, 'utf-8')) }, saved: true };
  } catch { /* file danneggiato: valori predefiniti */ }
  return { settings: { ...DEFAULT_CALC_SETTINGS }, saved: false };
}

export function writeCalcSettings(input: Partial<CalcSettings>): CalcSettings {
  const cur = readCalcSettings().settings;
  const n = (v: unknown, fb: number, min = 0, max = 100000) => {
    const x = Number(v);
    return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : fb;
  };
  const modes: RoundingMode[] = ['none', 'excess', 'defect', 'nearest'];
  const next: CalcSettings = {
    powerCost: n(input.powerCost, cur.powerCost),
    watt: n(input.watt, cur.watt),
    wearCost: n(input.wearCost, cur.wearCost),
    laborRate: n(input.laborRate, cur.laborRate),
    risk: n(input.risk, cur.risk, 0, 1000),
    markup: n(input.markup, cur.markup, 0, 10000),
    defaultRoundingMode: modes.includes(input.defaultRoundingMode as RoundingMode) ? input.defaultRoundingMode : cur.defaultRoundingMode,
    defaultRoundingStep: n(input.defaultRoundingStep, cur.defaultRoundingStep ?? 0.5, 0.01, 1000),
  };
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf-8');
  return next;
}
