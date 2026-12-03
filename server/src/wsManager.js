const Y = require('yjs');
const syncProtocol = require('y-protocols/sync');
const awarenessProtocol = require('y-protocols/awareness');
const encoding = require('lib0/encoding');
const decoding = require('lib0/decoding');
const {
  getDbDriver,
  getDocumentById,
  getUserRoleForDocument,
  loadDocumentState,
  saveDocumentState,
  createSnapshot,
} = require('./db');
const { extractToken, verifyToken } = require('./auth');
const { RedisSyncBridge } = require('./redisSync');

const MSG_SYNC = 0;
const MSG_AWARENESS = 1;
const SAVE_DEBOUNCE_MS = 1000;
const PING_INTERVAL_MS = 30000;
const RATE_LIMIT_WINDOW_MS = 10000;
const RATE_LIMIT_MAX_MSGS = 300;

function sendMessage(conn, message) {
  if (conn.readyState === 1) {
    try {
      conn.send(message, (err) => {
        if (err) conn.close();
      });
    } catch {
      conn.close();
    }
  }
}

class Room {
  constructor(id, redisBridge, onMetricsUpdate) {
    this.id = id;
    this.doc = new Y.Doc();
    this.awareness = new awarenessProtocol.Awareness(this.doc);
    this.awareness.setLocalState(null);
    this.conns = new Map(); // ws -> { clientIds: Set<number>, role: string, userId: string }
    this.saveTimer = null;
    this.redisBridge = redisBridge;
    this.onMetricsUpdate = onMetricsUpdate;
    this.readyPromise = this.hydrate();

    // Broadcast local Y.Doc updates to all connected sockets + Redis + debounced DB save
    this.doc.on('update', (update, origin) => {
      if (origin === 'db-load') return;

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_SYNC);
      syncProtocol.writeUpdate(encoder, update);
      const message = encoding.toUint8Array(encoder);

      for (const conn of this.conns.keys()) {
        if (conn !== origin) {
          sendMessage(conn, message);
        }
      }

      if (origin !== 'redis' && this.redisBridge) {
        this.redisBridge.publishUpdate(this.id, update);
      }

      if (this.onMetricsUpdate) this.onMetricsUpdate();
      this.scheduleSave();
    });

    // Broadcast awareness updates
    this.awareness.on('update', ({ added, updated, removed }, origin) => {
      const changedClients = added.concat(updated, removed);
      if (origin && this.conns.has(origin)) {
        const meta = this.conns.get(origin);
        added.forEach((id) => meta.clientIds.add(id));
        removed.forEach((id) => meta.clientIds.delete(id));
      }

      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        encoder,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, changedClients)
      );
      const buff = encoding.toUint8Array(encoder);

      for (const conn of this.conns.keys()) {
        sendMessage(conn, buff);
      }
    });

    if (this.redisBridge) {
      this.redisBridge.subscribeRoom(this.id, (remoteUpdate) => {
        Y.applyUpdate(this.doc, remoteUpdate, 'redis');
      });
    }
  }

  async hydrate() {
    try {
      const savedState = await loadDocumentState(this.id);
      if (savedState && savedState.length > 0) {
        Y.applyUpdate(this.doc, savedState, 'db-load');
      }
    } catch (err) {
      console.error(`[ws] Failed to hydrate room ${this.id}:`, err.message);
    }
  }

  scheduleSave() {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveNow();
    }, SAVE_DEBOUNCE_MS);
  }

  async saveNow() {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    try {
      const state = Y.encodeStateAsUpdate(this.doc);
      const ymap = this.doc.getMap('metadata');
      const title = typeof ymap.get('title') === 'string' ? ymap.get('title') : undefined;
      await saveDocumentState(this.id, state, title);
    } catch (err) {
      console.error(`[ws] Failed to save room ${this.id}:`, err.message);
    }
  }

  async destroy() {
    await this.saveNow();
    if (this.redisBridge) {
      this.redisBridge.unsubscribeRoom(this.id);
    }
    this.awareness.destroy();
    this.doc.destroy();
  }
}

class WSManager {
  constructor() {
    this.rooms = new Map(); // roomId -> Room
    this.redisBridge = new RedisSyncBridge();
    this.metrics = {
      totalConnections: 0,
      totalUpdates: 0,
      startedAt: Date.now(),
    };
  }

