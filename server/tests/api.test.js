const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('http');
const WebSocket = require('ws');
const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = 'test-secret-key';

const { initDb, closeDb } = require('../src/db');
const { WSManager } = require('../src/wsManager');
const { createApp } = require('../src/app');

let server;
let wss;
let wsManager;
let baseUrl;
let wsBaseUrl;

async function apiFetch(path, { method = 'GET', body, cookie } = {}) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, cookie: setCookie ? setCookie.split(';')[0] : null };
}

function sendYjsUpdate(ws, ydoc) {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, 0); // MSG_SYNC
  syncProtocol.writeUpdate(encoder, Y.encodeStateAsUpdate(ydoc));
  ws.send(encoding.toUint8Array(encoder));
}

function connectWs(roomId, cookie) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(`${wsBaseUrl}/${roomId}`, {
      headers: cookie ? { Cookie: cookie } : {},
    });
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}

describe('SyncScribe Backend Integration', () => {
  before(async () => {
    await initDb(':memory:');
    wsManager = new WSManager();
    const app = createApp(wsManager);
    server = http.createServer(app);
    wss = new WebSocket.Server({ server });
    wss.on('connection', (conn, req) => wsManager.handleConnection(conn, req));

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    baseUrl = `http://127.0.0.1:${port}`;
    wsBaseUrl = `ws://127.0.0.1:${port}`;
  });

  after(async () => {
    await wsManager.shutdown();
    await new Promise((resolve) => wss.close(resolve));
    await new Promise((resolve) => server.close(resolve));
    await closeDb();
  });

  it('GET /health returns ok status and metrics', async () => {
    const res = await apiFetch('/health');
    assert.equal(res.status, 200);
    assert.equal(res.data.status, 'ok');
    assert.equal(typeof res.data.metrics.activeRooms, 'number');
  });

  it('registers, hashes passwords, authenticates, and never leaks password_hash', async () => {
    const reg = await apiFetch('/api/auth/register', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'password123', name: 'Alice' },
    });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.email, 'alice@example.com');
    assert.equal(reg.data.user.password_hash, undefined);
    assert.equal(reg.data.user.password, undefined);
    assert.ok(reg.cookie && reg.cookie.startsWith('syncscribe_token='));

    const badLogin = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'wrongpassword' },
    });
    assert.equal(badLogin.status, 401);

    const me = await apiFetch('/api/auth/me', { cookie: reg.cookie });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.name, 'Alice');
  });

  it('enforces document RBAC and version history snapshots end-to-end', async () => {
    const alice = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: 'password123' },
    });

    const bob = await apiFetch('/api/auth/register', {
      method: 'POST',
      body: { email: 'bob@example.com', password: 'password456', name: 'Bob' },
    });

    // Alice creates a private document
    const created = await apiFetch('/api/docs', {
      method: 'POST',
      cookie: alice.cookie,
      body: { title: 'Architecture RFC', publicAccess: 'none' },
    });
    assert.equal(created.status, 201);
    const docId = created.data.document.id;

    // Bob is denied access
    const bobDenied = await apiFetch(`/api/docs/${docId}`, { cookie: bob.cookie });
    assert.equal(bobDenied.status, 403);

    // Alice invites Bob as viewer
    const invite = await apiFetch(`/api/docs/${docId}/permissions`, {
      method: 'POST',
      cookie: alice.cookie,
      body: { email: 'bob@example.com', role: 'viewer' },
    });
    assert.equal(invite.status, 200);

    // Bob can read but cannot edit title
    const bobRead = await apiFetch(`/api/docs/${docId}`, { cookie: bob.cookie });
    assert.equal(bobRead.status, 200);
    assert.equal(bobRead.data.document.role, 'viewer');

    const bobEdit = await apiFetch(`/api/docs/${docId}`, {
      method: 'PATCH',
      cookie: bob.cookie,
      body: { title: 'Hacked Title' },
    });
    assert.equal(bobEdit.status, 403);

    // Alice writes via WebSocket, Bob attempts unauthorized write via WebSocket
    const aliceWs = await connectWs(docId, alice.cookie);
    const aliceDoc = new Y.Doc();
    aliceDoc.getText('quill').insert(0, 'Hello SyncScribe v1');
    sendYjsUpdate(aliceWs, aliceDoc);

    await new Promise((r) => setTimeout(r, 100));

    // Create a snapshot of v1
    const snapRes = await apiFetch(`/api/docs/${docId}/snapshots`, {
      method: 'POST',
      cookie: alice.cookie,
      body: { label: 'v1 baseline' },
    });
    assert.equal(snapRes.status, 201);
    assert.ok(snapRes.data.snapshot.preview.includes('Hello SyncScribe v1'));

    // Bob connects as viewer and tries to inject an update (should be ignored server-side)
    const bobWs = await connectWs(docId, bob.cookie);
    const bobDoc = new Y.Doc();
    bobDoc.getText('quill').insert(0, 'UNAUTHORIZED_WRITE');
    sendYjsUpdate(bobWs, bobDoc);

    await new Promise((r) => setTimeout(r, 100));

    // Verify server room text does not contain Bob's unauthorized write
    const room = wsManager.rooms.get(docId);
    assert.equal(room.doc.getText('quill').toString(), 'Hello SyncScribe v1');

    // Alice edits doc to v2
    aliceDoc.getText('quill').insert(19, ' — updated to v2');
    sendYjsUpdate(aliceWs, aliceDoc);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(room.doc.getText('quill').toString().includes('updated to v2'));

    // Alice restores v1 snapshot
    const restoreRes = await apiFetch(
      `/api/docs/${docId}/snapshots/${snapRes.data.snapshot.id}/restore`,
      { method: 'POST', cookie: alice.cookie }
    );
    assert.equal(restoreRes.status, 200);
    assert.equal(room.doc.getText('quill').toString(), 'Hello SyncScribe v1');

    // Close sockets
    aliceWs.close();
    bobWs.close();
    aliceDoc.destroy();
    bobDoc.destroy();
  });
});
