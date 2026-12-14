// Env değerleri tembel okunur: build sırasında eksik olsalar da import çökmez;
// yalnızca gerçekten kullanıldıklarında açık bir hata fırlatılır.

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export const serverConfig = {
  get encryptionKey(): string {
    return requireEnv('ENCRYPTION_KEY');
  },
  get metaGraphApiVersion(): string {
    return process.env.META_GRAPH_API_VERSION || 'v23.0';
  },
  get deployUrl(): string {
    return requireEnv('NEXT_PUBLIC_DEPLOY_URL');
  },
  get clientSecret(): string {
    return requireEnv('CLIENT_SECRET');
  },
  timezoneDefault: 'Europe/Istanbul',
  captureIntervalMinutes: 5,
  lookbackDays: 7,
  overdueMinutes: 60,
  maxRetries: 3,
  retryDelaysMinutes: [1, 5, 15],
  discountCooldownDays: 30,
  retentionDays: 90,
  ikasPageSize: 50,
} as const;