  initRedis() {
    this.redisBridge.init();
  }

  async getOrCreateRoom(roomId) {
    let room = this.rooms.get(roomId);
    if (!room) {
      room = new Room(roomId, this.redisBridge, () => {
        this.metrics.totalUpdates += 1;
      });
      this.rooms.set(roomId, room);
    }
    await room.readyPromise;
    return room;
  }

  async handleConnection(conn, req) {
    // Parse roomId from URL path (e.g. /doc-abc123?token=...)
    const parsedUrl = new URL(req.url || '/', 'http://localhost');
    const roomId = decodeURIComponent(parsedUrl.pathname.replace(/^\/+/, ''));

    if (!roomId) {
      conn.close(4400, 'Room ID required');
      return;
    }

    // Authenticate user from httpOnly cookie, Bearer header, or query token
    const token = extractToken(req);
    const payload = verifyToken(token);
    if (!payload || !payload.sub) {
      conn.close(4401, 'Authentication required');
      return;
    }

    const docRecord = await getDocumentById(roomId);
    if (!docRecord) {
      conn.close(4404, 'Document not found');
      return;
    }

    const role = await getUserRoleForDocument(roomId, payload.sub);
    if (!role) {
      conn.close(4403, 'Access denied');
      return;
    }

    this.metrics.totalConnections += 1;
    const room = await this.getOrCreateRoom(roomId);
    if (conn.readyState !== 1) return;
    room.conns.set(conn, {
      clientIds: new Set(),
      role,
      userId: payload.sub,
    });

    // Per-connection sliding-window rate limiter
    let msgCount = 0;
    let windowStart = Date.now();

    // Send SyncStep1 to newly connected client
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MSG_SYNC);
    syncProtocol.writeSyncStep1(encoder, room.doc);
    sendMessage(conn, encoding.toUint8Array(encoder));

    // Send current awareness states
    const awarenessStates = room.awareness.getStates();
    if (awarenessStates.size > 0) {
      const awEncoder = encoding.createEncoder();
      encoding.writeVarUint(awEncoder, MSG_AWARENESS);
      encoding.writeVarUint8Array(
        awEncoder,
        awarenessProtocol.encodeAwarenessUpdate(room.awareness, Array.from(awarenessStates.keys()))
      );
      sendMessage(conn, encoding.toUint8Array(awEncoder));
    }

    // Heartbeat ping/pong
    let pongReceived = true;
    const pingInterval = setInterval(() => {
      if (!pongReceived) {
        conn.terminate();
        return;
      }
      pongReceived = false;
      try {
        conn.ping();
      } catch {
        conn.terminate();
      }
    }, PING_INTERVAL_MS);

    conn.on('pong', () => {
      pongReceived = true;
    });

    conn.on('message', (rawMessage) => {
      const now = Date.now();
      if (now - windowStart > RATE_LIMIT_WINDOW_MS) {
        windowStart = now;
        msgCount = 0;
      }
      msgCount += 1;
      if (msgCount > RATE_LIMIT_MAX_MSGS) {
        conn.close(4429, 'Rate limit exceeded');
        return;
      }

      try {
        const message = new Uint8Array(rawMessage);
        const decoder = decoding.createDecoder(message);
        const messageType = decoding.readVarUint(decoder);

        if (messageType === MSG_SYNC) {
          // Peek at sync sub-type to enforce server-side read-only RBAC for viewers
          const peekDecoder = decoding.createDecoder(message);
          decoding.readVarUint(peekDecoder); // MSG_SYNC
          const syncSubType = decoding.readVarUint(peekDecoder);

          if (role === 'viewer' && (syncSubType === syncProtocol.messageYjsSyncStep2 || syncSubType === syncProtocol.messageYjsUpdate)) {
            // Silently ignore write attempts from viewers
            return;
          }

          const respEncoder = encoding.createEncoder();
          encoding.writeVarUint(respEncoder, MSG_SYNC);
          syncProtocol.readSyncMessage(decoder, respEncoder, room.doc, conn);
          if (encoding.length(respEncoder) > 1) {
            sendMessage(conn, encoding.toUint8Array(respEncoder));
          }
        } else if (messageType === MSG_AWARENESS) {
          awarenessProtocol.applyAwarenessUpdate(
            room.awareness,
            decoding.readVarUint8Array(decoder),
            conn
          );
        }
      } catch (err) {
        console.error(`[ws] Error processing message in room ${roomId}:`, err.message);
      }
    });

