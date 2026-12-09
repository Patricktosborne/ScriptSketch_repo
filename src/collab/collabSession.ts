import * as Y from 'yjs';
import { IndexeddbPersistence } from 'y-indexeddb';
import {
  DEFAULT_PALETTE,
  ScriptSketchProject,
  StoryboardPanel,
  VectorElement,
} from '../types';

export interface CollabPeerPresence {
  clientId: string;
  name: string;
  color: string;
  panelIndex: number;
  lastSeen: number;
}

export interface CollabSessionCallbacks {
  onRemoteProjectUpdate: (mergedProject: ScriptSketchProject) => void;
  onPeersChange: (peers: CollabPeerPresence[]) => void;
  onStatusChange: (status: 'connecting' | 'connected' | 'offline' | 'auth-error', detail?: string) => void;
}

interface StoredElementEntry {
  order: number;
  el: VectorElement;
}

const LOCAL_ORIGIN = 'local-app';
const REMOTE_ORIGIN = 'remote-sync';

function syncElementMap(
  yElemMap: Y.Map<string>,
  nextElements: VectorElement[]
) {
  const nextById = new Map<string, { idx: number; el: VectorElement }>();
  for (let i = 0; i < nextElements.length; i++) {
    nextById.set(nextElements[i].id, { idx: i, el: nextElements[i] });
  }

  // Delete elements removed locally
  for (const existingId of Array.from(yElemMap.keys())) {
    if (!nextById.has(existingId)) {
      yElemMap.delete(existingId);
    }
  }

  // Add or update elements
  for (const [id, { idx, el }] of nextById.entries()) {
    const serialized = JSON.stringify({ order: idx, el } as StoredElementEntry);
    if (yElemMap.get(id) !== serialized) {
      yElemMap.set(id, serialized);
    }
  }
}

function readElementMap(yElemMap: Y.Map<string> | undefined): VectorElement[] {
  if (!yElemMap) return [];
  const entries: StoredElementEntry[] = [];
  yElemMap.forEach((raw) => {
    try {
      const parsed = JSON.parse(raw) as StoredElementEntry;
      if (parsed && parsed.el && parsed.el.id) {
        entries.push(parsed);
      }
    } catch {
      // ignore malformed entry
    }
  });
  entries.sort((a, b) => a.order - b.order);
  return entries.map((e) => e.el);
}

const PANEL_SCALAR_KEYS: (keyof StoryboardPanel)[] = [
  'scriptType',
  'character',
  'isFirstDialogueLine',
  'text',
  'normalizedKey',
  'paragraphId',
  'sequenceCode',
  'shotId',
  'durationSeconds',
  'lineGroupId',
  'highlightRange',
  'perspectiveGuide',
];

/**
 * Push local ScriptSketchProject state into a Y.Doc inside a single atomic CRDT transaction.
 * Because each panel and each vector element (Character, Background, Sketch) is keyed by its
 * unique ID in a Y.Map, two artists editing offline merge cleanly without overwriting each other!
 */
