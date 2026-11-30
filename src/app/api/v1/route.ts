import { NextRequest, NextResponse } from 'next/server';
import pkg from '../../../../package.json';
import { requestOrigin } from '@/lib/requestOrigin';

/** GET /api/v1: indice dell'API con i collegamenti utili. */
export async function GET(request: NextRequest) {
  const origin = requestOrigin(request);
  return NextResponse.json({
    name: 'Preventivi 3D API',
    version: pkg.version,
    openapi: `${origin}/api/public/openapi.json`,
    me: `${origin}/api/v1/me`,
    endpoints: [
      'GET /api/v1/me',
      'GET|POST /api/v1/quotes', 'POST /api/v1/quotes/estimate', 'GET|PATCH|DELETE /api/v1/quotes/{id}',
      'POST /api/v1/quotes/{id}/recalculate', 'POST /api/v1/quotes/{id}/duplicate', 'GET /api/v1/quotes/{id}/history',
      'GET|POST /api/v1/quotes/{id}/files', 'GET|DELETE /api/v1/quotes/{id}/files/{fileId}', 'POST /api/v1/quotes/{id}/files/{fileId}/analyze',
      'GET|POST /api/v1/quotes/{id}/payments', 'GET /api/v1/quotes/{id}/document', 'GET|POST /api/v1/quotes/{id}/print-log',
      'GET|POST /api/v1/clients', 'GET|PATCH|DELETE /api/v1/clients/{id}',
      'GET /api/v1/inventory', 'POST|PATCH /api/v1/inventory/spools', 'GET|PATCH|DELETE /api/v1/inventory/spools/{id}', 'POST /api/v1/inventory/spools/{id}/weigh',
      'GET|POST /api/v1/inventory/spool-types', 'PATCH|DELETE /api/v1/inventory/spool-types/{id}',
      'GET|POST /api/v1/inventory/hardware', 'GET|PATCH|DELETE /api/v1/inventory/hardware/{id}', 'GET /api/v1/inventory/movements',
      'GET /api/v1/maintenance', 'GET|POST /api/v1/maintenance/printers', 'GET|PATCH|DELETE /api/v1/maintenance/printers/{id}',
      'GET|POST /api/v1/maintenance/printers/{id}/interventions',
      'GET|POST /api/v1/webhooks', 'PATCH|DELETE /api/v1/webhooks/{id}', 'GET /api/v1/audit', 'GET /api/v1/analytics',
    ],
  });
}