    conn.on('close', () => {
      clearInterval(pingInterval);
      const meta = room.conns.get(conn);
      room.conns.delete(conn);

      if (meta && meta.clientIds.size > 0) {
        awarenessProtocol.removeAwarenessStates(
          room.awareness,
          Array.from(meta.clientIds),
          null
        );
      }

      if (room.conns.size === 0) {
        this.rooms.delete(roomId);
        room.destroy().catch((err) => {
          console.error(`[ws] Error destroying room ${roomId}:`, err.message);
        });
      }
    });
  }

  async createRoomSnapshot(docId, { label, createdBy, createdByName }) {
    const docRecord = await getDocumentById(docId);
    if (!docRecord) return null;

    let ydoc;
    let isTemp = false;
    const activeRoom = this.rooms.get(docId);
    if (activeRoom) {
      await activeRoom.readyPromise;
      ydoc = activeRoom.doc;
    } else {
      isTemp = true;
      ydoc = new Y.Doc();
      const saved = await loadDocumentState(docId);
      if (saved && saved.length > 0) {
        Y.applyUpdate(ydoc, saved);
      }
    }

    const stateUint8Array = Y.encodeStateAsUpdate(ydoc);
    const preview = ydoc.getText('quill').toString().trim().slice(0, 240);

    if (isTemp) ydoc.destroy();

    return createSnapshot({
      docId,
      label,
      preview,
      stateUint8Array,
      createdBy,
      createdByName,
    });
  }

  async restoreRoomSnapshot(docId, snap, user) {
    const activeRoom = await this.getOrCreateRoom(docId);

    // Save a safety snapshot before overwriting
    const currentState = Y.encodeStateAsUpdate(activeRoom.doc);
    const currentPreview = activeRoom.doc.getText('quill').toString().trim().slice(0, 240);
    await createSnapshot({
      docId,
      label: `Auto-backup before restoring "${snap.label}"`,
      preview: currentPreview,
      stateUint8Array: currentState,
      createdBy: user.id,
      createdByName: user.name,
    });

    // Decode snapshot delta into a temporary Y.Doc
    const snapDoc = new Y.Doc();
    Y.applyUpdate(snapDoc, snap.state);
    const targetDelta = snapDoc.getText('quill').toDelta();
    const targetTitle = snapDoc.getMap('metadata').get('title');
    snapDoc.destroy();

    // Apply clean transactional replacement to live Y.Doc so all connected clients converge
    activeRoom.doc.transact(() => {
      const ytext = activeRoom.doc.getText('quill');
      if (ytext.length > 0) {
        ytext.delete(0, ytext.length);
      }
      if (targetDelta.length > 0) {
        ytext.applyDelta(targetDelta);
      }
      if (typeof targetTitle === 'string' && targetTitle.trim()) {
        activeRoom.doc.getMap('metadata').set('title', targetTitle);
      }
    }, 'snapshot-restore');

    await activeRoom.saveNow();

    // If no active sockets are connected, release the temporary in-memory room
    if (activeRoom.conns.size === 0) {
      await activeRoom.destroy();
      this.rooms.delete(docId);
    }

    return true;
  }

  async closeRoom(docId) {
    const room = this.rooms.get(docId);
    if (!room) return;
    for (const conn of room.conns.keys()) {
      conn.close(4410, 'Document deleted');
    }
    this.rooms.delete(docId);
    await room.destroy();
  }

  getMetrics() {
    let activeConnections = 0;
    for (const room of this.rooms.values()) {
      activeConnections += room.conns.size;
    }
    return {
      activeRooms: this.rooms.size,
      activeConnections,
      totalConnections: this.metrics.totalConnections,
      totalUpdates: this.metrics.totalUpdates,
      redisEnabled: this.redisBridge.enabled,
      dbDriver: getDbDriver(),
      uptimeSeconds: Math.floor((Date.now() - this.metrics.startedAt) / 1000),
    };
  }

  async shutdown() {
    for (const [roomId, room] of this.rooms.entries()) {
      for (const conn of room.conns.keys()) {
        conn.close(1001, 'Server shutting down');
      }
      this.rooms.delete(roomId);
      await room.destroy();
    }
    await this.redisBridge.close();
  }
}

module.exports = { WSManager };
