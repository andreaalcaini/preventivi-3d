import { NextRequest, NextResponse } from 'next/server';
import { readInventoryFile, readSpoolTypes } from '@/lib/inventoryStore';
import { requestActor } from '@/lib/requestActor';
import { spoolView, hardwareView } from '@/lib/spoolApi';
import { unauthorized } from '@/lib/apiHelpers';

/** GET /api/v1/inventory?material=PETG&lowStock=true&archived=true: bobine (con tara e tipo) e componenti. */
export async function GET(request: NextRequest) {
  if (!requestActor(request)) return unauthorized();
  const params = request.nextUrl.searchParams;
  const material = params.get('material')?.toLowerCase();
  const lowStock = params.get('lowStock') === 'true';
  const archived = params.get('archived') === 'true';
  const inv = readInventoryFile();
  const types = readSpoolTypes();
  const spools = inv.spools
    .filter(s => archived || !s.archived)
    .map(s => spoolView(s, types))
    .filter(s => (material ? s.material.toLowerCase().includes(material) : true))
    .filter(s => (lowStock ? s.lowStock : true));
  const hardware = inv.hardware.filter(h => archived || !h.archived).map(hardwareView).filter(h => (lowStock ? h.lowStock : true));
  return NextResponse.json({ spools, hardware });
}