export function syncProjectIntoYDoc(doc: Y.Doc, project: ScriptSketchProject) {
  doc.transact(() => {
    const yMeta = doc.getMap<any>('meta');
    const setMeta = (key: string, val: any) => {
      const nextJson = JSON.stringify(val ?? null);
      if (yMeta.get(key) !== nextJson) {
        yMeta.set(key, nextJson);
      }
    };
    setMeta('name', project.name);
    setMeta('fps', project.fps);
    setMeta('aspectRatioId', project.aspectRatioId);
    setMeta('palette', project.palette);
    setMeta('characterColors', project.characterColors);
    setMeta('sketchModeEnabled', Boolean(project.sketchModeEnabled));
    setMeta('sketchLayerOpacity', project.sketchLayerOpacity ?? 0.35);
    setMeta('sequences', project.sequences || []);
    setMeta('notes', project.notes || []);

    const yPanels = doc.getMap<Y.Map<any>>('panels');
    const yOrder = doc.getArray<string>('panelOrder');

    const nextIds = project.panels.map((p) => p.id);
    const currIds = yOrder.toArray();
    const orderChanged =
      currIds.length !== nextIds.length ||
      currIds.some((id, idx) => id !== nextIds[idx]);

    if (orderChanged) {
      if (yOrder.length > 0) yOrder.delete(0, yOrder.length);
      if (nextIds.length > 0) yOrder.insert(0, nextIds);
    }

    const nextIdSet = new Set(nextIds);
    for (const existingId of Array.from(yPanels.keys())) {
      if (!nextIdSet.has(existingId)) {
        yPanels.delete(existingId);
      }
    }

    for (const panel of project.panels) {
      let yPanel = yPanels.get(panel.id);
      if (!yPanel) {
        yPanel = new Y.Map<any>();
        yPanel.set('id', panel.id);
        yPanel.set('elements', new Y.Map<string>());
        yPanel.set('backgroundElements', new Y.Map<string>());
        yPanel.set('sketchElements', new Y.Map<string>());
        yPanels.set(panel.id, yPanel);
      }

      for (const k of PANEL_SCALAR_KEYS) {
        const nextJson = JSON.stringify(panel[k] ?? null);
        if (yPanel.get(k) !== nextJson) {
          yPanel.set(k, nextJson);
        }
      }

      let yEls = yPanel.get('elements') as Y.Map<string> | undefined;
      if (!(yEls instanceof Y.Map)) {
        yEls = new Y.Map<string>();
        yPanel.set('elements', yEls);
      }
      syncElementMap(yEls, panel.elements || []);

      let yBg = yPanel.get('backgroundElements') as Y.Map<string> | undefined;
      if (!(yBg instanceof Y.Map)) {
        yBg = new Y.Map<string>();
        yPanel.set('backgroundElements', yBg);
      }
      syncElementMap(yBg, panel.backgroundElements || []);

      let ySk = yPanel.get('sketchElements') as Y.Map<string> | undefined;
      if (!(ySk instanceof Y.Map)) {
        ySk = new Y.Map<string>();
        yPanel.set('sketchElements', ySk);
      }
      syncElementMap(ySk, panel.sketchElements || []);
    }
  }, LOCAL_ORIGIN);
}

/**
 * Reconstruct a ScriptSketchProject from a Y.Doc, preserving local-only state
 * (like toolSettings, scrapBin, scratchPadElements, drawingTimeSeconds).
 */
export function yDocToProject(
  doc: Y.Doc,
  fallbackBase: ScriptSketchProject
): ScriptSketchProject | null {
  const yPanels = doc.getMap<Y.Map<any>>('panels');
  if (yPanels.size === 0) return null;

  const yMeta = doc.getMap<any>('meta');
  const getMeta = <T,>(key: string, fallback: T): T => {
    const raw = yMeta.get(key);
    if (typeof raw !== 'string') return fallback;
    try {
      const parsed = JSON.parse(raw);
      return parsed === null ? fallback : (parsed as T);
    } catch {
      return fallback;
    }
  };

  const yOrder = doc.getArray<string>('panelOrder');
  const orderedIds: string[] = [];
  const seen = new Set<string>();
  for (const id of yOrder.toArray()) {
    if (!seen.has(id) && yPanels.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }
  // Include any panels added concurrently by a peer that weren't in the order array yet
  for (const id of yPanels.keys()) {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  }

  const panels: StoryboardPanel[] = orderedIds.map((id) => {
    const yPanel = yPanels.get(id)!;
    const readScalar = <T,>(k: string, def: T): T => {
      const raw = yPanel.get(k);
      if (typeof raw !== 'string') return def;
      try {
        const parsed = JSON.parse(raw);
        return parsed === null ? def : (parsed as T);
      } catch {
        return def;
      }
    };

    return {
      id,
      scriptType: readScalar('scriptType', 'action'),
      character: readScalar('character', undefined),
      isFirstDialogueLine: readScalar('isFirstDialogueLine', undefined),
      text: readScalar('text', ''),
      normalizedKey: readScalar('normalizedKey', ''),
      paragraphId: readScalar('paragraphId', undefined),
      sequenceCode: readScalar('sequenceCode', undefined),
      shotId: readScalar('shotId', undefined),
      durationSeconds: readScalar('durationSeconds', 2.0),
      lineGroupId: readScalar('lineGroupId', undefined),
      highlightRange: readScalar('highlightRange', undefined),
      perspectiveGuide: readScalar('perspectiveGuide', undefined),
      elements: readElementMap(yPanel.get('elements') as Y.Map<string> | undefined),
      backgroundElements: readElementMap(
        yPanel.get('backgroundElements') as Y.Map<string> | undefined
      ),
      sketchElements: readElementMap(
        yPanel.get('sketchElements') as Y.Map<string> | undefined
      ),
    };
  });

  return {
    ...fallbackBase,
    name: getMeta('name', fallbackBase.name),
    fps: getMeta('fps', fallbackBase.fps),
    aspectRatioId: getMeta('aspectRatioId', fallbackBase.aspectRatioId),
    palette: getMeta('palette', fallbackBase.palette || DEFAULT_PALETTE),
    characterColors: getMeta('characterColors', fallbackBase.characterColors),
    sketchModeEnabled: getMeta('sketchModeEnabled', Boolean(fallbackBase.sketchModeEnabled)),
    sketchLayerOpacity: getMeta('sketchLayerOpacity', fallbackBase.sketchLayerOpacity ?? 0.35),
    sequences: getMeta('sequences', fallbackBase.sequences || []),
    notes: getMeta('notes', fallbackBase.notes || []),
    panels,
  };
}

// --- End-to-End AES-GCM Encryption (Password-Derived via PBKDF2) ---

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin);
}

