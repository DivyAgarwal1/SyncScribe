import React, { useEffect, useState } from 'react';
import TurndownService from 'turndown';
import toast from 'react-hot-toast';
import 'highlight.js/styles/monokai-sublime.css';
import 'quill/dist/quill.snow.css';

import { api } from './api';
import { useYjsDocument } from './hooks/useYjsDocument';
import EditorNavbar from './components/EditorNavbar';
import ChatSidebar from './components/ChatSidebar';
import ShareModal from './components/ShareModal';
import VersionHistoryModal from './components/VersionHistoryModal';

function triggerDownload(content, mimeType, filename) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function CollaborativeEditor({ roomId, user, onUserUpdate }) {
  const [docMeta, setDocMeta] = useState(null);
  const [collaborators, setCollaborators] = useState([]);
  const [accessError, setAccessError] = useState('');
  const [loadingMeta, setLoadingMeta] = useState(true);

  const [activeMenu, setActiveMenu] = useState(null);
  const [showChat, setShowChat] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [darkMode, setDarkMode] = useState(() => localStorage.getItem('theme') === 'dark');

  useEffect(() => {
    document.body.classList.toggle('dark-mode', darkMode);
    localStorage.setItem('theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  useEffect(() => {
    const closeMenu = () => setActiveMenu(null);
    document.addEventListener('click', closeMenu);
    return () => document.removeEventListener('click', closeMenu);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .getDoc(roomId)
      .then((res) => {
        if (!active) return;
        setDocMeta(res.document);
        setCollaborators(res.collaborators || []);
      })
      .catch((err) => {
        if (!active) return;
        setAccessError(err.message || 'Unable to open document.');
      })
      .finally(() => {
        if (active) setLoadingMeta(false);
      });
    return () => {
      active = false;
    };
  }, [roomId]);

  const readOnly = docMeta?.role === 'viewer';

  const {
    editorContainerRef,
    status,
    users,
    docTitle,
    stats,
    chatMessages,
    typingUsers,
    updateTitle,
    sendChatMessage,
    notifyTyping,
    clearDocument,
    getPlainText,
    getHtml,
  } = useYjsDocument({
    roomId: docMeta ? roomId : '',
    user,
    initialTitle: docMeta?.title,
    readOnly,
  });

  if (loadingMeta) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <span>Opening document...</span>
      </div>
    );
  }

  if (accessError || !docMeta) {
    return (
      <div className="access-error-screen">
        <div className="access-error-card">
          <h2>Cannot Open Document</h2>
          <p>{accessError || 'This document does not exist or you lack permission.'}</p>
          <button
            type="button"
            className="btn-primary"
            onClick={() => {
              window.location.hash = '';
            }}
          >
            Back to Dashboard
          </button>
        </div>
      </div>
    );
  }

  const handleTitleChange = (newTitle) => {
    if (readOnly) return;
    updateTitle(newTitle);
    setDocMeta((prev) => (prev ? { ...prev, title: newTitle } : prev));
    api.updateDoc(roomId, { title: newTitle }).catch(() => {});
  };

  const handleUpdateName = async () => {
    const newName = window.prompt('Enter your display name:', user.name);
    if (!newName || !newName.trim() || newName.trim() === user.name) return;
    try {
      const res = await api.updateProfile({ name: newName.trim() });
      onUserUpdate(res.user);
      toast.success(`Name updated to ${res.user.name}`);
    } catch (err) {
      toast.error(err.message || 'Failed to update name');
    }
  };

  const handleClearDoc = () => {
    if (readOnly) return;
    if (window.confirm('Clear the entire document? This affects all collaborators.')) {
      clearDocument();
      toast.success('Document cleared');
    }
  };

  const handleDownloadMarkdown = () => {
    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' });
    const md = turndown.turndown(getHtml());
    triggerDownload(md, 'text/markdown', `${docTitle || 'document'}.md`);
    toast.success('Downloaded as Markdown');
  };

  return (
    <div className="editor-page">
      <EditorNavbar
        docTitle={docTitle}
        onTitleChange={handleTitleChange}
        readOnly={readOnly}
        role={docMeta.role}
        status={status}
        roomId={roomId}
        stats={stats}
        users={users}
        darkMode={darkMode}
        activeMenu={activeMenu}
        onToggleMenu={(e, name) => {
          e.stopPropagation();
          setActiveMenu(activeMenu === name ? null : name);
        }}
        onCopyText={() => {
          navigator.clipboard.writeText(getPlainText());
          toast.success('Document text copied to clipboard!');
        }}
        onDownloadText={() => {
          triggerDownload(getPlainText(), 'text/plain', `${docTitle || 'document'}.txt`);
          toast.success('Downloaded as Text');
        }}
        onDownloadHtml={() => {
          triggerDownload(getHtml(), 'text/html', `${docTitle || 'document'}.html`);
          toast.success('Downloaded as HTML');
        }}
        onDownloadMarkdown={handleDownloadMarkdown}
        onPrint={() => window.print()}
        onClearDoc={handleClearDoc}
        onToggleDarkMode={() => setDarkMode((d) => !d)}
        onToggleFullscreen={() => {
          if (!document.fullscreenElement) {
            document.documentElement.requestFullscreen();
          } else {
            document.exitFullscreen();
          }
        }}
        onToggleChat={() => setShowChat((s) => !s)}
        onOpenShare={() => setShowShare(true)}
        onOpenHistory={() => setShowHistory(true)}
        onUpdateName={handleUpdateName}
      />

      <div className="editor-workspace">
        <div className="editor-wrapper">
          <div ref={editorContainerRef} />
        </div>

        {showChat && (
          <ChatSidebar
            messages={chatMessages}
            typingUsers={typingUsers}
            localUserId={user.id}
            onSendMessage={sendChatMessage}
            onTyping={notifyTyping}
            onClose={() => setShowChat(false)}
          />
        )}
      </div>

      {showShare && (
        <ShareModal
          doc={docMeta}
          collaborators={collaborators}
          isOwner={docMeta.role === 'owner'}
          onClose={() => setShowShare(false)}
          onDocUpdated={setDocMeta}
          onCollaboratorsUpdated={setCollaborators}
        />
      )}

      {showHistory && (
        <VersionHistoryModal
          docId={roomId}
          readOnly={readOnly}
          onClose={() => setShowHistory(false)}
        />
      )}
    </div>
  );
}
