import { randomBytes } from 'node:crypto';
import type { IdGenerator } from '@seat/core';
import { UUID } from 'mongodb';

const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** UUIDv7: 48 bits of millisecond clock, then random. Stored as BSON UUID, exposed as string. */
export class UuidV7Generator implements IdGenerator {
  next(): string {
    const bytes = randomBytes(16);
    bytes.writeUIntBE(Date.now(), 0, 6);
    bytes.writeUInt8((bytes.readUInt8(6) & 0x0f) | 0x70, 6);
    bytes.writeUInt8((bytes.readUInt8(8) & 0x3f) | 0x80, 8);
    return new UUID(bytes).toHexString();
  }
}

/** `null` for anything that is not a canonical UUID: such an id names nothing. */
export function parseUuid(id: string): UUID | null {
  return CANONICAL_UUID.test(id) ? new UUID(id) : null;
}

/** For ids that came from this system, where a malformed one is a bug. */
export function toUuid(id: string): UUID {
  const uuid = parseUuid(id);
  if (!uuid) throw new Error(`Not a UUID: ${id}`);
  return uuid;
}
