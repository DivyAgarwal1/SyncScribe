import React from 'react';

export default function EditorNavbar({
  docTitle,
  onTitleChange,
  readOnly,
  role,
  status,
  roomId,
  stats,
  users,
  darkMode,
  activeMenu,
  onToggleMenu,
  onCopyText,
  onDownloadText,
  onDownloadHtml,
  onDownloadMarkdown,
  onPrint,
  onClearDoc,
  onToggleDarkMode,
  onToggleFullscreen,
  onToggleChat,
  onOpenShare,
  onOpenHistory,
  onUpdateName,
}) {
  return (
    <nav className="navbar">
      <div className="nav-left">
        <button
          type="button"
          className="doc-icon"
          title="Go to Dashboard"
          onClick={() => {
            window.location.hash = '';
          }}
        >
          📝
        </button>

        <div className="nav-title-block">
          <div className="title-row">
            <input
              className="doc-title-input"
              value={docTitle}
              onChange={(e) => onTitleChange(e.target.value)}
              placeholder="Untitled Document"
              title={readOnly ? 'View-only document' : 'Rename Document'}
              disabled={readOnly}
            />
            {readOnly && <span className="readonly-pill">View Only</span>}
          </div>

          <div className="menu-bar">
            <div className="menu-anchor">
              <span className="menu-btn" onClick={(e) => onToggleMenu(e, 'file')}>
                File
              </span>
              {activeMenu === 'file' && (
                <div className="dropdown-menu">
                  <div className="dropdown-item" onClick={onCopyText}>
                    Copy Document Text
                  </div>
                  <div className="dropdown-divider" />
                  <div className="dropdown-item" onClick={onDownloadText}>
                    Download as .txt
                  </div>
                  <div className="dropdown-item" onClick={onDownloadHtml}>
                    Download as .html
                  </div>
                  <div className="dropdown-item" onClick={onDownloadMarkdown}>
                    Download as .md (Markdown)
                  </div>
                  <div className="dropdown-divider" />
                  <div className="dropdown-item" onClick={onPrint}>
                    Print / Save PDF
                  </div>
                </div>
              )}
            </div>

            {!readOnly && (
              <div className="menu-anchor">
                <span className="menu-btn" onClick={(e) => onToggleMenu(e, 'edit')}>
                  Edit
                </span>
                {activeMenu === 'edit' && (
                  <div className="dropdown-menu">
                    <div className="dropdown-item danger" onClick={onClearDoc}>
                      Clear Document
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="menu-anchor">
              <span className="menu-btn" onClick={(e) => onToggleMenu(e, 'view')}>
                View
              </span>
              {activeMenu === 'view' && (
                <div className="dropdown-menu">
                  <div className="dropdown-item" onClick={onToggleDarkMode}>
                    {darkMode ? '☀️ Light Mode' : '🌙 Dark Mode'}
                  </div>
                  <div className="dropdown-item" onClick={onToggleFullscreen}>
                    Toggle Fullscreen
                  </div>
                </div>
              )}
            </div>

            <span className={`status-pill ${status === 'connected' ? 'online' : 'offline'}`}>
              {status === 'connected' ? '🟢 Connected' : '🔴 Offline'}
            </span>

            <span className="room-label" title={`Role: ${role}`}>
              Room: #{roomId}
            </span>
          </div>
        </div>
      </div>

      <div className="nav-right">
        <div className="word-count">
          <span>{stats.words} words</span>
          <span>{stats.chars} chars</span>
        </div>

        <button type="button" className="btn-toolbar" onClick={onOpenHistory}>
          🕒 History
        </button>

        <button type="button" className="btn-toolbar" onClick={onToggleChat}>
          💬 Chat
        </button>

        <button type="button" className="share-btn" onClick={onOpenShare}>
          🔗 Share
        </button>

        <div className="avatar-stack">
          {users.map((u, i) => (
            <div
              key={u.clientId}
              title={u.name + (u.isLocal ? ' (You — click to rename)' : '')}
              onClick={u.isLocal ? onUpdateName : undefined}
              className={`avatar-circle ${u.isLocal ? 'clickable' : ''}`}
              style={{
                backgroundColor: u.color,
                marginLeft: i > 0 ? '-10px' : '0',
                zIndex: 10 - i,
              }}
            >
              {u.name.charAt(0).toUpperCase()}
            </div>
          ))}
        </div>
      </div>
    </nav>
  );
}
