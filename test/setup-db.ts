import { execSync } from 'node:child_process';

// Test veritabanını şemayla sıfırlar (vitest globalSetup, bir kez çalışır).
// Güvenlik: hedef veritabanı adı `_test` ile bitmiyorsa komut hiç çalıştırılmaz.
// Not: Prisma, ajan çağrılarında bu yıkıcı komut için kullanıcı onayı değişkenini ister;
// kullanıcı kendi terminalinde çalıştırdığında gerekmez.
export default function setup() {
  const url = process.env.DATABASE_URL_TEST;
  if (!url) {
    throw new Error('DATABASE_URL_TEST is not set (see .env.example)');
  }
  const dbName = new URL(url).pathname.replace(/^\//, '');
  if (!dbName.endsWith('_test')) {
    throw new Error(`Refusing to reset database "${dbName}": name must end with "_test"`);
  }
  execSync('pnpm exec prisma db push --force-reset', {
    stdio: 'inherit',
    env: { ...process.env, DATABASE_URL: url },
  });
}