function base64ToUint8(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function deriveAesKey(roomId: string, password: string): Promise<CryptoKey | null> {
  if (typeof crypto === 'undefined' || !crypto.subtle) return null;
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey(
    'raw',
    enc.encode(password || 'scriptsketch-default'),
    { name: 'PBKDF2' },
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    {
      name: 'PBKDF2',
      salt: enc.encode(`scriptsketch-e2e-v1:${roomId.toUpperCase()}`),
      iterations: 60000,
      hash: 'SHA-256',
    },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

async function encryptPacket(key: CryptoKey | null, obj: Record<string, any>): Promise<string> {
  const plain = new TextEncoder().encode(JSON.stringify(obj));
  if (!key) {
    return JSON.stringify({ e2e: false, data: uint8ToBase64(plain) });
  }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain)
  );
  return JSON.stringify({
    e2e: true,
    iv: uint8ToBase64(iv),
    ct: uint8ToBase64(cipher),
  });
}

async function decryptPacket(
  key: CryptoKey | null,
  rawEnvelope: string
): Promise<{ ok: true; payload: any } | { ok: false; authError: boolean }> {
  try {
    const env = JSON.parse(rawEnvelope);
    if (!env.e2e) {
      if (key) return { ok: false, authError: true };
      const bytes = base64ToUint8(env.data);
      return { ok: true, payload: JSON.parse(new TextDecoder().decode(bytes)) };
    }
    if (!key) return { ok: false, authError: true };
    const iv = base64ToUint8(env.iv);
    const ct = base64ToUint8(env.ct);
    const plainBuf = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: iv as BufferSource },
      key,
      ct as BufferSource
    );
    return { ok: true, payload: JSON.parse(new TextDecoder().decode(plainBuf)) };
  } catch {
    return { ok: false, authError: true };
  }
}

const PEER_COLORS = ['#38bdf8', '#4ade80', '#f472b6', '#fbbf24', '#c084fc', '#fb923c'];

/**
 * Manages a live, end-to-end encrypted, offline-capable Yjs CRDT collaboration session.
 * - Both parties automatically persist the full CRDT document locally in IndexedDB.
 * - Working offline and rejoining automatically merges panel, layer, and stroke differences.
 * - Works locally across tabs via BroadcastChannel AND remotely via any WebSocket relay URL.
 */
export class ScriptSketchCollabSession {
  readonly roomId: string;
  readonly clientId: string;
  readonly displayName: string;
  readonly peerColor: string;
  private password: string;
  private relayUrl?: string;
  private doc: Y.Doc;
  private idb: IndexeddbPersistence | null = null;
  private bc: BroadcastChannel | null = null;
  private ws: WebSocket | null = null;
  private aesKey: CryptoKey | null = null;
  private callbacks: CollabSessionCallbacks;
  private latestLocalProject: ScriptSketchProject;
  private peers = new Map<string, CollabPeerPresence>();
  private currentPanelIndex = 0;
  private destroyed = false;
  private reconnectTimer: number | null = null;
  private presenceTimer: number | null = null;
  private isHostInitializer: boolean;

