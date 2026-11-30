import type { NextRequest } from 'next/server';
import { verifySessionToken, SESSION_COOKIE_NAME, getUserById } from '@/lib/auth';
import { getKeyContext } from '@/lib/keyContext';
import type { Role } from '@/lib/apiScopes';

/** Chi sta facendo la richiesta: utente con sessione o chiave API (con il ruolo del proprietario). */
export interface RequestActor {
  user?: string;
  apiKey?: string;
  /** Per registro e storico: "mario" oppure "api:Assistente (mario)" */
  label: string;
  role: Role;
  /** Identità per idempotenza e registro */
  principal: string;
}

export function requestActor(request: NextRequest | Request): RequestActor | null {
  const key = getKeyContext(request);
  if (key) {
    return {
      user: key.ownerUsername,
      apiKey: key.name,
      label: `api:${key.name} (${key.ownerUsername})`,
      role: key.ownerRole,
      principal: `key:${key.id}`,
    };
  }
  const cookie = 'cookies' in request ? request.cookies.get(SESSION_COOKIE_NAME)?.value : undefined;
  const session = verifySessionToken(cookie);
  const user = session ? getUserById(session.userId) : null;
  if (!user) return null;
  return { user: user.username, label: user.username, role: user.role, principal: `user:${user.id}` };
}
