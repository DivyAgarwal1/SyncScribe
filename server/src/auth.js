const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const { findUserById } = require('./db');

const COOKIE_NAME = 'syncscribe_token';
const TOKEN_TTL = '7d';
const COOKIE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

function getJwtSecret() {
  if (process.env.JWT_SECRET) return process.env.JWT_SECRET;
  if (process.env.NODE_ENV === 'production') {
    console.warn('[auth] WARNING: JWT_SECRET is not set in production. Set JWT_SECRET in your environment.');
  }
  return 'syncscribe-dev-secret-change-in-production';
}

async function hashPassword(plainPassword) {
  return bcrypt.hash(plainPassword, 10);
}

async function verifyPassword(plainPassword, passwordHash) {
  return bcrypt.compare(plainPassword, passwordHash);
}

function signToken(user) {
  return jwt.sign(
    {
      sub: user.id,
      email: user.email,
      name: user.name,
      color: user.color,
    },
    getJwtSecret(),
    { expiresIn: TOKEN_TTL }
  );
}

function verifyToken(token) {
  if (!token) return null;
  try {
    return jwt.verify(token, getJwtSecret());
  } catch {
    return null;
  }
}

function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    cookies[key] = decodeURIComponent(val);
  }
  return cookies;
}

function extractToken(req) {
  if (req.cookies && req.cookies[COOKIE_NAME]) {
    return req.cookies[COOKIE_NAME];
  }
  if (req.headers && req.headers.cookie) {
    const parsed = parseCookies(req.headers.cookie);
    if (parsed[COOKIE_NAME]) return parsed[COOKIE_NAME];
  }
  const authHeader = req.headers && req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  if (req.url && req.url.includes('token=')) {
    try {
      const parsedUrl = new URL(req.url, 'http://localhost');
      const token = parsedUrl.searchParams.get('token');
      if (token) return token;
    } catch {
      // ignore malformed URL
    }
  }
  return null;
}

function setAuthCookie(res, token) {
  res.cookie(COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    maxAge: COOKIE_MAX_AGE_MS,
    path: '/',
  });
}

function clearAuthCookie(res) {
  res.clearCookie(COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
  });
}

async function requireAuth(req, res, next) {
  try {
    const token = extractToken(req);
    const payload = verifyToken(token);
    if (!payload || !payload.sub) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const user = await findUserById(payload.sub);
    if (!user) {
      return res.status(401).json({ error: 'User session is no longer valid' });
    }
    req.user = user;
    next();
  } catch (err) {
    console.error('[auth/requireAuth]', err);
    return res.status(500).json({ error: 'Authentication check failed' });
  }
}

module.exports = {
  COOKIE_NAME,
  hashPassword,
  verifyPassword,
  signToken,
  verifyToken,
  extractToken,
  setAuthCookie,
  clearAuthCookie,
  requireAuth,
};
