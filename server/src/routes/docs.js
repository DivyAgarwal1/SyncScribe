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
  router.get('/', async (req, res) => {
    try {
      const docs = await listDocumentsForUser(req.user.id);
      return res.json({ documents: docs });
    } catch (err) {
      console.error('[docs/list]', err);
      return res.status(500).json({ error: 'Failed to list documents.' });
    }
  });

  // Create a new document
  router.post('/', async (req, res) => {
    try {
      const { title, publicAccess } = req.body || {};
      const validAccess = ['none', 'viewer', 'editor'].includes(publicAccess) ? publicAccess : 'editor';
      const doc = await createDocument({
        title: typeof title === 'string' ? title : 'Untitled Document',
        ownerId: req.user.id,
        publicAccess: validAccess,
      });
      return res.status(201).json({
        document: { ...doc, role: 'owner' },
      });
    } catch (err) {
      console.error('[docs/create]', err);
      return res.status(500).json({ error: 'Failed to create document.' });
    }
  });

  // Get document metadata + effective role + collaborators
  router.get('/:id', async (req, res) => {
    try {
      const doc = await getDocumentById(req.params.id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      const role = await getUserRoleForDocument(doc.id, req.user.id);
      if (!role) {
        return res.status(403).json({ error: 'You do not have permission to access this document.' });
      }
      const collaborators = await listCollaborators(doc.id);
      return res.json({
        document: { ...doc, role },
        collaborators,
      });
    } catch (err) {
      console.error('[docs/get]', err);
      return res.status(500).json({ error: 'Failed to fetch document.' });
    }
  });

  // Update title or publicAccess
  router.patch('/:id', async (req, res) => {
    try {
      const doc = await getDocumentById(req.params.id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      const role = await getUserRoleForDocument(doc.id, req.user.id);
      if (!role || role === 'viewer') {
        return res.status(403).json({ error: 'You do not have permission to edit this document.' });
      }

      const { title, publicAccess } = req.body || {};
      if (publicAccess !== undefined && role !== 'owner') {
        return res.status(403).json({ error: 'Only the document owner can change sharing settings.' });
      }

      const updated = await updateDocument(doc.id, {
        title: typeof title === 'string' ? title : undefined,
        publicAccess: role === 'owner' ? publicAccess : undefined,
      });

      return res.json({ document: { ...updated, role } });
    } catch (err) {
      console.error('[docs/patch]', err);
      return res.status(500).json({ error: 'Failed to update document.' });
    }
  });

  // Delete document (owner only)
  router.delete('/:id', async (req, res) => {
    try {
      const doc = await getDocumentById(req.params.id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      const role = await getUserRoleForDocument(doc.id, req.user.id);
      if (role !== 'owner') {
        return res.status(403).json({ error: 'Only the document owner can delete this document.' });
      }
      if (wsManager) {
        await wsManager.closeRoom(doc.id);
      }
      await deleteDocument(doc.id);
      return res.json({ ok: true });
    } catch (err) {
      console.error('[docs/delete]', err);
      return res.status(500).json({ error: 'Failed to delete document.' });
    }
  });

  // Invite or update collaborator role (owner only)
  router.post('/:id/permissions', async (req, res) => {
    try {
      const doc = await getDocumentById(req.params.id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      if ((await getUserRoleForDocument(doc.id, req.user.id)) !== 'owner') {
        return res.status(403).json({ error: 'Only the owner can manage collaborators.' });
      }

      const { email, role } = req.body || {};
      if (!email || !['editor', 'viewer'].includes(role)) {
        return res.status(400).json({ error: 'Valid email and role (editor or viewer) are required.' });
      }

      const targetUser = await findUserByEmail(email);
      if (!targetUser) {
        return res.status(404).json({ error: 'No SyncScribe user found with that email.' });
      }
      if (targetUser.id === req.user.id) {
        return res.status(400).json({ error: 'You are already the owner of this document.' });
      }

      await setDocumentPermission(doc.id, targetUser.id, role);
      return res.json({ collaborators: await listCollaborators(doc.id) });
    } catch (err) {
      console.error('[docs/permissions/add]', err);
      return res.status(500).json({ error: 'Failed to update collaborators.' });
    }
  });

  // Remove collaborator (owner only)
  router.delete('/:id/permissions/:userId', async (req, res) => {
    try {
      const doc = await getDocumentById(req.params.id);
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      if ((await getUserRoleForDocument(doc.id, req.user.id)) !== 'owner') {
        return res.status(403).json({ error: 'Only the owner can manage collaborators.' });
      }

      await removeDocumentPermission(doc.id, req.params.userId);
      return res.json({ collaborators: await listCollaborators(doc.id) });
    } catch (err) {
      console.error('[docs/permissions/remove]', err);
      return res.status(500).json({ error: 'Failed to remove collaborator.' });
    }
  });

  // List version history snapshots
  router.get('/:id/snapshots', async (req, res) => {
    try {
      const role = await getUserRoleForDocument(req.params.id, req.user.id);
      if (!role) {
        return res.status(403).json({ error: 'Access denied.' });
      }
      return res.json({ snapshots: await listSnapshots(req.params.id) });
    } catch (err) {
      console.error('[docs/snapshots/list]', err);
      return res.status(500).json({ error: 'Failed to load snapshots.' });
    }
  });

  // Create a version history snapshot
  router.post('/:id/snapshots', async (req, res) => {
    try {
      const role = await getUserRoleForDocument(req.params.id, req.user.id);
      if (!role || role === 'viewer') {
        return res.status(403).json({ error: 'Edit permission required to create snapshots.' });
      }
      const { label } = req.body || {};
      const snap = await wsManager.createRoomSnapshot(req.params.id, {
        label: typeof label === 'string' && label.trim() ? label.trim() : 'Manual Snapshot',
        createdBy: req.user.id,
        createdByName: req.user.name,
      });
      if (!snap) {
        return res.status(404).json({ error: 'Document not found.' });
      }
      return res.status(201).json({ snapshot: snap });
    } catch (err) {
      console.error('[docs/snapshots/create]', err);
      return res.status(500).json({ error: 'Failed to create snapshot.' });
    }
  });

  // Restore a version history snapshot
  router.post('/:id/snapshots/:snapId/restore', async (req, res) => {
    try {
      const role = await getUserRoleForDocument(req.params.id, req.user.id);
      if (!role || role === 'viewer') {
        return res.status(403).json({ error: 'Edit permission required to restore snapshots.' });
      }
      const snap = await getSnapshotById(req.params.id, req.params.snapId);
      if (!snap) {
        return res.status(404).json({ error: 'Snapshot not found.' });
      }
      const ok = await wsManager.restoreRoomSnapshot(req.params.id, snap, req.user);
      if (!ok) {
        return res.status(500).json({ error: 'Failed to restore snapshot.' });
      }
      return res.json({ ok: true, restoredSnapshotId: snap.id });
    } catch (err) {
      console.error('[docs/snapshots/restore]', err);
      return res.status(500).json({ error: 'Failed to restore snapshot.' });
    }
  });

  return router;
}

module.exports = createDocsRouter;
