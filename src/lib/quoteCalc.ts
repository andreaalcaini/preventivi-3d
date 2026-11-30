/**
 * Calcolo del prezzo di un lavoro: stessa formula del calcolatore, condivisa tra interfaccia e API
 * (ricalcolo e stima lato server). Logica pura, senza dipendenze Node.
 */

export type RoundingMode = 'none' | 'excess' | 'defect' | 'nearest';
export type PricingType = 'amico' | 'collega' | 'commerciale' | 'richiesta_cliente';

export interface CalcSettings {
  powerCost: number;
  watt: number;
  wearCost: number;
  laborRate: number;
  risk: number;
  markup: number;
  defaultRoundingMode?: RoundingMode;
  defaultRoundingStep?: number;
}

export const DEFAULT_CALC_SETTINGS: CalcSettings = {
  powerCost: 0.25,
  watt: 100,
  wearCost: 0.5,
  laborRate: 15,
  risk: 10,
  markup: 30,
  defaultRoundingMode: 'none',
  defaultRoundingStep: 0.5,
};

/** Profili di prezzo: sovrascrivono manodopera, rischio e margine delle impostazioni base. */
export const PRICING_PRESETS: Record<Exclude<PricingType, 'richiesta_cliente'>, Pick<CalcSettings, 'laborRate' | 'risk' | 'markup'>> = {
  amico: { laborRate: 0, risk: 0, markup: 0 },
  collega: { laborRate: 0, risk: 5, markup: 20 },
  commerciale: { laborRate: 15, risk: 10, markup: 50 },
};

export interface CalcQuoteInput {
  weight?: number | string;
  purgeWeight?: number | string;
  spoolCost?: number | string;
  hours?: number | string;
  mins?: number | string;
  prepMins?: number | string;
  postMins?: number | string;
  extraBom?: Array<{ qty: number | string; cost?: number | string }>;
  cadCost?: number | string;
  urgencyCost?: number | string;
  discount?: number | string;
  quantity?: number | string;
  roundingMode?: RoundingMode;
  roundingStep?: number | string;
  pricingType?: string;
}

const num = (v: unknown) => {
  const n = parseFloat(String(v ?? 0));
  return Number.isFinite(n) ? n : 0;
};

/** Impostazioni effettive per un lavoro: base + profilo del tipo di prezzo. */
export function settingsFor(base: CalcSettings, pricingType?: string): CalcSettings {
  const preset = PRICING_PRESETS[pricingType as keyof typeof PRICING_PRESETS];
  return preset ? { ...base, ...preset } : base;
}

export function calcQuoteTotals(quote: CalcQuoteInput, settings: CalcSettings) {
  const qty = Math.max(1, Math.round(num(quote.quantity) || 1));

  const unitMaterialCost = (num(quote.weight) + num(quote.purgeWeight)) * (num(quote.spoolCost) / 1000);
  const unitPrintTimeHours = num(quote.hours) + num(quote.mins) / 60;
  const unitEnergyCost = (settings.watt / 1000) * unitPrintTimeHours * settings.powerCost;
  const unitWearCost = unitPrintTimeHours * settings.wearCost;
  const unitExtraHardwareCost = (quote.extraBom || []).reduce((sum, item) => sum + num(item.qty) * num(item.cost), 0);

  const materialCost = unitMaterialCost * qty;
  const energyCost = unitEnergyCost * qty;
  const wearCost = unitWearCost * qty;
  const extraHardwareCost = unitExtraHardwareCost * qty;
  const printTimeHours = unitPrintTimeHours * qty;

  const laborTimeHours = (num(quote.prepMins) + num(quote.postMins)) / 60;
  const laborCost = laborTimeHours * settings.laborRate;
  const servicesCost = num(quote.cadCost) + num(quote.urgencyCost);

  const subtotalVivo = materialCost + energyCost + wearCost + laborCost + extraHardwareCost + servicesCost;
  const costWithRisk = subtotalVivo * (1 + settings.risk / 100);
  const baseFinal = costWithRisk * (1 + settings.markup / 100);
  const discountAmount = baseFinal * (num(quote.discount) / 100);
  const unroundedPrice = Math.max(0, baseFinal - discountAmount);

  const mode: RoundingMode = quote.roundingMode || settings.defaultRoundingMode || 'none';
  const step = Math.max(0.01, num(quote.roundingStep ?? settings.defaultRoundingStep ?? 0.5) || 0.5);

  let finalPrice = unroundedPrice;
  let roundingDelta = 0;
  if (mode !== 'none' && unroundedPrice > 0) {
    const eps = 1e-9;
    if (mode === 'excess') finalPrice = Math.ceil((unroundedPrice - eps) / step) * step;
    else if (mode === 'defect') finalPrice = Math.floor((unroundedPrice + eps) / step) * step;
    else if (mode === 'nearest') finalPrice = Math.round(unroundedPrice / step) * step;
    finalPrice = Math.max(0, Math.round(finalPrice * 100) / 100);
    roundingDelta = Math.round((finalPrice - unroundedPrice) * 100) / 100;
  } else {
    finalPrice = Math.round(unroundedPrice * 100) / 100;
  }

  const unitPrice = Math.round((finalPrice / qty) * 100) / 100;
  const estimatedProfit = Math.max(0, finalPrice - (materialCost + energyCost + wearCost + extraHardwareCost));

  return {
    qty, unitPrice, unitMaterialCost, unitPrintTimeHours,
    materialCost, energyCost, wearCost, laborCost, extraHardwareCost, servicesCost,
    subtotalVivo, costWithRisk, baseFinal, discountAmount, unroundedPrice, roundingDelta, finalPrice, estimatedProfit, printTimeHours,
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;

/** Riepilogo per l'API: euro con 2 decimali, tempi in minuti. */
export function totalsSummary(t: ReturnType<typeof calcQuoteTotals>) {
  return {
    total: r2(t.finalPrice),
    unitPrice: r2(t.unitPrice),
    estimatedProfit: r2(t.estimatedProfit),
    costs: {
      material: r2(t.materialCost),
      energy: r2(t.energyCost),
      wear: r2(t.wearCost),
      labor: r2(t.laborCost),
      hardware: r2(t.extraHardwareCost),
      services: r2(t.servicesCost),
      subtotal: r2(t.subtotalVivo),
      withRisk: r2(t.costWithRisk),
      discount: r2(t.discountAmount),
      rounding: r2(t.roundingDelta),
    },
    printTimeMinutes: Math.round(t.printTimeHours * 60),
    quantity: t.qty,
  };
}
