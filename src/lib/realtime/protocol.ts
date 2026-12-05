/** Wire DTOs only: safe to import from browsers and either Worker. */
export type Throw = {
 id: number; throwId: string; sequence: number; screenGeneration: string;
 sessionId: string; variant: number; power: number; angle: number; randomness: number;
 at: number; expiresAt: number; state: 'accepted' | 'generated' | 'expired';
};
export type ThrowInput = { requestId: string; angle: number; power: number; randomness?: number; variant?: number };
export type LikesDrop = { id: number; count: number; likes: number; at: number; operationId: string };
export type Assignment = { sessionId: string; variant: number };
export type Refill = { id: number; sequence: number; count: number; at: number };
export const ACK_MS = 10_000;
export const REMEMBER_MS = 86_400_000;
export const REPLAY_MS = 60_000;
export const SCREEN_LEASE_MS = 8_000;
export const PHONE_LEASE_MS = 45_000;
