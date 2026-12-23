'use strict';

const fs = require('node:fs');
const path = require('node:path');

// 轻量读取根目录 .env 文件（零依赖）
function loadEnvFile(envPath) {
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIndex = line.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = line.slice(0, eqIndex).trim();
    let value = line.slice(eqIndex + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

const rootDir = path.resolve(__dirname, '..');
loadEnvFile(path.join(rootDir, '.env'));

const config = {
  rootDir,
  publicDir: path.join(rootDir, 'public'),
  port: Number(process.env.PORT || 3000),
  host: process.env.HOST || '0.0.0.0',
  dbPath: path.resolve(rootDir, process.env.DB_PATH || './data/mall.db'),
  sessionCookieName: 'xingyu_sid',
  sessionTtlHours: Number(process.env.SESSION_TTL_HOURS || 72),
  cookieSecure: String(process.env.COOKIE_SECURE || 'false').toLowerCase() === 'true',
  allowedOrigin: String(process.env.ALLOWED_ORIGIN || '').trim().replace(/\/$/, ''),
  mail: {
    mode: (process.env.MAIL_MODE || 'simulate').toLowerCase(),
    from: process.env.MAIL_FROM || 'noreply@xingyu.test',
    smtpHost: process.env.SMTP_HOST || '',
    smtpPort: Number(process.env.SMTP_PORT || 465),
    smtpSecure: String(process.env.SMTP_SECURE || 'true') === 'true',
    smtpUser: process.env.SMTP_USER || '',
    smtpPass: process.env.SMTP_PASS || '',
  },
  orderExpireMinutes: 30,
};

module.exports = config;
