import React, { useState, useEffect, Suspense, lazy } from 'react';
import { Toaster } from 'react-hot-toast';
import Dashboard from './Dashboard';
import { api } from './api';
import './App.css';

const CollaborativeEditor = lazy(() => import('./CollaborativeEditor'));

function parseRoomId(hash) {
  if (!hash || hash === '#') return '';
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  return raw.split('?')[0].trim();
}

function App() {
  const [currentHash, setCurrentHash] = useState(() => window.location.hash);
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);

  useEffect(() => {
    const onHashChange = () => setCurrentHash(window.location.hash);
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  useEffect(() => {
    let active = true;
    api
      .me()
      .then((res) => {
        if (active) setUser(res.user);
      })
      .catch(() => {
        if (active) setUser(null);
      })
      .finally(() => {
        if (active) setAuthLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const roomId = parseRoomId(currentHash);

  if (authLoading) {
    return (
      <div className="loading-screen">
        <div className="spinner" />
        <span>Loading SyncScribe...</span>
      </div>
    );
  }

  return (
    <div className="App">
      <Toaster position="bottom-right" />
      {roomId && user ? (
        <Suspense
          fallback={
            <div className="loading-screen">
              <div className="spinner" />
              <span>Loading Editor...</span>
            </div>
          }
        >
          <CollaborativeEditor
            key={roomId}
            roomId={roomId}
            user={user}
            onUserUpdate={setUser}
          />
        </Suspense>
      ) : (
        <Dashboard
          user={user}
          onAuthSuccess={setUser}
          onLogout={() => {
            setUser(null);
            window.location.hash = '';
          }}
        />
      )}
    </div>
  );
}

export default App;
