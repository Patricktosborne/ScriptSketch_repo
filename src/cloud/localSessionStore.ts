import { ScriptSketchProject } from '../types';
import { LinkedDriveFile } from './googleDriveSync';

export interface SavedWorkspaceSession {
  project: ScriptSketchProject;
  currentIndex: number;
  linkedDriveFile: LinkedDriveFile | null;
  savedAt: number;
}

const DB_NAME = 'scriptsketch_local_session_db';
const DB_VERSION = 1;
const STORE_NAME = 'workspace';
const SESSION_KEY = 'last_open_workspace';

function openSessionDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persist the currently open project, panel index, and linked Google Drive metadata
 * in IndexedDB (supports large storyboards on iPad Safari & Desktop without 5 MB localStorage limits).
 */
export async function saveLastWorkspaceSession(session: SavedWorkspaceSession): Promise<void> {
  const db = await openSessionDb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(session, SESSION_KEY);
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => {
        db.close();
        resolve();
      };
    } catch {
      db.close();
      resolve();
    }
  });
}

/**
 * Load the last active workspace snapshot on app startup so ScriptSketch opens straight back
 * into whatever project and panel the user was last working on.
 */
export async function loadLastWorkspaceSession(): Promise<SavedWorkspaceSession | null> {
  const db = await openSessionDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(SESSION_KEY);
      req.onsuccess = () => {
        db.close();
        const val = req.result as SavedWorkspaceSession | undefined;
        if (val && val.project && Array.isArray(val.project.panels) && val.project.panels.length > 0) {
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => {
        db.close();
        resolve(null);
      };
    } catch {
      db.close();
      resolve(null);
    }
  });
}

/**
 * Dynamically load Google Identity Services (GIS) script on demand (zero impact on initial boot speed)
 * and request a fresh Google Drive OAuth access token in-page without leaving the open project.
 */
let gisLoadPromise: Promise<boolean> | null = null;

function loadGoogleIdentityScript(): Promise<boolean> {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if ((window as any).google?.accounts?.oauth2) return Promise.resolve(true);
  if (gisLoadPromise) return gisLoadPromise;

  gisLoadPromise = new Promise((resolve) => {
    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://accounts.google.com/gsi/client"]'
    );
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean((window as any).google?.accounts?.oauth2)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.onload = () => resolve(Boolean((window as any).google?.accounts?.oauth2));
    script.onerror = () => resolve(false);
    document.head.appendChild(script);
  });

  return gisLoadPromise;
}

export async function requestGoogleTokenViaGis(options: {
  clientId: string;
  hintEmail?: string;
  prompt?: '' | 'none' | 'consent' | 'select_account';
  timeoutMs?: number;
}): Promise<{ accessToken: string; expiresIn: number } | null> {
  const loaded = await loadGoogleIdentityScript();
  if (!loaded) return null;

  const oauth2 = (window as any).google?.accounts?.oauth2;
  if (!oauth2?.initTokenClient) return null;

  return new Promise((resolve) => {
    let settled = false;
    const finish = (val: { accessToken: string; expiresIn: number } | null) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      resolve(val);
    };

    const timer = window.setTimeout(() => finish(null), options.timeoutMs ?? 12000);

    try {
      const client = oauth2.initTokenClient({
        client_id: options.clientId,
        scope: 'https://www.googleapis.com/auth/drive email profile',
        hint: options.hintEmail || undefined,
        callback: (resp: any) => {
          if (resp?.access_token) {
            finish({
              accessToken: String(resp.access_token),
              expiresIn: Number(resp.expires_in || 3600),
            });
          } else {
            finish(null);
          }
        },
        error_callback: () => {
          finish(null);
        },
      });
      client.requestAccessToken({
        prompt: options.prompt ?? '',
        hint: options.hintEmail || undefined,
      });
    } catch {
      finish(null);
    }
  });
}
