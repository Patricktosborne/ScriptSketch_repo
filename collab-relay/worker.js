/**
 * ScriptSketch Encrypted Room Relay (Cloudflare Worker + Durable Object)
 *
 * - Stores ONLY end-to-end AES-GCM encrypted envelopes (never sees plaintext scripts or drawings!)
 * - Relays live updates between connected artists AND replays stored encrypted updates
 *   when an artist joins or reconnects after working offline.
 *
 * Deploy free in 1 command:
 *   cd collab-relay && npx wrangler deploy
 */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const room = (url.searchParams.get('room') || 'DEFAULT').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
    if (request.headers.get('Upgrade') !== 'websocket') {
      return new Response(`ScriptSketch Encrypted Relay OK (room=${room})`, { status: 200 });
    }
    const id = env.SKSK_ROOMS.idFromName(room);
    const stub = env.SKSK_ROOMS.get(id);
    return stub.fetch(request);
  },
};

export class ScriptSketchRoom {
  constructor(state) {
    this.state = state;
    this.sockets = new Set();
  }

  async fetch(request) {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    server.accept();
    this.sockets.add(server);

    // Replay stored encrypted envelopes so an artist joining/reconnecting offline gets all missed deltas
    const history = (await this.state.storage.get('envelopes')) || [];
    for (const envMsg of history) {
      try {
        server.send(envMsg);
      } catch {
        // ignore closed socket
      }
    }

    server.addEventListener('message', async (ev) => {
      if (typeof ev.data !== 'string') return;
      const msg = ev.data;

      // Broadcast live to all other connected peers in this room
      for (const peer of this.sockets) {
        if (peer !== server && peer.readyState === 1) {
          try {
            peer.send(msg);
          } catch {
            // ignore
          }
        }
      }

      // Persist encrypted envelopes (keep last 400 updates per room; Yjs state-vectors compact on reconnect)
      const list = (await this.state.storage.get('envelopes')) || [];
      list.push(msg);
      if (list.length > 400) list.splice(0, list.length - 400);
      await this.state.storage.put('envelopes', list);
    });

    server.addEventListener('close', () => {
      this.sockets.delete(server);
    });

    return new Response(null, { status: 101, webSocket: client });
  }
}
