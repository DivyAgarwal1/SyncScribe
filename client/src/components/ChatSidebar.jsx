import React, { useState, useRef, useEffect } from 'react';

export default function ChatSidebar({
  messages,
  typingUsers,
  localUserId,
  onSendMessage,
  onTyping,
  onClose,
}) {
  const [input, setInput] = useState('');
  const endRef = useRef(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const handleSubmit = (e) => {
    e.preventDefault();
    if (!input.trim()) return;
    onSendMessage(input);
    setInput('');
  };

  return (
    <aside className="chat-sidebar">
      <div className="chat-header">
        <span>Room Chat</span>
        <button type="button" className="icon-close-btn" onClick={onClose} aria-label="Close chat">
          ✕
        </button>
      </div>

      <div className="chat-messages">
        {messages.length === 0 ? (
          <div className="chat-empty">No messages yet. Say hi!</div>
        ) : (
          messages.map((msg, idx) => {
            const isMine = msg.userId ? msg.userId === localUserId : false;
            return (
              <div key={msg.id || idx} className={`chat-bubble-group ${isMine ? 'mine' : 'theirs'}`}>
                {!isMine && (
                  <div className="chat-sender" style={{ color: msg.color }}>
                    {msg.user}
                  </div>
                )}
                <div className={`chat-bubble ${isMine ? 'mine' : 'theirs'}`}>
                  {msg.text}
                </div>
                <div className={`chat-time ${isMine ? 'mine' : 'theirs'}`}>
                  {msg.time && msg.time.includes('T')
                    ? new Date(msg.time).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })
                    : msg.time}
                </div>
              </div>
            );
          })
        )}

        {typingUsers.length > 0 && (
          <div className="typing-indicator">
            {typingUsers.join(', ')} {typingUsers.length === 1 ? 'is' : 'are'} typing...
          </div>
        )}
        <div ref={endRef} />
      </div>

      <form onSubmit={handleSubmit} className="chat-form">
        <input
          type="text"
          value={input}
          onChange={(e) => {
            setInput(e.target.value);
            onTyping();
          }}
          placeholder="Type a message..."
          className="chat-input"
        />
        <button type="submit" disabled={!input.trim()} className="chat-send-btn">
          ➤
        </button>
      </form>
    </aside>
  );
}
