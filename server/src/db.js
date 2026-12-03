const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

let driver = null; // 'postgres' | 'sqlite'
let sqliteDb = null;
let pgPool = null;

function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

function shouldUsePgSsl(databaseUrl) {
  if (process.env.DATABASE_SSL === 'false' || databaseUrl.includes('sslmode=disable')) {
    return false;
  }
  if (process.env.DATABASE_SSL === 'true' || databaseUrl.includes('sslmode=require')) {
    return { rejectUnauthorized: false };
  }
  if (process.env.NODE_ENV === 'production') {
    const isLocal = /@(localhost|127\.0\.0\.1|postgres|db)(:|\/)/i.test(databaseUrl);
    if (!isLocal) {
      return { rejectUnauthorized: false };
    }
  }
  return false;
}

async function queryOne(sql, params = []) {
  if (!driver) await initDb();
  if (driver === 'postgres') {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows[0] || null;
  }
  return sqliteDb.prepare(sql).get(...params) || null;
}

async function queryAll(sql, params = []) {
  if (!driver) await initDb();
  if (driver === 'postgres') {
    const res = await pgPool.query(toPgSql(sql), params);
    return res.rows;
  }
  return sqliteDb.prepare(sql).all(...params);
}

async function execute(sql, params = []) {
  if (!driver) await initDb();
  if (driver === 'postgres') {
    await pgPool.query(toPgSql(sql), params);
    return;
  }
  sqliteDb.prepare(sql).run(...params);
}

async function initDb(customPath) {
  if (driver) return driver;

  const usePostgres = Boolean(process.env.DATABASE_URL) && customPath !== ':memory:';

  if (usePostgres) {
    const { Pool } = require('pg');
    const databaseUrl = process.env.DATABASE_URL;
    pgPool = new Pool({
      connectionString: databaseUrl,
      ssl: shouldUsePgSsl(databaseUrl),
      max: 20,
      idleTimeoutMillis: 30000,
    });
    driver = 'postgres';

    await pgPool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        email TEXT UNIQUE NOT NULL,
        name TEXT NOT NULL,
        password_hash TEXT NOT NULL,
        color TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS documents (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        public_access TEXT NOT NULL DEFAULT 'editor' CHECK(public_access IN ('none', 'viewer', 'editor')),
        yjs_state BYTEA,
        created_at BIGINT NOT NULL,
        updated_at BIGINT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS document_permissions (
        doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('owner', 'editor', 'viewer')),
        created_at BIGINT NOT NULL,
        PRIMARY KEY (doc_id, user_id)
      );

      CREATE TABLE IF NOT EXISTS document_snapshots (
        id TEXT PRIMARY KEY,
        doc_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
        label TEXT NOT NULL,
        preview TEXT NOT NULL,
        state BYTEA NOT NULL,
        created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
        created_by_name TEXT NOT NULL,
        created_at BIGINT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_docs_owner ON documents(owner_id);
      CREATE INDEX IF NOT EXISTS idx_perms_user ON document_permissions(user_id);
      CREATE INDEX IF NOT EXISTS idx_snapshots_doc ON document_snapshots(doc_id, created_at DESC);
    `);

    console.log('[db] Connected to PostgreSQL');
    return driver;
  }

  const { DatabaseSync } = require('node:sqlite');
  const dbPath = customPath || process.env.DB_PATH || path.join(__dirname, '../data/syncscribe.sqlite');
  if (dbPath !== ':memory:') {
    const dir = path.dirname(dbPath);
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }

  sqliteDb = new DatabaseSync(dbPath);
  sqliteDb.exec('PRAGMA journal_mode = WAL;');
  sqliteDb.exec('PRAGMA foreign_keys = ON;');

  sqliteDb.exec(`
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

  driver = 'sqlite';
  return driver;
}

function getDbDriver() {
  return driver || 'uninitialized';
}

async function closeDb() {
  if (pgPool) {
    await pgPool.end();
    pgPool = null;
  }
  if (sqliteDb) {
    sqliteDb.close();
    sqliteDb = null;
  }
  driver = null;
}

// --- User Queries ---

function sanitizeUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    color: row.color,
    createdAt: Number(row.created_at),
  };
}

