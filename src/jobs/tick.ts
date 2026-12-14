import 'dotenv/config';
import { prisma } from '@/lib/prisma';
import { createIkasGateway } from '@/server/ikas/gateway';
import { getMetaClientForMerchant } from '@/server/whatsapp/connection';
import { runTick } from './run-tick';

async function main(): Promise<number> {
  try {
    const result = await runTick({
      now: () => new Date(),
      gatewayFor: async (merchantId) => {
        const merchant = await prisma.merchant.findUniqueOrThrow({ where: { id: merchantId }, select: { authorizedAppId: true } });
        return createIkasGateway(merchant.authorizedAppId);
      },
      metaFor: getMetaClientForMerchant,
    });
    console.log(JSON.stringify({ at: new Date().toISOString(), ...result }));
    return 0;
  } catch (error) {
    console.error('[tick] fatal:', error instanceof Error ? error.message : 'unknown error');
    return 1;
  } finally {
    await prisma.$disconnect().catch(() => undefined);
  }
}

main().then((code) => process.exit(code));
