import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { resetDb } from '../../test/reset-db';

describe('test database', () => {
  beforeEach(async () => {
    await resetDb();
  });

  it('creates and reads a merchant in the test database', async () => {
    await prisma.merchant.create({ data: { id: 'm1', authorizedAppId: 'a1', storeName: 'demo' } });
    expect((await prisma.merchant.findUnique({ where: { id: 'm1' } }))?.timezone).toBe('Europe/Istanbul');
  });
});
