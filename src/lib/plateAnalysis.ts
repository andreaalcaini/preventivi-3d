import JSZip from 'jszip';
import { parseGcodeContent } from '@/lib/slicerParser';

/**
 * Analisi lato server di un file slicato: per ogni piatto peso, tempo, filamenti e nome.
 * Supporta .gcode.3mf / .3mf (Bambu Studio, OrcaSlicer) e .gcode.
 */

export interface PlateInfo {
  index: number;
  name: string;
  weightGrams: number;
  printTimeMinutes: number;
  filament: string;
  filaments: Array<{ type: string; color?: string; weightGrams: number }>;
  objects: string[];
}

export interface PlateAnalysis {
  slicer: string;
  plates: PlateInfo[];
  totalWeightGrams: number;
  totalPrintTimeMinutes: number;
  material: string;
  multiColor: boolean;
}

const r1 = (v: number) => Math.round(v * 10) / 10;

export async function analyzeSlicedFile(buffer: Buffer, fileName: string): Promise<PlateAnalysis> {
  if (/\.(gcode|gco|g)$/i.test(fileName) && !/\.3mf$/i.test(fileName)) {
    const p = parseGcodeContent(buffer.toString('utf-8'), fileName);
    const minutes = p.hours * 60 + p.mins;
    const plate: PlateInfo = { index: 1, name: fileName, weightGrams: p.weightGrams, printTimeMinutes: minutes, filament: p.material || '', filaments: [], objects: [] };
    return { slicer: p.slicerName || 'G-Code', plates: [plate], totalWeightGrams: p.weightGrams, totalPrintTimeMinutes: minutes, material: p.material || '', multiColor: false };
  }

  const zip = await JSZip.loadAsync(buffer);
  const info = zip.file('Metadata/slice_info.config') || zip.file('slice_info.config');
  if (!info) {
    const gcodeEntry = Object.keys(zip.files).find(n => n.endsWith('.gcode'));
    if (gcodeEntry) {
      const p = parseGcodeContent(await zip.file(gcodeEntry)!.async('string'), fileName);
      const minutes = p.hours * 60 + p.mins;
      return {
        slicer: p.slicerName || 'G-Code',
        plates: [{ index: 1, name: fileName, weightGrams: p.weightGrams, printTimeMinutes: minutes, filament: p.material || '', filaments: [], objects: [] }],
        totalWeightGrams: p.weightGrams, totalPrintTimeMinutes: minutes, material: p.material || '', multiColor: false,
      };
    }
    throw new Error('Il file non contiene dati di slicing: esportalo dallo slicer dopo aver eseguito lo slicing (.gcode.3mf)');
  }
  const xml = await info.async('string');

  // Nomi dei piatti impostati nello slicer (model_settings.config)
  const names = new Map<number, string>();
  const settings = zip.file('Metadata/model_settings.config');
  if (settings) {
    const s = await settings.async('string');
    for (const block of s.matchAll(/<plate>([\s\S]*?)<\/plate>/gi)) {
      const id = Number(block[1].match(/key="plater_id"\s+value="(\d+)"/i)?.[1]);
      const name = block[1].match(/key="plater_name"\s+value="([^"]*)"/i)?.[1] || '';
      if (id && name) names.set(id, name);
    }
  }

  const plates: PlateInfo[] = [];
  const blocks = Array.from(xml.matchAll(/<plate>([\s\S]*?)<\/plate>/gi), m => m[1]);
  // Alcuni slicer non chiudono l'ultimo <plate>: si prende il testo fino alla fine
  if (blocks.length === 0 || (xml.match(/<plate>/gi)?.length || 0) > blocks.length) {
    const parts = xml.split(/<plate>/i).slice(1);
    blocks.splice(0, blocks.length, ...parts);
  }
  blocks.forEach((b, i) => {
    const index = Number(b.match(/key="index"\s+value="(\d+)"/i)?.[1]) || i + 1;
    const seconds = Number(b.match(/key="prediction"\s+value="([\d.]+)"/i)?.[1]) || 0;
    let weight = Number(b.match(/key="weight"\s+value="([\d.]+)"/i)?.[1]) || 0;
    const filaments: PlateInfo['filaments'] = [];
    for (const f of b.matchAll(/<filament\s+([^>]+)>/gi)) {
      const g = Number(f[1].match(/\bused_g="([\d.]+)"/i)?.[1]) || 0;
      if (!(g > 0)) continue;
      filaments.push({ type: (f[1].match(/\btype="([^"]+)"/i)?.[1] || 'PLA').toUpperCase(), color: f[1].match(/\bcolor="([^"]+)"/i)?.[1], weightGrams: r1(g) });
    }
    if (!weight) weight = filaments.reduce((s, f) => s + f.weightGrams, 0);
    const objects = [...new Set(Array.from(b.matchAll(/<object\s+[^>]*name="([^"]*)"/gi), m => m[1]).filter(Boolean))];
    plates.push({
      index,
      name: names.get(index) || objects[0] || `Piatto ${index}`,
      weightGrams: r1(weight),
      printTimeMinutes: Math.round(seconds / 60),
      filament: [...new Set(filaments.map(f => f.type))].join(' + '),
      filaments,
      objects,
    });
  });

  const types = new Set(plates.flatMap(p => p.filaments.map(f => `${f.type}${f.color || ''}`)));
  return {
    slicer: xml.includes('BBL') || xml.includes('Bambu') ? 'Bambu Studio' : 'OrcaSlicer',
    plates,
    totalWeightGrams: r1(plates.reduce((s, p) => s + p.weightGrams, 0)),
    totalPrintTimeMinutes: plates.reduce((s, p) => s + p.printTimeMinutes, 0),
    material: plates[0]?.filaments[0]?.type || '',
    multiColor: types.size > 1,
  };
}
