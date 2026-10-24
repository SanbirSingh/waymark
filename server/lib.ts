// Small shared helpers for the server.
import { randomUUID } from 'node:crypto';

export const newId = (): string => randomUUID();
export const nowIso = (): string => new Date().toISOString();
export const round2 = (n: number): number => Math.round(n * 100) / 100;
