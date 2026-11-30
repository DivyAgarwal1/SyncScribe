const path = require('path');
const fs = require('fs');
const express = require('express');
const cors = require('cors');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const authRoutes = require('./routes/auth');
const createDocsRouter = require('./routes/docs');

function createApp(wsManager) {
  const app = express();

  app.set('trust proxy', 1);

  const allowedOrigin = process.env.CLIENT_ORIGIN || 'http://localhost:5173';
  app.use(
    cors({
      origin: (origin, cb) => {
        if (!origin || origin === allowedOrigin || process.env.NODE_ENV !== 'production') {
          cb(null, true);
        } else {
          cb(null, false);
        }
      },
      credentials: true,
    })
  );

  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  // Rate limiting on auth and API routes (disabled in test env to keep tests fast)
  if (process.env.NODE_ENV !== 'test') {
    const authLimiter = rateLimit({
      windowMs: 15 * 60 * 1000,
      max: 50,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many authentication attempts. Please try again later.' },
    });
    const apiLimiter = rateLimit({
      windowMs: 60 * 1000,
      max: 120,
      standardHeaders: true,
      legacyHeaders: false,
      message: { error: 'Too many requests. Please slow down.' },
    });
    app.use('/api/auth', authLimiter);
    app.use('/api', apiLimiter);
  }

  // Health & observability endpoints
  app.get('/health', (req, res) => {
    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      metrics: wsManager ? wsManager.getMetrics() : {},
    });
  });

  // REST API routes
  app.use('/api/auth', authRoutes);
  app.use('/api/docs', createDocsRouter(wsManager));

  // Return 404 JSON for unknown /api routes
  app.use('/api', (req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Serve compiled frontend client in production
  const clientDistPath = path.join(__dirname, '../../client/dist');
  if (fs.existsSync(clientDistPath)) {
    app.use(express.static(clientDistPath));

    app.get('/{*splat}', (req, res) => {
      const indexFile = path.join(clientDistPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Client build not found. Run npm run build.');
      }
    });
  }

  return app;
}

module.exports = { createApp };
