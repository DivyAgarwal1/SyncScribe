const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

let db = null;

function initDb(customPath) {
  if (db) return db;

  const dbPath = customPath || process.env.DB_PATH || path.join(__dirname, '../data/syncscribe.sqlite');
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');

  db.exec(`
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      email TEXT UNIQUE NOT NULL,
      name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      color TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      public_access TEXT NOT NULL DEFAULT 'editor' CHECK(public_access IN ('none', 'viewer', 'editor')),
      yjs_state BLOB,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_permissions (
      doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('owner', 'editor', 'viewer')),
      created_at INTEGER NOT NULL,
      PRIMARY KEY (doc_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS document_snapshots (
      id TEXT PRIMARY KEY,
      doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
      label TEXT NOT NULL,
      preview TEXT NOT NULL,
      state BLOB NOT NULL,
      created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
      created_by_name TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_docs_owner ON documents(owner_id);
    CREATE INDEX IF NOT EXISTS idx_perms_user ON document_permissions(user_id);
    CREATE INDEX IF NOT EXISTS idx_snapshots_doc ON document_snapshots(doc_id, created_at DESC);
  `);

  return db;
}

function getDb() {
  if (!db) return initDb();
  return db;
}

function closeDb() {
  if (db) {
    db.close();
    db = null;
  }
}

// --- User Queries ---

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    color: row.color,
    createdAt: row.created_at,
  };
}

