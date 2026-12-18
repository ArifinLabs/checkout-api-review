export interface Config {
  port: number
  databaseUrl: string
  providerUrl: string
  providerApiKey: string
  webhookSecret: string
  logLevel: string
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    port: Number(env.PORT ?? 3000),
    databaseUrl: env.DATABASE_URL ?? 'postgres://checkout:checkout@localhost:5432/checkout',
    providerUrl: env.PROVIDER_URL ?? 'http://localhost:4000',
    providerApiKey: env.PROVIDER_API_KEY ?? '',
    webhookSecret: env.PROVIDER_WEBHOOK_SECRET ?? '',
    logLevel: env.LOG_LEVEL ?? 'info',
  }
}
