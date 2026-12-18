import { z } from 'zod';

/**
 * Centralised, env-validated configuration. Validated once at boot so a missing
 * or malformed variable fails immediately and loudly rather than at 3pm on the
 * first request that happens to need it.
 */
const DEV_JWT_FALLBACK = 'dev-saas-jwt-secret-key-at-least-32-chars-long-1234567890';
const DEV_SUPERADMIN_FALLBACK = 'dev-superadmin-secret-key-at-least-32-chars-long';

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  // 'silent' is a real pino level, used to keep test output readable.
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
    .default('info'),

  // Optional at parse time, required at API boot -- see requireServerConfig().
  // The operator CLI shares this module but needs only ADMIN_DATABASE_URL;
  // forcing an importer to invent an OIDC issuer URL to load a CSV is exactly
  // the kind of friction that gets worked around with a bad shell alias.
  DATABASE_URL: z.string().url().optional(),
  DB_POOL_MAX: z.coerce.number().int().positive().max(100).default(10),

  /**
   * Privileged (BYPASSRLS) connection used ONLY by the operator CLI for bulk
   * import. Intentionally optional and absent from the API container's
   * environment -- the running API must have no way to reach it.
   */
  ADMIN_DATABASE_URL: z.string().url().optional(),

  OIDC_ISSUER_URL: z.string().url().optional(),
  OIDC_AUDIENCE: z.string().min(1).optional(),

  /**
   * Where to FETCH signing keys, when that differs from the issuer's public
   * address. The issuer claim is still asserted against OIDC_ISSUER_URL — this
   * changes only the network path used to retrieve the JWKS.
   *
   * On-prem the two genuinely differ. The issuer must be the public URL, since
   * that is what browsers receive and what the token carries. But the API
   * cannot fetch from it: the public hostname often does not resolve inside the
   * container, and the reverse proxy serves an internally-issued certificate
   * that the container's trust store does not carry. Pointing this at
   * http://keycloak:8080/... keeps key retrieval on the compose network while
   * validation stays strict.
   */
  OIDC_JWKS_URL: z.string().url().optional(),

  /**
   * Office SMTP relay. Optional on purpose: without it notifications still
   * queue durably in the outbox and are delivered once a relay is configured.
   * Refusing to boot would make email a hard dependency of goal-setting.
   */
  SMTP_HOST: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  SMTP_PORT: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().positive().default(25),
  ),
  SMTP_USER: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().min(1).optional(),
  ),
  SMTP_PASSWORD: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().optional(),
  ),
  /** Internal relays on port 25 frequently offer no TLS at all. */
  SMTP_IGNORE_TLS: z.coerce.boolean().default(false),
  MAIL_FROM: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().default('HR System <no-reply@localhost>'),
  ),

  NOTIFY_POLL_MS: z.coerce.number().int().positive().default(15_000),
  NOTIFY_BATCH: z.coerce.number().int().positive().max(500).default(50),
  DIGEST_INTERVAL_MS: z.coerce.number().int().positive().default(3_600_000),
  /*
   * How often to look for work that has gone past its deadline.
   *
   * Hourly, and that is not a typo for daily: the scan is idempotent by
   * milestone rather than by day (0043), so running it often costs a few
   * queries and gains a reminder that arrives the morning something falls
   * due rather than a day later.
   */
  REMINDER_INTERVAL_MS: z.coerce.number().int().positive().default(3_600_000),
  /* How many days ahead counts as "due soon". */
  REMINDER_DAYS_AHEAD: z.coerce.number().int().positive().max(90).default(7),
  /** Clock skew tolerance for token exp/nbf, in seconds. */
  OIDC_CLOCK_TOLERANCE: z.coerce.number().int().nonnegative().default(30),

  /** Secret key for signing and verifying native SaaS & Superadmin JWT tokens (no production fallback). */
  JWT_SECRET: z.string().min(32).optional(),
  SUPERADMIN_SECRET: z.string().min(32).optional(),
  PUBLIC_URL: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.string().url().optional(),
  ),
});

export type Config = z.infer<typeof schema>;

function load(): Config {
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    // Deliberately console + exit rather than throw: this runs before the
    // logger exists, and a stack trace here is noise.
    console.error(`Invalid configuration:\n${issues}`);
    process.exit(1);
  }
  const data = parsed.data;
  if (data.NODE_ENV !== 'production') {
    data.JWT_SECRET ??= DEV_JWT_FALLBACK;
    data.SUPERADMIN_SECRET ??= DEV_SUPERADMIN_FALLBACK;
  }
  return data;
}

export const config: Config = load();

/**
 * Variables the HTTP server cannot run without. Called once from bootstrap so
 * the API still fails fast and loudly, while the operator CLI -- which shares
 * this module but serves no requests -- is not held to the same requirements.
 */
export function requireServerConfig(): {
  DATABASE_URL: string;
  OIDC_ISSUER_URL?: string | undefined;
  OIDC_AUDIENCE?: string | undefined;
  JWT_SECRET?: string | undefined;
} {
  if (!config.DATABASE_URL) {
    throw new Error('Missing required configuration for the API server: DATABASE_URL');
  }
  if (config.NODE_ENV === 'production') {
    if (!config.OIDC_ISSUER_URL && (!config.JWT_SECRET || config.JWT_SECRET === DEV_JWT_FALLBACK)) {
      throw new Error('Missing strong JWT_SECRET (>= 32 chars) in production without OIDC_ISSUER_URL');
    }
    if (config.JWT_SECRET === DEV_JWT_FALLBACK || config.SUPERADMIN_SECRET === DEV_SUPERADMIN_FALLBACK) {
      throw new Error('Refusing to start production server with development fallback signing secrets');
    }
  }
  return {
    DATABASE_URL: config.DATABASE_URL,
    OIDC_ISSUER_URL: config.OIDC_ISSUER_URL,
    OIDC_AUDIENCE: config.OIDC_AUDIENCE,
    JWT_SECRET: config.JWT_SECRET,
  };
}