function createUser({ email, name, passwordHash, color }) {
  const conn = getDb();
  const id = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const now = Date.now();
  const normalizedEmail = email.trim().toLowerCase();

  conn
    .prepare(
      'INSERT INTO users (id, email, name, password_hash, color, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(id, normalizedEmail, name.trim(), passwordHash, color, now);

  return sanitizeUser({ id, email: normalizedEmail, name: name.trim(), color, created_at: now });
}

function findUserByEmail(email) {
  const conn = getDb();
  return conn
    .prepare('SELECT * FROM users WHERE email = ?')
    .get(email.trim().toLowerCase());
}

function findUserById(id) {
  const conn = getDb();
  const row = conn.prepare('SELECT * FROM users WHERE id = ?').get(id);
  return sanitizeUser(row);
}

function updateUserName(userId, name) {
  const conn = getDb();
  conn.prepare('UPDATE users SET name = ? WHERE id = ?').run(name.trim(), userId);
  return findUserById(userId);
}

// --- Document & Permission Queries ---

function createDocument({ id, title, ownerId, publicAccess = 'editor' }) {
  const conn = getDb();
  const docId = id || 'doc-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const now = Date.now();
  const cleanTitle = (title || 'Untitled Document').trim() || 'Untitled Document';

  conn
    .prepare(
      'INSERT INTO documents (id, title, owner_id, public_access, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    )
    .run(docId, cleanTitle, ownerId, publicAccess, now, now);

  conn
    .prepare(
      'INSERT OR REPLACE INTO document_permissions (doc_id, user_id, role, created_at) VALUES (?, ?, ?, ?)'
    )
    .run(docId, ownerId, 'owner', now);

  return getDocumentById(docId);
}

function getDocumentById(docId) {
  const conn = getDb();
  const row = conn
    .prepare(
      `SELECT d.id, d.title, d.owner_id, d.public_access, d.created_at, d.updated_at, u.name AS owner_name, u.email AS owner_email
       FROM documents d
       JOIN users u ON u.id = d.owner_id
       WHERE d.id = ?`
    )
    .get(docId);

  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerEmail: row.owner_email,
    publicAccess: row.public_access,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getUserRoleForDocument(docId, userId) {
  const conn = getDb();
  const doc = conn
    .prepare('SELECT owner_id, public_access FROM documents WHERE id = ?')
    .get(docId);
  if (!doc) return null;
  if (doc.owner_id === userId) return 'owner';

  const perm = conn
    .prepare('SELECT role FROM document_permissions WHERE doc_id = ? AND user_id = ?')
    .get(docId, userId);

  if (perm) return perm.role;
  if (doc.public_access === 'editor') return 'editor';
  if (doc.public_access === 'viewer') return 'viewer';
  return null;
}

function listDocumentsForUser(userId) {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT d.id, d.title, d.owner_id, d.public_access, d.created_at, d.updated_at,
              COALESCE(p.role, CASE WHEN d.owner_id = ? THEN 'owner' ELSE d.public_access END) AS role,
              u.name AS owner_name
       FROM documents d
       JOIN users u ON u.id = d.owner_id
       LEFT JOIN document_permissions p ON p.doc_id = d.id AND p.user_id = ?
       WHERE d.owner_id = ? OR p.user_id = ?
       ORDER BY d.updated_at DESC
       LIMIT 50`
    )
    .all(userId, userId, userId, userId);

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    publicAccess: r.public_access,
    role: r.role,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

function updateDocument(docId, { title, publicAccess }) {
  const conn = getDb();
  const now = Date.now();
  if (typeof title === 'string') {
    conn
      .prepare('UPDATE documents SET title = ?, updated_at = ? WHERE id = ?')
      .run(title.trim() || 'Untitled Document', now, docId);
  }
  if (typeof publicAccess === 'string' && ['none', 'viewer', 'editor'].includes(publicAccess)) {
    conn
      .prepare('UPDATE documents SET public_access = ?, updated_at = ? WHERE id = ?')
      .run(publicAccess, now, docId);
  }
  return getDocumentById(docId);
}

function deleteDocument(docId) {
  const conn = getDb();
  conn.prepare('DELETE FROM documents WHERE id = ?').run(docId);
}

function listCollaborators(docId) {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT u.id, u.email, u.name, u.color, p.role
       FROM document_permissions p
       JOIN users u ON u.id = p.user_id
       WHERE p.doc_id = ?
       ORDER BY CASE p.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.name ASC`
    )
    .all(docId);
  return rows;
}

function setDocumentPermission(docId, userId, role) {
  const conn = getDb();
  const now = Date.now();
  conn
    .prepare(
      `INSERT INTO document_permissions (doc_id, user_id, role, created_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(doc_id, user_id) DO UPDATE SET role = excluded.role`
    )
    .run(docId, userId, role, now);
}

function removeDocumentPermission(docId, userId) {
  const conn = getDb();
  conn
    .prepare('DELETE FROM document_permissions WHERE doc_id = ? AND user_id = ? AND role != ?')
    .run(docId, userId, 'owner');
}

// --- Yjs Binary State Persistence ---

function loadDocumentState(docId) {
  const conn = getDb();
  const row = conn.prepare('SELECT yjs_state FROM documents WHERE id = ?').get(docId);
  if (!row || !row.yjs_state) return null;
  return new Uint8Array(row.yjs_state);
}

function saveDocumentState(docId, stateUint8Array, title) {
  const conn = getDb();
  const now = Date.now();
  const buf = Buffer.from(stateUint8Array);
  if (typeof title === 'string' && title.trim()) {
    conn
      .prepare('UPDATE documents SET yjs_state = ?, title = ?, updated_at = ? WHERE id = ?')
      .run(buf, title.trim(), now, docId);
  } else {
    conn
      .prepare('UPDATE documents SET yjs_state = ?, updated_at = ? WHERE id = ?')
      .run(buf, now, docId);
  }
}

// --- Version History Snapshots ---

function createSnapshot({ docId, label, preview, stateUint8Array, createdBy, createdByName }) {
  const conn = getDb();
  const id = 'snap_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const now = Date.now();
  const cleanLabel = (label || 'Manual Snapshot').trim();
  const cleanPreview = (preview || '').slice(0, 240);

  conn
    .prepare(
      `INSERT INTO document_snapshots (id, doc_id, label, preview, state, created_by, created_by_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(id, docId, cleanLabel, cleanPreview, Buffer.from(stateUint8Array), createdBy || null, createdByName || 'Unknown', now);

  return {
    id,
    docId,
    label: cleanLabel,
    preview: cleanPreview,
    createdByName: createdByName || 'Unknown',
    createdAt: now,
  };
}

function listSnapshots(docId) {
  const conn = getDb();
  const rows = conn
    .prepare(
      `SELECT id, doc_id, label, preview, created_by_name, created_at
       FROM document_snapshots
       WHERE doc_id = ?
       ORDER BY created_at DESC
       LIMIT 50`
    )
    .all(docId);

  return rows.map((r) => ({
    id: r.id,
    docId: r.doc_id,
    label: r.label,
    preview: r.preview,
    createdByName: r.created_by_name,
    createdAt: r.created_at,
  }));
}

function getSnapshotById(docId, snapId) {
  const conn = getDb();
  const row = conn
    .prepare('SELECT * FROM document_snapshots WHERE id = ? AND doc_id = ?')
    .get(snapId, docId);
  if (!row) return null;
  return {
    id: row.id,
    docId: row.doc_id,
    label: row.label,
    preview: row.preview,
    state: new Uint8Array(row.state),
    createdByName: row.created_by_name,
    createdAt: row.created_at,
  };
}

module.exports = {
  initDb,
  getDb,
  closeDb,
  sanitizeUser,
  createUser,
  findUserByEmail,
  findUserById,
  updateUserName,
  createDocument,
  getDocumentById,
  getUserRoleForDocument,
  listDocumentsForUser,
  updateDocument,
  deleteDocument,
  listCollaborators,
  setDocumentPermission,
  removeDocumentPermission,
  loadDocumentState,
  saveDocumentState,
  createSnapshot,
  listSnapshots,
  getSnapshotById,
};
