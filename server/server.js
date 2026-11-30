require('dotenv').config();
const http = require('http');
const WebSocket = require('ws');
const { initDb, closeDb } = require('./src/db');
const { WSManager } = require('./src/wsManager');
const { createApp } = require('./src/app');

const port = process.env.PORT || 1234;
const WS_MAX_PAYLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

initDb();

const wsManager = new WSManager();
wsManager.initRedis();

const app = createApp(wsManager);
const server = http.createServer(app);

const wss = new WebSocket.Server({
  server,
  maxPayload: WS_MAX_PAYLOAD_BYTES,
});

wss.on('connection', (conn, req) => {
  wsManager.handleConnection(conn, req);
});

server.listen(port, () => {
  console.log(`SyncScribe HTTP & WebSocket server listening on port ${port}`);
});

async function shutdown(signal) {
  console.log(`\nReceived ${signal}. Gracefully shutting down...`);
  await wsManager.shutdown();
  wss.close(() => {
    server.close(() => {
      closeDb();
      console.log('Shutdown complete.');
      process.exit(0);
    });
  });
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
