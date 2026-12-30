import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';

const SENSITIVE_KEY =
  /pass|token|secret|authorization|cookie|hash|address|notes|assessment|complaint|history|findings|goals|interventions|outcome|progress|summary|session|response|followUp|follow_up|diagnosis|clinical|reference|proof|receipt|payout|bank|account|card|amount|refundReason|rejectionReason/i;

function sanitizeValue(value: unknown, seen: WeakSet<object>): unknown {
  if (value === null) return null;
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'bigint') return value.toString();
  if (
    typeof value === 'undefined' ||
    typeof value === 'function' ||
    typeof value === 'symbol'
  ) {
    return undefined;
  }
  if (value instanceof Date) return value.toISOString();
  if (Array.isArray(value)) {
    if (seen.has(value)) return '[Circular]';
    seen.add(value);
    return value
      .map((item) => sanitizeValue(item, seen))
      .filter((item) => item !== undefined);
  }
  if (typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (seen.has(obj)) return '[Circular]';
    seen.add(obj);
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(obj)) {
      if (SENSITIVE_KEY.test(key)) continue;
      const clean = sanitizeValue(val, seen);
      if (clean !== undefined) out[key] = clean;
    }
    return out;
  }
  return undefined;
}

function sanitizeMetadata(
  metadata?: Record<string, unknown>,
): Prisma.InputJsonValue | undefined {
  if (!metadata || Object.keys(metadata).length === 0) return undefined;
  try {
    const cleaned = sanitizeValue(metadata, new WeakSet()) as
      Record<string, unknown> | undefined;
    if (!cleaned || typeof cleaned !== 'object' || Array.isArray(cleaned)) {
      return undefined;
    }
    // Ensure JSON-safe (drops odd values that survived).
    return JSON.parse(JSON.stringify(cleaned)) as Prisma.InputJsonValue;
  } catch {
    return undefined;
  }
}

@Injectable()
export class AuditService {
  constructor(private db: PrismaService) {}

  async record(
    entry: {
      actorId?: string | null;
      action: string;
      resourceType: string;
      resourceId?: string | null;
      metadata?: Record<string, unknown>;
    },
    client: Prisma.TransactionClient = this.db,
  ): Promise<void> {
    const metadata = sanitizeMetadata(entry.metadata);
    await client.auditEvent.create({
      data: {
        actorId: entry.actorId ?? null,
        action: entry.action,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId ?? null,
        ...(metadata !== undefined ? { metadata } : {}),
      },
    });
  }
}
