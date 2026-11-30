import React, { useState, useEffect, useCallback } from 'react';
import toast from 'react-hot-toast';
import { api } from '../api';

export default function VersionHistoryModal({ docId, readOnly, onClose }) {
  const [snapshots, setSnapshots] = useState([]);
  const [loading, setLoading] = useState(true);
  const [label, setLabel] = useState('');
  const [saving, setSaving] = useState(false);

  const loadSnapshots = useCallback(async () => {
    try {
      const res = await api.listSnapshots(docId);
      setSnapshots(res.snapshots || []);
    } catch (err) {
      toast.error(err.message || 'Failed to load version history');
    } finally {
      setLoading(false);
    }
  }, [docId]);

  useEffect(() => {
    let active = true;
    api
      .listSnapshots(docId)
      .then((res) => {
        if (active) setSnapshots(res.snapshots || []);
      })
      .catch((err) => {
        if (active) toast.error(err.message || 'Failed to load version history');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [docId]);

  const handleCreateSnapshot = async (e) => {
    e.preventDefault();
    setSaving(true);
    try {
      await api.createSnapshot(docId, label.trim() || 'Manual Snapshot');
      setLabel('');
      toast.success('Snapshot saved');
      await loadSnapshots();
    } catch (err) {
      toast.error(err.message || 'Failed to save snapshot');
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (snap) => {
    if (
      !window.confirm(
        `Restore "${snap.label}"? A safety backup of the current version will be saved automatically.`
      )
    ) {
      return;
    }
    try {
      await api.restoreSnapshot(docId, snap.id);
      toast.success(`Restored "${snap.label}"`);
      await loadSnapshots();
    } catch (err) {
      toast.error(err.message || 'Failed to restore snapshot');
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-card modal-wide" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <h3>Version History</h3>
          <button type="button" className="icon-close-btn" onClick={onClose}>
            ✕
          </button>
        </div>

        <div className="modal-body">
          {!readOnly && (
            <form onSubmit={handleCreateSnapshot} className="modal-section">
              <label className="modal-label">Save Current State as Snapshot</label>
              <div className="modal-row">
                <input
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="e.g., First draft, Before review..."
                  className="modal-input"
                  maxLength={80}
                />
                <button type="submit" className="btn-primary-sm" disabled={saving}>
                  {saving ? 'Saving...' : 'Save Snapshot'}
                </button>
              </div>
            </form>
          )}

          <div className="modal-section">
            <label className="modal-label">Saved Snapshots</label>
            {loading ? (
              <p className="muted-text">Loading snapshots...</p>
            ) : snapshots.length === 0 ? (
              <p className="muted-text">
                No snapshots yet. Save a snapshot above to bookmark a version of this document.
              </p>
            ) : (
              <div className="snapshot-list">
                {snapshots.map((snap) => (
                  <div key={snap.id} className="snapshot-item">
                    <div className="snapshot-info">
                      <div className="snapshot-title">{snap.label}</div>
                      <div className="snapshot-meta">
                        Saved by {snap.createdByName} ·{' '}
                        {new Date(snap.createdAt).toLocaleString()}
                      </div>
                      {snap.preview && (
                        <div className="snapshot-preview">"{snap.preview}"</div>
                      )}
                    </div>
                    {!readOnly && (
                      <button
                        type="button"
                        className="btn-secondary-sm"
                        onClick={() => handleRestore(snap)}
                      >
                        Restore
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