  constructor(opts: {
    roomId: string;
    password: string;
    displayName: string;
    relayUrl?: string;
    initialProject: ScriptSketchProject;
    isHostInitializer: boolean;
    callbacks: CollabSessionCallbacks;
  }) {
    this.roomId = opts.roomId.toUpperCase();
    this.password = opts.password;
    this.displayName = opts.displayName || 'Artist';
    this.relayUrl = opts.relayUrl?.trim() || undefined;
    this.latestLocalProject = opts.initialProject;
    this.isHostInitializer = opts.isHostInitializer;
    this.callbacks = opts.callbacks;
    this.clientId = `c-${Math.random().toString(36).slice(2, 10)}`;
    this.peerColor = PEER_COLORS[Math.floor(Math.random() * PEER_COLORS.length)];
    this.doc = new Y.Doc();
  }

  async start() {
    this.callbacks.onStatusChange('connecting');
    this.aesKey = await deriveAesKey(this.roomId, this.password);
    if (this.destroyed) return;

    // 1. Local IndexedDB persistence so both parties always leave with a full local copy!
    if (typeof indexedDB !== 'undefined') {
      this.idb = new IndexeddbPersistence(`scriptsketch-yjs-${this.roomId}`, this.doc);
      await new Promise<void>((resolve) => {
        if (!this.idb) return resolve();
        this.idb.once('synced', () => resolve());
        setTimeout(resolve, 600);
      });
    }
    if (this.destroyed) return;

    // If this device already has a local CRDT copy for this room, load it!
    // Otherwise if we are starting a brand-new room, seed the Y.Doc from our current project.
    const existingFromIdb = yDocToProject(this.doc, this.latestLocalProject);
    if (existingFromIdb && existingFromIdb.panels.length > 0) {
      this.latestLocalProject = existingFromIdb;
      this.callbacks.onRemoteProjectUpdate(existingFromIdb);
    } else if (this.isHostInitializer) {
      syncProjectIntoYDoc(this.doc, this.latestLocalProject);
    }

    // 2. Listen for Y.Doc updates: broadcast local updates, emit remote merged state to React
    this.doc.on('update', (update: Uint8Array, origin: any) => {
      if (this.destroyed) return;
      if (origin === LOCAL_ORIGIN) {
        this.broadcastEncrypted({
          type: 'y-update',
          senderId: this.clientId,
          update: uint8ToBase64(update),
        });
      } else if (origin === REMOTE_ORIGIN) {
        const merged = yDocToProject(this.doc, this.latestLocalProject);
        if (merged) {
          this.latestLocalProject = merged;
          this.callbacks.onRemoteProjectUpdate(merged);
        }
      }
    });

    // 3. Local multi-tab BroadcastChannel transport
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`scriptsketch-e2e-${this.roomId}`);
      this.bc.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          this.handleIncomingEnvelope(ev.data);
        }
      };
    }

    // 4. Optional Remote WebSocket Relay transport
    if (this.relayUrl) {
      this.connectWebSocket();
    } else {
      this.callbacks.onStatusChange('connected', 'Local / Offline Merge Ready');
    }

    // Announce presence & initiate CRDT state-vector sync handshake
    this.sendSyncHandshake();

    // Periodic presence heartbeat & stale-peer cleanup
    this.presenceTimer = window.setInterval(() => {
      this.broadcastPresence();
      const now = Date.now();
      let changed = false;
      for (const [id, peer] of this.peers.entries()) {
        if (now - peer.lastSeen > 15000) {
          this.peers.delete(id);
          changed = true;
        }
      }
      if (changed) this.callbacks.onPeersChange(Array.from(this.peers.values()));
    }, 4500);
  }

  private connectWebSocket() {
    if (this.destroyed || !this.relayUrl) return;
    try {
      const sep = this.relayUrl.includes('?') ? '&' : '?';
      const url = `${this.relayUrl}${sep}room=${encodeURIComponent(this.roomId)}`;
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.destroyed) return;
        this.callbacks.onStatusChange('connected', 'Live Relay Connected');
        this.sendSyncHandshake();
      };

      ws.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          this.handleIncomingEnvelope(ev.data);
        }
      };

      ws.onclose = () => {
        if (this.destroyed) return;
        this.callbacks.onStatusChange('offline', 'Offline (edits saved locally, will merge on reconnect)');
        this.reconnectTimer = window.setTimeout(() => this.connectWebSocket(), 3000);
      };

      ws.onerror = () => {
        // onclose will handle reconnect
      };
    } catch {
      this.callbacks.onStatusChange('offline', 'Relay unreachable (working offline)');
    }
  }

  private async broadcastEncrypted(payload: Record<string, any>) {
    if (this.destroyed) return;
    const envelope = await encryptPacket(this.aesKey, payload);
    if (this.destroyed) return;
    try {
      this.bc?.postMessage(envelope);
    } catch {
      // ignore
    }
    try {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(envelope);
      }
    } catch {
      // ignore
    }
  }

  private sendSyncHandshake() {
    const sv = Y.encodeStateVector(this.doc);
    this.broadcastEncrypted({
      type: 'y-sv',
      senderId: this.clientId,
      sv: uint8ToBase64(sv),
      name: this.displayName,
      color: this.peerColor,
      panelIndex: this.currentPanelIndex,
    });
  }

  private broadcastPresence() {
    this.broadcastEncrypted({
      type: 'presence',
      senderId: this.clientId,
      name: this.displayName,
      color: this.peerColor,
      panelIndex: this.currentPanelIndex,
    });
  }

  private async handleIncomingEnvelope(envelope: string) {
    if (this.destroyed) return;
    const res = await decryptPacket(this.aesKey, envelope);
    if (!res.ok) {
      if (res.authError) {
        this.callbacks.onStatusChange('auth-error', 'Wrong password for this room');
      }
      return;
    }

    const msg = res.payload;
    if (!msg || msg.senderId === this.clientId) return;

    if (msg.name) {
      this.peers.set(msg.senderId, {
        clientId: msg.senderId,
        name: msg.name,
        color: msg.color || '#38bdf8',
        panelIndex: typeof msg.panelIndex === 'number' ? msg.panelIndex : 0,
        lastSeen: Date.now(),
      });
      this.callbacks.onPeersChange(Array.from(this.peers.values()));
    }

    if (msg.type === 'y-sv' && typeof msg.sv === 'string') {
      // Peer sent their state vector -> send back ONLY the diff they are missing!
      const remoteSv = base64ToUint8(msg.sv);
      const diff = Y.encodeStateAsUpdate(this.doc, remoteSv);
      if (diff.length > 0) {
        this.broadcastEncrypted({
          type: 'y-update',
          senderId: this.clientId,
          update: uint8ToBase64(diff),
          name: this.displayName,
          color: this.peerColor,
          panelIndex: this.currentPanelIndex,
        });
      }
      // Also send our own state vector if we haven't received their updates yet
      if (!msg.isReply) {
        this.broadcastEncrypted({
          type: 'y-sv',
          isReply: true,
          senderId: this.clientId,
          sv: uint8ToBase64(Y.encodeStateVector(this.doc)),
          name: this.displayName,
          color: this.peerColor,
          panelIndex: this.currentPanelIndex,
        });
      }
    } else if (msg.type === 'y-update' && typeof msg.update === 'string') {
      const updateBytes = base64ToUint8(msg.update);
      Y.applyUpdate(this.doc, updateBytes, REMOTE_ORIGIN);
    } else if (msg.type === 'bye') {
      this.peers.delete(msg.senderId);
      this.callbacks.onPeersChange(Array.from(this.peers.values()));
    }
  }

  /** Call whenever the local user edits panels, drawings, script text, or notes */
  pushLocalProject(project: ScriptSketchProject) {
    if (this.destroyed) return;
    this.latestLocalProject = project;
    syncProjectIntoYDoc(this.doc, project);
  }

  /** Call when the local user navigates to a different panel */
  updateLocalPanelIndex(panelIndex: number) {
    if (this.currentPanelIndex === panelIndex) return;
    this.currentPanelIndex = panelIndex;
    this.broadcastPresence();
  }

  destroy() {
    this.destroyed = true;
    this.broadcastEncrypted({ type: 'bye', senderId: this.clientId }).catch(() => {});
    if (this.reconnectTimer !== null) clearTimeout(this.reconnectTimer);
    if (this.presenceTimer !== null) clearInterval(this.presenceTimer);
    this.bc?.close();
    this.ws?.close();
    this.idb?.destroy();
    this.doc.destroy();
  }
}
