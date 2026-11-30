import { useEffect, useRef, useState, useCallback } from 'react';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { IndexeddbPersistence } from 'y-indexeddb';
import { QuillBinding } from 'y-quill';
import Quill from 'quill';
import QuillCursors from 'quill-cursors';
import hljs from 'highlight.js';
import DOMPurify from 'dompurify';
import toast from 'react-hot-toast';
import { consumePendingImport } from '../utils/importBuffer';
import { computeTextStats } from '../utils/textStats';

Quill.register('modules/cursors', QuillCursors);

export function getWebSocketUrl() {
  const wsProtocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  if (window.location.hostname === 'localhost' && window.location.port === '5173') {
    return 'ws://localhost:1234';
  }
  return `${wsProtocol}//${window.location.host}`;
}

export function useYjsDocument({ roomId, user, initialTitle, readOnly }) {
  const editorContainerRef = useRef(null);
  const quillRef = useRef(null);
  const providerRef = useRef(null);
  const titleMapRef = useRef(null);
  const chatArrayRef = useRef(null);
  const typingTimeoutRef = useRef(null);
  const localClientIdRef = useRef(null);
  const initParamsRef = useRef({ user, initialTitle, readOnly });

  useEffect(() => {
    initParamsRef.current = { user, initialTitle, readOnly };
  }, [user, initialTitle, readOnly]);

  const [status, setStatus] = useState('connecting');
  const [users, setUsers] = useState([]);
  const [docTitle, setDocTitle] = useState(initialTitle || 'Untitled Document');
  const [stats, setStats] = useState({ words: 0, chars: 0 });
  const [chatMessages, setChatMessages] = useState([]);
  const [typingUsers, setTypingUsers] = useState([]);

  // Sync read-only state if role changes
  useEffect(() => {
    if (quillRef.current) {
      quillRef.current.enable(!readOnly);
    }
  }, [readOnly]);

  // Update awareness user when profile name changes
  useEffect(() => {
    if (providerRef.current && user) {
      providerRef.current.awareness.setLocalStateField('user', {
        id: user.id,
        name: user.name,
        color: user.color,
      });
    }
  }, [user]);

  useEffect(() => {
    const container = editorContainerRef.current;
    const { user: currentUser, initialTitle: initTitle, readOnly: initReadOnly } = initParamsRef.current;
    if (!container || !roomId || !currentUser) return;

    // Clean any stale toolbar sibling
    const prevSibling = container.previousSibling;
    if (prevSibling && prevSibling.classList && prevSibling.classList.contains('ql-toolbar')) {
      prevSibling.remove();
    }
    container.innerHTML = '';

    const quill = new Quill(container, {
      modules: {
        cursors: true,
        syntax: { hljs },
        toolbar: [
          [{ header: [1, 2, 3, false] }],
          [{ font: [] }],
          ['bold', 'italic', 'underline', 'strike'],
          [{ color: [] }, { background: [] }],
          [{ script: 'sub' }, { script: 'super' }],
          [{ align: [] }],
          [{ list: 'ordered' }, { list: 'bullet' }, { indent: '-1' }, { indent: '+1' }],
          ['link', 'image', 'video', 'code-block'],
          ['clean'],
        ],
      },
      placeholder: initReadOnly ? 'View-only document' : 'Start typing to collaborate...',
      theme: 'snow',
      readOnly: Boolean(initReadOnly),
    });
    quillRef.current = quill;

    let statsTimeout = null;
    const updateStats = () => {
      if (statsTimeout) clearTimeout(statsTimeout);
      statsTimeout = setTimeout(() => {
        setStats(computeTextStats(quill.getText()));
      }, 250);
    };
    quill.on('text-change', updateStats);

    const ydoc = new Y.Doc();
    const indexeddbProvider = new IndexeddbPersistence(roomId, ydoc);
    const provider = new WebsocketProvider(getWebSocketUrl(), roomId, ydoc);
    providerRef.current = provider;
    localClientIdRef.current = provider.awareness.clientID;

    provider.on('status', (event) => {
      setStatus(event.status);
    });

    const ytext = ydoc.getText('quill');
    const binding = new QuillBinding(ytext, quill, provider.awareness);

    // Sync document title
    const ymap = ydoc.getMap('metadata');
    titleMapRef.current = ymap;
    const syncTitleFromMap = () => {
      const t = ymap.get('title');
      if (typeof t === 'string' && t.trim()) {
        setDocTitle(t);
        document.title = `${t} - SyncScribe`;
      }
    };
    ymap.observe(syncTitleFromMap);

    // Sync live chat
    const ychat = ydoc.getArray('chat');
    chatArrayRef.current = ychat;
    const syncChat = () => setChatMessages(ychat.toArray());
    ychat.observe(syncChat);

    // Handle initial title & pending local file import once IndexedDB is synced
    const pendingImport = consumePendingImport();
    indexeddbProvider.whenSynced.then(() => {
      syncTitleFromMap();
      syncChat();
      setStats(computeTextStats(quill.getText()));

      if (initTitle && !ymap.has('title') && !initReadOnly) {
        ymap.set('title', initTitle);
      }

      if (pendingImport && !initReadOnly && quill.getText().trim().length === 0) {
        if (pendingImport.type === 'html') {
          const cleanHtml = DOMPurify.sanitize(pendingImport.content);
          quill.clipboard.dangerouslyPasteHTML(cleanHtml);
        } else {
          quill.setText(pendingImport.content);
        }
      }
    });

    // Awareness & presence (keyed by awareness clientID to prevent duplicate-name bugs)
    const myClientId = provider.awareness.clientID;
    provider.awareness.setLocalStateField('user', {
      id: currentUser.id,
      name: currentUser.name,
      color: currentUser.color,
    });

    const prevUsersMap = new Map();
    const handleAwarenessChange = () => {
      const states = Array.from(provider.awareness.getStates().entries());
      const activeUsers = [];
      const currentlyTyping = [];

      for (const [clientId, state] of states) {
        if (state.user) {
          activeUsers.push({ ...state.user, clientId, isLocal: clientId === myClientId });
          if (state.isTyping && clientId !== myClientId) {
            currentlyTyping.push(state.user.name);
          }
          if (!prevUsersMap.has(clientId) && clientId !== myClientId) {
            toast(`${state.user.name} joined the room`, { icon: '👋', duration: 2500 });
          }
          prevUsersMap.set(clientId, state.user);
        }
      }

      for (const [clientId, prevUser] of prevUsersMap.entries()) {
        if (!provider.awareness.getStates().has(clientId)) {
          if (clientId !== myClientId) {
            toast(`${prevUser.name} left the room`, { icon: '🚪', duration: 2500 });
          }
          prevUsersMap.delete(clientId);
        }
      }

      setUsers(activeUsers);
      setTypingUsers(currentlyTyping);
    };

    provider.awareness.on('change', handleAwarenessChange);
    handleAwarenessChange();

    return () => {
      if (statsTimeout) clearTimeout(statsTimeout);
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      quill.off('text-change', updateStats);
      ymap.unobserve(syncTitleFromMap);
      ychat.unobserve(syncChat);
      provider.awareness.off('change', handleAwarenessChange);

      binding.destroy();
      provider.destroy();
      indexeddbProvider.destroy();
      ydoc.destroy();

      const toolbar = container.previousSibling;
      if (toolbar && toolbar.classList && toolbar.classList.contains('ql-toolbar')) {
        toolbar.remove();
      }
      container.innerHTML = '';

      quillRef.current = null;
      providerRef.current = null;
      titleMapRef.current = null;
      chatArrayRef.current = null;
    };
  }, [roomId]);

  const updateTitle = useCallback((newTitle) => {
    setDocTitle(newTitle);
    document.title = `${newTitle || 'Untitled Document'} - SyncScribe`;
    if (titleMapRef.current) {
      titleMapRef.current.set('title', newTitle);
    }
  }, []);

  const sendChatMessage = useCallback(
    (text) => {
      const trimmed = text.trim();
      if (!trimmed || !chatArrayRef.current || !user) return;
      chatArrayRef.current.push([
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          userId: user.id,
          user: user.name,
          color: user.color,
          text: trimmed,
          time: new Date().toISOString(),
        },
      ]);
      if (providerRef.current) {
        providerRef.current.awareness.setLocalStateField('isTyping', false);
      }
      if (typingTimeoutRef.current) {
        clearTimeout(typingTimeoutRef.current);
        typingTimeoutRef.current = null;
      }
    },
    [user]
  );

  const notifyTyping = useCallback(() => {
    if (!providerRef.current) return;
    providerRef.current.awareness.setLocalStateField('isTyping', true);
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      if (providerRef.current) {
        providerRef.current.awareness.setLocalStateField('isTyping', false);
      }
    }, 2000);
  }, []);

  const clearDocument = useCallback(() => {
    if (quillRef.current && !readOnly) {
      quillRef.current.setText('');
    }
  }, [readOnly]);

  const getPlainText = useCallback(() => {
    return quillRef.current ? quillRef.current.getText() : '';
  }, []);

  const getHtml = useCallback(() => {
    const el = editorContainerRef.current?.querySelector('.ql-editor');
    return el ? el.innerHTML : '';
  }, []);

  return {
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
  };
}
