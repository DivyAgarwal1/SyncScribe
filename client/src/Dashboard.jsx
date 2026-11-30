import React, { useState, useEffect } from 'react';
import toast from 'react-hot-toast';
import logo from './assets/logo.jpg';
import { api } from './api';
import { setPendingImport } from './utils/importBuffer';

export default function Dashboard({ user, onAuthSuccess, onLogout }) {
  const [isLogin, setIsLogin] = useState(true);
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [authError, setAuthError] = useState('');

  const [newDocTitle, setNewDocTitle] = useState('');
  const [roomCode, setRoomCode] = useState('');
  const [docs, setDocs] = useState([]);
  const [loadingDocs, setLoadingDocs] = useState(Boolean(user));

  useEffect(() => {
    document.title = 'SyncScribe — Real-Time Collaborative Workspace';
    const isDark = localStorage.getItem('theme') === 'dark';
    document.body.classList.toggle('dark-mode', isDark);
  }, []);

  useEffect(() => {
    if (!user) return;
    let active = true;
    api
      .listDocs()
      .then((res) => {
        if (active) setDocs(res.documents || []);
      })
      .catch((err) => {
        if (active) toast.error(err.message || 'Failed to load documents');
      })
      .finally(() => {
        if (active) setLoadingDocs(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const handleAuthSubmit = async (e) => {
    e.preventDefault();
    setAuthError('');
    setSubmitting(true);
    try {
      const res = isLogin
        ? await api.login({ email, password })
        : await api.register({ email, password, name });
      setPassword('');
      onAuthSuccess(res.user);
      toast.success(isLogin ? `Welcome back, ${res.user.name}!` : 'Account created!');
    } catch (err) {
      setAuthError(err.message || 'Authentication failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogout = async () => {
    try {
      await api.logout();
    } catch {
      // ignore network error on logout
    }
    onLogout();
  };

  const createRoom = async (e) => {
    e.preventDefault();
    if (!newDocTitle.trim()) return;
    try {
      const res = await api.createDoc({ title: newDocTitle.trim() });
      window.location.hash = res.document.id;
    } catch (err) {
      toast.error(err.message || 'Failed to create document');
    }
  };

  const joinRoom = (e) => {
    e.preventDefault();
    if (!roomCode.trim()) return;
    let code = roomCode.trim();
    if (code.includes('#')) {
      code = code.split('#').pop();
    }
    code = code.split('?')[0].trim();
    if (code) {
      window.location.hash = code;
    }
  };

  const handleDeleteDoc = async (e, id) => {
    e.stopPropagation();
    if (!window.confirm('Delete this document permanently for all collaborators?')) return;
    try {
      await api.deleteDoc(id);
      setDocs((prev) => prev.filter((d) => d.id !== id));
      toast.success('Document deleted');
    } catch (err) {
      toast.error(err.message || 'Failed to delete document');
    }
  };

  const handleFileUpload = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const lower = file.name.toLowerCase();
    if (!lower.endsWith('.txt') && !lower.endsWith('.html')) {
      toast.error('Only .txt and .html files are supported.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      const content = String(event.target?.result || '');
      const fileName = file.name.replace(/\.[^/.]+$/, '');
      try {
        const res = await api.createDoc({ title: fileName || 'Imported Document' });
        setPendingImport({
          content,
          type: lower.endsWith('.html') ? 'html' : 'txt',
        });
        window.location.hash = res.document.id;
      } catch (err) {
        toast.error(err.message || 'Failed to import file');
      }
    };
    reader.readAsText(file);
  };

  if (!user) {
    return (
      <div className="login-page-container">
        <div className="login-hero">
          <div className="login-hero-pattern" />
          <div className="login-hero-content">
            <div className="login-brand-row">
              <div className="login-brand-logo">
                <img src={logo} alt="SyncScribe" />
              </div>
              <h1 className="login-brand-title">SyncScribe</h1>
            </div>
            <h2 className="login-hero-subtitle">
              Write, edit, and create together in real-time.
            </h2>
            <p className="login-hero-desc">
              Conflict-free CRDT syncing, role-based access control, version history snapshots, and live room chat — built for modern teams.
            </p>
          </div>
        </div>

        <div className="login-form-side">
          <div className="login-form-card">
            <h1 className="login-heading">
              {isLogin ? 'Welcome back' : 'Create an account'}
            </h1>
            <p className="login-subheading">
              {isLogin
                ? 'Sign in to access your collaborative workspace.'
                : 'Sign up to start writing with your team.'}
            </p>

            {authError && <div className="auth-error-banner">{authError}</div>}

            <form onSubmit={handleAuthSubmit} className="login-form">
              {!isLogin && (
                <div className="form-group">
                  <label htmlFor="auth-name">Display Name</label>
                  <input
                    id="auth-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Alex Rivera"
                    autoComplete="name"
                    maxLength={40}
                  />
                </div>
              )}

              <div className="form-group">
                <label htmlFor="auth-email">Email</label>
                <input
                  id="auth-email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  autoComplete="email"
                  required
                />
              </div>

              <div className="form-group">
                <label htmlFor="auth-password">Password</label>
                <div className="password-input-wrapper">
                  <input
                    id="auth-password"
                    type={showPassword ? 'text' : 'password'}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    autoComplete={isLogin ? 'current-password' : 'new-password'}
                    minLength={6}
                    required
                  />
                  <button
                    type="button"
                    className="password-toggle-btn"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Hide password' : 'Show password'}
                  >
                    {showPassword ? 'Hide' : 'Show'}
                  </button>
                </div>
              </div>

              <button type="submit" className="auth-submit-btn" disabled={submitting}>
                {submitting ? 'Please wait...' : isLogin ? 'Sign In' : 'Sign Up'}
              </button>
            </form>

            <div className="auth-switch-row">
              {isLogin ? "Don't have an account? " : 'Already have an account? '}
              <button
                type="button"
                className="auth-switch-btn"
                onClick={() => {
                  setIsLogin(!isLogin);
                  setAuthError('');
                }}
              >
                {isLogin ? 'Sign up' : 'Sign in'}
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-container">
      <div className="dashboard-topbar">
        <div className="user-pill">
          <div className="user-avatar-sm" style={{ backgroundColor: user.color }}>
            {user.name.charAt(0).toUpperCase()}
          </div>
          <span className="user-pill-name">{user.name}</span>
          <button type="button" onClick={handleLogout} className="signout-btn">
            Sign out
          </button>
        </div>
      </div>

      <div className="dashboard-header">
        <div className="dashboard-logo">
          <img src={logo} alt="SyncScribe Logo" />
        </div>
        <h1>SyncScribe</h1>
        <p>Create a new document, join a shared room, or import a local file.</p>
      </div>

      <div className="dashboard-actions">
        <form onSubmit={createRoom} className="action-form">
          <input
            type="text"
            placeholder="Enter Document Name..."
            value={newDocTitle}
            onChange={(e) => setNewDocTitle(e.target.value)}
            disabled={roomCode.trim().length > 0}
            className="room-input"
            required
          />
          <button
            type="submit"
            disabled={roomCode.trim().length > 0}
            className="btn-primary"
          >
            + Create
          </button>
        </form>

        <div className="join-divider">or</div>

        <form onSubmit={joinRoom} className="action-form">
          <input
            type="text"
            placeholder="Enter Room Code or Share Link"
            value={roomCode}
            onChange={(e) => setRoomCode(e.target.value)}
            disabled={newDocTitle.trim().length > 0}
            className="room-input"
          />
          <button
            type="submit"
            disabled={newDocTitle.trim().length > 0}
            className="btn-secondary"
          >
            Join
          </button>
        </form>

        <div className="join-divider">or</div>

        <label className="upload-btn">
          📁 Open Local File (.txt / .html)
          <input
            type="file"
            accept=".txt,.html"
            onChange={handleFileUpload}
            style={{ display: 'none' }}
          />
        </label>
      </div>

      <div className="recent-docs-section">
        <h2>Your Documents</h2>
        {loadingDocs ? (
          <p className="muted-text">Loading documents...</p>
        ) : docs.length === 0 ? (
          <p className="muted-text">No documents yet. Create your first one above!</p>
        ) : (
          <div className="recent-docs-list">
            {docs.map((doc) => (
              <div
                key={doc.id}
                className="recent-doc-card"
                onClick={() => {
                  window.location.hash = doc.id;
                }}
              >
                <div className="recent-doc-info">
                  <div className="recent-doc-title">{doc.title || 'Untitled Document'}</div>
                  <div className="recent-doc-meta">
                    <span className="role-badge">{doc.role}</span>
                    <span className="recent-doc-id">#{doc.id}</span>
                  </div>
                </div>
                {doc.role === 'owner' && (
                  <button
                    type="button"
                    className="delete-recent-btn"
                    title="Delete Document"
                    onClick={(e) => handleDeleteDoc(e, doc.id)}
                  >
                    ✕
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
