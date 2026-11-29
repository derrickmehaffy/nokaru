import { apiFetch } from '../api/client';
import { MeResponseSchema, type MeResponse } from './schemas';

/** GET /api/me: the Strapi role ('Pending' | 'Member') and whether a profile exists. */
export function getMe(): Promise<MeResponse> {
  // Custom endpoint with a fixed shape: no fields[] needed.
  return apiFetch('/api/me', { schema: MeResponseSchema });
}