async function createUser({ email, name, passwordHash, color }) {
  const id = 'usr_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const now = Date.now();
  const normalizedEmail = email.trim().toLowerCase();

  await execute(
    'INSERT INTO users (id, email, name, password_hash, color, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [id, normalizedEmail, name.trim(), passwordHash, color, now]
  );

  return sanitizeUser({ id, email: normalizedEmail, name: name.trim(), color, created_at: now });
}

async function findUserByEmail(email) {
  return queryOne('SELECT * FROM users WHERE email = ?', [email.trim().toLowerCase()]);
}

async function findUserById(id) {
  const row = await queryOne('SELECT * FROM users WHERE id = ?', [id]);
  return sanitizeUser(row);
}

async function updateUserName(userId, name) {
  await execute('UPDATE users SET name = ? WHERE id = ?', [name.trim(), userId]);
  return findUserById(userId);
}

// --- Document & Permission Queries ---

async function createDocument({ id, title, ownerId, publicAccess = 'editor' }) {
  const docId = id || 'doc-' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const now = Date.now();
  const cleanTitle = (title || 'Untitled Document').trim() || 'Untitled Document';

  await execute(
    'INSERT INTO documents (id, title, owner_id, public_access, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    [docId, cleanTitle, ownerId, publicAccess, now, now]
  );

  await execute(
    `INSERT INTO document_permissions (doc_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(doc_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [docId, ownerId, 'owner', now]
  );

  return getDocumentById(docId);
}

async function getDocumentById(docId) {
  const row = await queryOne(
    `SELECT d.id, d.title, d.owner_id, d.public_access, d.created_at, d.updated_at, u.name AS owner_name, u.email AS owner_email
     FROM documents d
     JOIN users u ON u.id = d.owner_id
     WHERE d.id = ?`,
    [docId]
  );

  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    ownerId: row.owner_id,
    ownerName: row.owner_name,
    ownerEmail: row.owner_email,
    publicAccess: row.public_access,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

async function getUserRoleForDocument(docId, userId) {
  const doc = await queryOne('SELECT owner_id, public_access FROM documents WHERE id = ?', [docId]);
  if (!doc) return null;
  if (doc.owner_id === userId) return 'owner';

  const perm = await queryOne(
    'SELECT role FROM document_permissions WHERE doc_id = ? AND user_id = ?',
    [docId, userId]
  );

  if (perm) return perm.role;
  if (doc.public_access === 'editor') return 'editor';
  if (doc.public_access === 'viewer') return 'viewer';
  return null;
}

async function listDocumentsForUser(userId) {
  const rows = await queryAll(
    `SELECT d.id, d.title, d.owner_id, d.public_access, d.created_at, d.updated_at,
            COALESCE(p.role, CASE WHEN d.owner_id = ? THEN 'owner' ELSE d.public_access END) AS role,
            u.name AS owner_name
     FROM documents d
     JOIN users u ON u.id = d.owner_id
     LEFT JOIN document_permissions p ON p.doc_id = d.id AND p.user_id = ?
     WHERE d.owner_id = ? OR p.user_id = ?
     ORDER BY d.updated_at DESC
     LIMIT 50`,
    [userId, userId, userId, userId]
  );

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    ownerId: r.owner_id,
    ownerName: r.owner_name,
    publicAccess: r.public_access,
    role: r.role,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
}

async function updateDocument(docId, { title, publicAccess }) {
  const now = Date.now();
  if (typeof title === 'string') {
    await execute('UPDATE documents SET title = ?, updated_at = ? WHERE id = ?', [
      title.trim() || 'Untitled Document',
      now,
      docId,
    ]);
  }
  if (typeof publicAccess === 'string' && ['none', 'viewer', 'editor'].includes(publicAccess)) {
    await execute('UPDATE documents SET public_access = ?, updated_at = ? WHERE id = ?', [
      publicAccess,
      now,
      docId,
    ]);
  }
  return getDocumentById(docId);
}

async function deleteDocument(docId) {
  await execute('DELETE FROM documents WHERE id = ?', [docId]);
}

async function listCollaborators(docId) {
  return queryAll(
    `SELECT u.id, u.email, u.name, u.color, p.role
     FROM document_permissions p
     JOIN users u ON u.id = p.user_id
     WHERE p.doc_id = ?
     ORDER BY CASE p.role WHEN 'owner' THEN 0 WHEN 'editor' THEN 1 ELSE 2 END, u.name ASC`,
    [docId]
  );
}

async function setDocumentPermission(docId, userId, role) {
  const now = Date.now();
  await execute(
    `INSERT INTO document_permissions (doc_id, user_id, role, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(doc_id, user_id) DO UPDATE SET role = EXCLUDED.role`,
    [docId, userId, role, now]
  );
}

async function removeDocumentPermission(docId, userId) {
  await execute(
    'DELETE FROM document_permissions WHERE doc_id = ? AND user_id = ? AND role != ?',
    [docId, userId, 'owner']
  );
}

// --- Yjs Binary State Persistence ---

async function loadDocumentState(docId) {
  const row = await queryOne('SELECT yjs_state FROM documents WHERE id = ?', [docId]);
  if (!row || !row.yjs_state) return null;
  return new Uint8Array(row.yjs_state);
}

async function saveDocumentState(docId, stateUint8Array, title) {
  const now = Date.now();
  const buf = Buffer.from(stateUint8Array);
  if (typeof title === 'string' && title.trim()) {
    await execute('UPDATE documents SET yjs_state = ?, title = ?, updated_at = ? WHERE id = ?', [
      buf,
      title.trim(),
      now,
      docId,
    ]);
  } else {
    await execute('UPDATE documents SET yjs_state = ?, updated_at = ? WHERE id = ?', [
      buf,
      now,
      docId,
    ]);
  }
}

// --- Version History Snapshots ---

async function createSnapshot({ docId, label, preview, stateUint8Array, createdBy, createdByName }) {
  const id = 'snap_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
  const now = Date.now();
  const cleanLabel = (label || 'Manual Snapshot').trim();
  const cleanPreview = (preview || '').slice(0, 240);

  await execute(
    `INSERT INTO document_snapshots (id, doc_id, label, preview, state, created_by, created_by_name, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      id,
      docId,
      cleanLabel,
      cleanPreview,
      Buffer.from(stateUint8Array),
      createdBy || null,
      createdByName || 'Unknown',
      now,
    ]
  );

  return {
    id,
    docId,
    label: cleanLabel,
    preview: cleanPreview,
    createdByName: createdByName || 'Unknown',
    createdAt: now,
  };
}

async function listSnapshots(docId) {
  const rows = await queryAll(
    `SELECT id, doc_id, label, preview, created_by_name, created_at
     FROM document_snapshots
     WHERE doc_id = ?
     ORDER BY created_at DESC
     LIMIT 50`,
    [docId]
  );

  return rows.map((r) => ({
    id: r.id,
    docId: r.doc_id,
    label: r.label,
    preview: r.preview,
    createdByName: r.created_by_name,
    createdAt: Number(r.created_at),
  }));
}

async function getSnapshotById(docId, snapId) {
  const row = await queryOne(
    'SELECT * FROM document_snapshots WHERE id = ? AND doc_id = ?',
    [snapId, docId]
  );
  if (!row) return null;
  return {
    id: row.id,
    docId: row.doc_id,
    label: row.label,
    preview: row.preview,
    state: new Uint8Array(row.state),
    createdByName: row.created_by_name,
    createdAt: Number(row.created_at),
  };
}

module.exports = {
  initDb,
  getDbDriver,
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
