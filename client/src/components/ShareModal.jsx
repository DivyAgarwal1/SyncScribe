import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { api } from '../api';

export default function ShareModal({
  doc,
  collaborators,
  isOwner,
  onClose,
  onDocUpdated,
  onCollaboratorsUpdated,
}) {
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState('editor');
  const [saving, setSaving] = useState(false);

  const copyLink = () => {
    navigator.clipboard.writeText(window.location.href);
    toast.success('Shareable link copied to clipboard!');
  };

  const handlePublicAccessChange = async (e) => {
    const publicAccess = e.target.value;
    setSaving(true);
    try {
      const res = await api.updateDoc(doc.id, { publicAccess });
      onDocUpdated(res.document);
      toast.success('Link access updated');
    } catch (err) {
      toast.error(err.message || 'Failed to update access');
    } finally {
      setSaving(false);
    }
  };

  const handleInvite = async (e) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setSaving(true);
    try {
      const res = await api.addCollaborator(doc.id, {
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      onCollaboratorsUpdated(res.collaborators);
      setInviteEmail('');
      toast.success('Collaborator updated');
    } catch (err) {
      toast.error(err.message || 'Failed to invite collaborator');
    } finally {
      setSaving(false);
    }
  };

  const handleRemove = async (userId) => {
    try {
      const res = await api.removeCollaborator(doc.id, userId);
      onCollaboratorsUpdated(res.collaborators);
      toast.success('Collaborator removed');
    } catch (err) {
      toast.error(err.message || 'Failed to remove collaborator');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Share "{doc.title}"</h3>
          <button type="button" className="icon-close-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          <div className="modal-section">
            <label className="modal-label">General Link Access</label>
            <div className="modal-row">
              <select
                value={doc.publicAccess}
                onChange={handlePublicAccessChange}
                disabled={!isOwner || saving}
                className="modal-select"
              >
                <option value="editor">Anyone signed in with link can edit</option>
                <option value="viewer">Anyone signed in with link can view</option>
                <option value="none">Restricted (invited collaborators only)</option>
              </select>
              <button type="button" className="btn-primary-sm" onClick={copyLink}>
                Copy Link
              </button>
            </div>
          </div>

          {isOwner && (
            <form onSubmit={handleInvite} className="modal-section">
              <label className="modal-label">Invite Collaborator by Email</label>
              <div className="modal-row">
                <input
                  type="email"
                  value={inviteEmail}
                  onChange={(e) => setInviteEmail(e.target.value)}
                  placeholder="teammate@company.com"
                  className="modal-input"
                  required
                />
                <select
                  value={inviteRole}
                  onChange={(e) => setInviteRole(e.target.value)}
                  className="modal-select-sm"
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
                <button type="submit" className="btn-primary-sm" disabled={saving}>
                  Invite
                </button>
              </div>
            </form>
          )}

          <div className="modal-section">
            <label className="modal-label">People with access</label>
            <div className="collab-list">
              {collaborators.map((c) => (
                <div key={c.id} className="collab-row">
                  <div className="collab-info">
                    <div className="user-avatar-sm" style={{ backgroundColor: c.color }}>
                      {c.name.charAt(0).toUpperCase()}
                    </div>
                    <div>
                      <div className="collab-name">{c.name}</div>
                      <div className="collab-email">{c.email}</div>
                    </div>
                  </div>
                  <div className="collab-actions">
                    <span className="role-badge">{c.role}</span>
                    {isOwner && c.role !== 'owner' && (
                      <button
                        type="button"
                        className="remove-collab-btn"
                        onClick={() => handleRemove(c.id)}
                      >
                        Remove
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
