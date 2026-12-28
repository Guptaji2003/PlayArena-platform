import dotenv from 'dotenv';
import path from 'path';

dotenv.config({ path: path.resolve(process.cwd(), '.env') });

function requireEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`Missing required environment variable: ${name}`);
  }
  return value;
}

export interface EnvConfig {
  nodeEnv: string;
  port: number;
  corsOrigins: string[];
  frontendUrl: string;
  databaseUrl: string;
  jwtSecret: string;
  jwtExpiresIn: string;
  bcryptSaltRounds: number;
  smtpHost?: string;
  smtpPort?: number;
  smtpUsername?: string;
  smtpPassword?: string;
  smtpSenderEmail?: string;
  aiApiKey?: string;
  aiApiUrl?: string;
  aiModel?: string;
}

let cachedEnv: EnvConfig | null = null;

export function getEnv(): EnvConfig {
  if (cachedEnv) {
    return cachedEnv;
  }

  const port = Number(process.env.PORT || 5000);
  if (Number.isNaN(port) || port <= 0) {
    throw new Error('Invalid PORT environment variable.');
  }

  const bcryptSaltRounds = Number(process.env.BCRYPT_SALT_ROUNDS || 12);
  if (Number.isNaN(bcryptSaltRounds) || bcryptSaltRounds < 4 || bcryptSaltRounds > 20) {
    throw new Error('BCRYPT_SALT_ROUNDS must be a number between 4 and 20.');
  }

  const corsRaw =
    process.env.CORS_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173';
  const corsOrigins = corsRaw
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);

  const jwtSecret = requireEnv('JWT_SECRET');
  if (jwtSecret.length < 16) {
    throw new Error('JWT_SECRET must be at least 16 characters long.');
  }

  const frontendUrl = (
    process.env.FRONTEND_URL?.trim() ||
    corsOrigins[0] ||
    'http://localhost:5173'
  ).replace(/\/+$/, '');

  const smtpPortValue = process.env.SMTP_PORT?.trim();
  const smtpPort = smtpPortValue ? Number(smtpPortValue) : undefined;

  cachedEnv = {
    nodeEnv: process.env.NODE_ENV || 'development',
    port,
    corsOrigins,
    frontendUrl,
    databaseUrl: requireEnv('DATABASE_URL'),
    jwtSecret,
    jwtExpiresIn: process.env.JWT_EXPIRES_IN?.trim() || '7d',
    bcryptSaltRounds,
    smtpHost: process.env.SMTP_HOST?.trim() || undefined,
    smtpPort: smtpPort && !Number.isNaN(smtpPort) ? smtpPort : undefined,
    smtpUsername: process.env.SMTP_USERNAME?.trim() || undefined,
    smtpPassword: process.env.SMTP_PASSWORD?.trim() || undefined,
    smtpSenderEmail: process.env.SMTP_SENDER_EMAIL?.trim() || undefined,
    aiApiKey: process.env.AI_API_KEY?.trim() || undefined,
    aiApiUrl: (process.env.AI_API_URL?.trim() || 'https://api.openai.com/v1/chat/completions').replace(/\/+$/, ''),
    aiModel: process.env.AI_MODEL?.trim() || 'gpt-4o-mini',
  };

  return cachedEnv;
}

