const express = require('express');
const {
  createDocument,
  getDocumentById,
  getUserRoleForDocument,
  listDocumentsForUser,
  updateDocument,
  deleteDocument,
  listCollaborators,
  setDocumentPermission,
  removeDocumentPermission,
  findUserByEmail,
  listSnapshots,
  getSnapshotById,
} = require('../db');
const { requireAuth } = require('../auth');

function createDocsRouter(wsManager) {
  const router = express.Router();
  router.use(requireAuth);

  // List user's documents
  router.get('/', (req, res) => {
    const docs = listDocumentsForUser(req.user.id);
    return res.json({ documents: docs });
  });

  // Create a new document
  router.post('/', (req, res) => {
    const { title, publicAccess } = req.body || {};
    const validAccess = ['none', 'viewer', 'editor'].includes(publicAccess) ? publicAccess : 'editor';
    const doc = createDocument({
      title: typeof title === 'string' ? title : 'Untitled Document',
      ownerId: req.user.id,
      publicAccess: validAccess,
    });
    return res.status(201).json({
      document: { ...doc, role: 'owner' },
    });
  });

  // Get document metadata + effective role + collaborators
  router.get('/:id', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    const role = getUserRoleForDocument(doc.id, req.user.id);
    if (!role) {
      return res.status(403).json({ error: 'You do not have permission to access this document.' });
    }
    const collaborators = listCollaborators(doc.id);
    return res.json({
      document: { ...doc, role },
      collaborators,
    });
  });

  // Update title or publicAccess
  router.patch('/:id', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    const role = getUserRoleForDocument(doc.id, req.user.id);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'You do not have permission to edit this document.' });
    }

    const { title, publicAccess } = req.body || {};
    if (publicAccess !== undefined && role !== 'owner') {
      return res.status(403).json({ error: 'Only the document owner can change sharing settings.' });
    }

    const updated = updateDocument(doc.id, {
      title: typeof title === 'string' ? title : undefined,
      publicAccess: role === 'owner' ? publicAccess : undefined,
    });

    return res.json({ document: { ...updated, role } });
  });

  // Delete document (owner only)
  router.delete('/:id', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    const role = getUserRoleForDocument(doc.id, req.user.id);
    if (role !== 'owner') {
      return res.status(403).json({ error: 'Only the document owner can delete this document.' });
    }
    if (wsManager) {
      wsManager.closeRoom(doc.id);
    }
    deleteDocument(doc.id);
    return res.json({ ok: true });
  });

  // Invite or update collaborator role (owner only)
  router.post('/:id/permissions', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    if (getUserRoleForDocument(doc.id, req.user.id) !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can manage collaborators.' });
    }

    const { email, role } = req.body || {};
    if (!email || !['editor', 'viewer'].includes(role)) {
      return res.status(400).json({ error: 'Valid email and role (editor or viewer) are required.' });
    }

    const targetUser = findUserByEmail(email);
    if (!targetUser) {
      return res.status(404).json({ error: 'No SyncScribe user found with that email.' });
    }
    if (targetUser.id === req.user.id) {
      return res.status(400).json({ error: 'You are already the owner of this document.' });
    }

    setDocumentPermission(doc.id, targetUser.id, role);
    return res.json({ collaborators: listCollaborators(doc.id) });
  });

  // Remove collaborator (owner only)
  router.delete('/:id/permissions/:userId', (req, res) => {
    const doc = getDocumentById(req.params.id);
    if (!doc) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    if (getUserRoleForDocument(doc.id, req.user.id) !== 'owner') {
      return res.status(403).json({ error: 'Only the owner can manage collaborators.' });
    }

    removeDocumentPermission(doc.id, req.params.userId);
    return res.json({ collaborators: listCollaborators(doc.id) });
  });

  // List version history snapshots
  router.get('/:id/snapshots', (req, res) => {
    const role = getUserRoleForDocument(req.params.id, req.user.id);
    if (!role) {
      return res.status(403).json({ error: 'Access denied.' });
    }
    return res.json({ snapshots: listSnapshots(req.params.id) });
  });

  // Create a version history snapshot
  router.post('/:id/snapshots', (req, res) => {
    const role = getUserRoleForDocument(req.params.id, req.user.id);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'Edit permission required to create snapshots.' });
    }
    const { label } = req.body || {};
    const snap = wsManager.createRoomSnapshot(req.params.id, {
      label: typeof label === 'string' && label.trim() ? label.trim() : 'Manual Snapshot',
      createdBy: req.user.id,
      createdByName: req.user.name,
    });
    if (!snap) {
      return res.status(404).json({ error: 'Document not found.' });
    }
    return res.status(201).json({ snapshot: snap });
  });

  // Restore a version history snapshot
  router.post('/:id/snapshots/:snapId/restore', (req, res) => {
    const role = getUserRoleForDocument(req.params.id, req.user.id);
    if (!role || role === 'viewer') {
      return res.status(403).json({ error: 'Edit permission required to restore snapshots.' });
    }
    const snap = getSnapshotById(req.params.id, req.params.snapId);
    if (!snap) {
      return res.status(404).json({ error: 'Snapshot not found.' });
    }
    const ok = wsManager.restoreRoomSnapshot(req.params.id, snap, req.user);
    if (!ok) {
      return res.status(500).json({ error: 'Failed to restore snapshot.' });
    }
    return res.json({ ok: true, restoredSnapshotId: snap.id });
  });

  return router;
}

module.exports = createDocsRouter;
