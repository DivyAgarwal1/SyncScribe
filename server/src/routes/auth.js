const express = require('express');
const { createUser, findUserByEmail, sanitizeUser, updateUserName } = require('../db');
const { hashPassword, verifyPassword, signToken, setAuthCookie, clearAuthCookie, requireAuth } = require('../auth');

const router = express.Router();

const AVATAR_COLORS = [
  '#4f46e5',
  '#ec4899',
  '#14b8a6',
  '#f59e0b',
  '#8b5cf6',
  '#ef4444',
  '#10b981',
  '#0284c7',
];

function isValidEmail(email) {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

router.post('/register', async (req, res) => {
  try {
    const { email, password, name } = req.body || {};

    if (!isValidEmail(email)) {
      return res.status(400).json({ error: 'Please provide a valid email address.' });
    }
    if (typeof password !== 'string' || password.length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters long.' });
    }

    const existing = await findUserByEmail(email);
    if (existing) {
      return res.status(409).json({ error: 'An account with this email already exists.' });
    }

    const derivedName =
      typeof name === 'string' && name.trim().length > 0
        ? name.trim().slice(0, 40)
        : email.split('@')[0].replace(/^[a-z]/, (c) => c.toUpperCase());

    const passwordHash = await hashPassword(password);
    const color = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    const user = await createUser({ email, name: derivedName, passwordHash, color });

    const token = signToken(user);
    setAuthCookie(res, token);

    return res.status(201).json({ user });
  } catch (err) {
    console.error('[auth/register]', err);
    return res.status(500).json({ error: 'Failed to create account.' });
  }
});

router.post('/login', async (req, res) => {
  try {
    const { email, password } = req.body || {};

    if (typeof email !== 'string' || typeof password !== 'string' || !email.trim() || !password) {
      return res.status(400).json({ error: 'Email and password are required.' });
    }

    const row = await findUserByEmail(email);
    if (!row) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const valid = await verifyPassword(password, row.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid email or password.' });
    }

    const user = sanitizeUser(row);
    const token = signToken(user);
    setAuthCookie(res, token);

    return res.json({ user });
  } catch (err) {
    console.error('[auth/login]', err);
    return res.status(500).json({ error: 'Failed to sign in.' });
  }
});

router.post('/logout', (req, res) => {
  clearAuthCookie(res);
  return res.json({ ok: true });
});

router.get('/me', requireAuth, (req, res) => {
  return res.json({ user: req.user });
});

router.patch('/me', requireAuth, async (req, res) => {
  try {
    const { name } = req.body || {};
    if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 40) {
      return res.status(400).json({ error: 'Display name must be between 1 and 40 characters.' });
    }
    const updated = await updateUserName(req.user.id, name);
    const token = signToken(updated);
    setAuthCookie(res, token);
    return res.json({ user: updated });
  } catch (err) {
    console.error('[auth/me]', err);
    return res.status(500).json({ error: 'Failed to update profile.' });
  }
});

module.exports = router;
