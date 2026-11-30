const crypto = require('crypto');

/**
 * Optional Redis Pub/Sub bridge for horizontally scaling Yjs WebSocket servers.
 * Activated automatically when REDIS_URL is configured in the environment.
 */
class RedisSyncBridge {
  constructor() {
    this.instanceId = crypto.randomUUID();
    this.enabled = false;
    this.pub = null;
    this.sub = null;
    this.handlers = new Map(); // roomId -> callback(updateUint8Array)
  }

  init() {
    const redisUrl = process.env.REDIS_URL;
    if (!redisUrl) return false;

    try {
      const Redis = require('ioredis');
      this.pub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });
      this.sub = new Redis(redisUrl, { maxRetriesPerRequest: 3 });

      this.sub.on('messageBuffer', (channelBuf, messageBuf) => {
        const channel = channelBuf.toString('utf8');
        if (!channel.startsWith('syncscribe:room:')) return;
        const roomId = channel.slice('syncscribe:room:'.length);

        // Wire format: 36-byte ASCII instanceId + raw Yjs update bytes
        if (messageBuf.length <= 36) return;
        const senderId = messageBuf.subarray(0, 36).toString('utf8');
        if (senderId === this.instanceId) return;

        const update = new Uint8Array(messageBuf.subarray(36));
        const handler = this.handlers.get(roomId);
        if (handler) handler(update);
      });

      this.pub.on('error', (err) => console.error('[redis-pub]', err.message));
      this.sub.on('error', (err) => console.error('[redis-sub]', err.message));

      this.enabled = true;
      console.log(`[redis] Horizontal Pub/Sub sync enabled (instance ${this.instanceId.slice(0, 8)})`);
      return true;
    } catch (err) {
      console.error('[redis] Failed to initialize Redis Pub/Sub:', err.message);
      return false;
    }
  }

  subscribeRoom(roomId, onRemoteUpdate) {
    if (!this.enabled) return;
    this.handlers.set(roomId, onRemoteUpdate);
    this.sub.subscribe(`syncscribe:room:${roomId}`).catch(() => {});
  }

  unsubscribeRoom(roomId) {
    if (!this.enabled) return;
    this.handlers.delete(roomId);
    this.sub.unsubscribe(`syncscribe:room:${roomId}`).catch(() => {});
  }

  publishUpdate(roomId, updateUint8Array) {
    if (!this.enabled || !this.pub) return;
    const prefix = Buffer.from(this.instanceId, 'utf8');
    const payload = Buffer.concat([prefix, Buffer.from(updateUint8Array)]);
    this.pub.publish(`syncscribe:room:${roomId}`, payload).catch(() => {});
  }

  async close() {
    if (this.pub) await this.pub.quit().catch(() => {});
    if (this.sub) await this.sub.quit().catch(() => {});
    this.enabled = false;
  }
}

module.exports = { RedisSyncBridge };
