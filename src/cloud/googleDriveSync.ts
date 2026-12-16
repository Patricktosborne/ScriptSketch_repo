import { AltPanelVersion, ScriptSketchProject, StoryboardPanel } from '../types';

export interface GoogleUserProfile {
  email: string;
  name?: string;
  picture?: string;
}

export interface DriveSkskFile {
  id: string;
  name: string;
  parents?: string[];
  modifiedTime?: string;
  lastModifyingUser?: {
    displayName?: string;
    emailAddress?: string;
  };
  shared?: boolean;
}

export interface LinkedDriveFile {
  fileId: string;
  fileName: string;
  parentFolderId?: string;
  modifiedTime?: string;
}

const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD_API = 'https://www.googleapis.com/upload/drive/v3';
const MULTIPART_MAX_BYTES = 4 * 1024 * 1024; // Google Drive multipart upload hard limit is 5 MB

export class DriveAuthExpiredError extends Error {
  constructor(message = 'Google Drive session expired — please sign in again') {
    super(message);
    this.name = 'DriveAuthExpiredError';
  }
}

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

/**
 * Safari / iPadOS WebKit frequently throws `TypeError: Load failed` on the first POST/PATCH
 * after app wake/backgrounding when reusing a stale HTTP/2 connection.
 * Retry transient network errors cleanly with `cache: 'no-store'` and `credentials: 'omit'`.
 */
async function driveFetch(url: string, init: RequestInit, retries = 2): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        ...init,
        mode: 'cors',
        cache: 'no-store',
        credentials: 'omit',
      });
      if (res.status === 401) {
        throw new DriveAuthExpiredError();
      }
      return res;
    } catch (err) {
      if (err instanceof DriveAuthExpiredError) throw err;
      lastErr = err;
      const msg = String((err as any)?.message || err || '');
      const isTransient =
        err instanceof TypeError || /load failed|failed to fetch|networkerror/i.test(msg);
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 280 * (attempt + 1)));
    }
  }
  throw lastErr;
}

export async function fetchGoogleUserProfile(token: string): Promise<GoogleUserProfile | null> {
  const res = await driveFetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: authHeaders(token),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (!data?.email) return null;
  return {
    email: data.email,
    name: data.name,
    picture: data.picture,
  };
}

/**
 * List `.sksk` storyboard files accessible to this Google account (both owned AND shared with you),
 * excluding timestamped backups inside `_backups` folders.
 */
export async function listDriveSkskFiles(token: string): Promise<DriveSkskFile[]> {
  const q = encodeURIComponent(
    "trashed = false and (name contains '.sksk' or name contains '.scriptsketch')"
  );
  const fields = encodeURIComponent(
    'files(id,name,parents,modifiedTime,lastModifyingUser(displayName,emailAddress),shared)'
  );
  const url = `${DRIVE_API}/files?q=${q}&orderBy=modifiedTime%20desc&pageSize=50&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=${fields}`;
  const res = await driveFetch(url, { headers: authHeaders(token) });
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive list failed (${res.status}): ${errText.slice(0, 140)}`);
  }
  const data = await res.json();
  const files: DriveSkskFile[] = Array.isArray(data?.files) ? data.files : [];
  // Filter out automatic backup snapshots so the picker shows the clean primary project files
  return files.filter((f) => !/_backup_\d{4}-\d{2}-\d{2}/i.test(f.name));
}

export async function getDriveFileMeta(token: string, fileId: string): Promise<DriveSkskFile> {
  const fields = encodeURIComponent(
    'id,name,parents,modifiedTime,lastModifyingUser(displayName,emailAddress),shared'
  );
  const url = `${DRIVE_API}/files/${encodeURIComponent(fileId)}?supportsAllDrives=true&fields=${fields}`;
  const res = await driveFetch(url, { headers: authHeaders(token) });
  if (!res.ok) {
    throw new Error(`Google Drive metadata check failed (${res.status})`);
  }
  return res.json();
}

export async function downloadDriveFile(
  token: string,
  fileId: string
): Promise<{ content: string; meta: DriveSkskFile }> {
  const [meta, contentRes] = await Promise.all([
    getDriveFileMeta(token, fileId),
    driveFetch(
      `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media&supportsAllDrives=true`,
      { headers: authHeaders(token) }
    ),
  ]);
  if (!contentRes.ok) {
    throw new Error(`Google Drive download failed (${contentRes.status})`);
  }
  const content = await contentRes.text();
  return { content, meta };
}

/**
 * Find or create a named folder in Google Drive (optionally inside a parent folder).
 */
export async function ensureDriveFolder(
  token: string,
  folderName: string,
  parentFolderId?: string
): Promise<string | undefined> {
  const safeName = folderName.replace(/'/g, "\\'");
  const parentClause = parentFolderId
    ? `'${parentFolderId.replace(/'/g, "\\'")}' in parents and `
    : "'root' in parents and ";
  const q = encodeURIComponent(
    `${parentClause}name = '${safeName}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchUrl = `${DRIVE_API}/files?q=${q}&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name)`;
  const searchRes = await driveFetch(searchUrl, { headers: authHeaders(token) });
  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (Array.isArray(searchData?.files) && searchData.files.length > 0) {
      return searchData.files[0].id;
    }
  }

  const createMeta: Record<string, any> = {
    name: folderName,
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentFolderId) createMeta.parents = [parentFolderId];

  const createRes = await driveFetch(`${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: authHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(createMeta),
  });
  if (!createRes.ok) return parentFolderId;
  const created = await createRes.json();
  return created?.id || parentFolderId;
}

/**
 * Find or create a `_backups` subfolder inside the same Google Drive folder as the shared `.sksk` file.
 */
export async function ensureDriveBackupSubfolder(
  token: string,
  parentFolderId?: string
): Promise<string | undefined> {
  return ensureDriveFolder(token, '_backups', parentFolderId);
}

/**
 * Ensure `ScriptSketch/<ProjectName>/` exists in Google Drive, save `<ProjectName>.sksk` there,
 * and write the initial backup inside `ScriptSketch/<ProjectName>/_backups/`.
 */
export async function createProjectInDriveFolder(
  token: string,
  projectName: string,
  content: string,
  authorTag?: string
): Promise<DriveSkskFile> {
  const cleanTitle = (projectName || 'Untitled_Storyboard').trim() || 'Untitled_Storyboard';
  const rootFolderId = await ensureDriveFolder(token, 'ScriptSketch');
  const projectFolderId = await ensureDriveFolder(token, cleanTitle, rootFolderId);
  const safeFile = `${cleanTitle.replace(/[^a-zA-Z0-9_-]+/g, '_')}.sksk`;
  const created = await createDriveSkskFile(token, safeFile, content, projectFolderId);
  await saveBackupToDriveSubfolder(
    token,
    created.name,
    projectFolderId || created.parents?.[0],
    content,
    authorTag
  );
  return {
    ...created,
    parents: projectFolderId ? [projectFolderId] : created.parents,
  };
}

/**
 * Resumable 2-step upload (supports arbitrarily large `.sksk` files with reference images & works reliably on Safari/iPad).
 */
async function uploadDriveResumable(
  token: string,
  method: 'POST' | 'PATCH',
  initUrl: string,
  meta: Record<string, any> | null,
  blob: Blob
): Promise<DriveSkskFile> {
  const initHeaders: Record<string, string> = {
    'X-Upload-Content-Type': 'application/json',
    'X-Upload-Content-Length': String(blob.size),
  };
  if (meta) {
    initHeaders['Content-Type'] = 'application/json; charset=UTF-8';
  }
  const initRes = await driveFetch(initUrl, {
    method,
    headers: authHeaders(token, initHeaders),
    body: meta ? JSON.stringify(meta) : undefined,
  });
  if (!initRes.ok) {
    const errText = await initRes.text().catch(() => '');
    throw new Error(`Google Drive upload init failed (${initRes.status}): ${errText.slice(0, 140)}`);
  }
  const sessionUri = initRes.headers.get('Location') || initRes.headers.get('location');
  if (!sessionUri) {
    throw new Error('Google Drive resumable session URL missing');
  }
  const putRes = await driveFetch(sessionUri, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
    },
    body: blob,
  });
  if (!putRes.ok) {
    const errText = await putRes.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${putRes.status}): ${errText.slice(0, 140)}`);
  }
  return putRes.json();
}

/**
 * Create a new `.sksk` file on Google Drive (used for saving a new project or writing a backup into `_backups/`).
 * Uses `Blob` + Safari retry, and automatically switches to Resumable Upload for files > 4 MB.
 */
export async function createDriveSkskFile(
  token: string,
  fileName: string,
  content: string,
  parentFolderId?: string
): Promise<DriveSkskFile> {
  const meta: Record<string, any> = {
    name: fileName.endsWith('.sksk') ? fileName : `${fileName}.sksk`,
    mimeType: 'application/json',
  };
  if (parentFolderId) meta.parents = [parentFolderId];

  const contentBlob = new Blob([content], { type: 'application/json' });
  const fields = encodeURIComponent('id,name,parents,modifiedTime');

  if (contentBlob.size > MULTIPART_MAX_BYTES) {
    return uploadDriveResumable(
      token,
      'POST',
      `${DRIVE_UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=${fields}`,
      meta,
      contentBlob
    );
  }

  const boundary = `sksk_boundary_${Date.now()}`;
  const multipartBlob = new Blob(
    [
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`,
      JSON.stringify(meta),
      `\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n`,
      contentBlob,
      `\r\n--${boundary}--`,
    ],
    { type: `multipart/related; boundary=${boundary}` }
  );

  try {
    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=${fields}`,
      {
        method: 'POST',
        headers: authHeaders(token, {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        }),
        body: multipartBlob,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Drive upload failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    return res.json();
  } catch (err) {
    if (err instanceof DriveAuthExpiredError) throw err;
    // Fallback to resumable upload if multipart hit a Safari/WebKit transport error
    return uploadDriveResumable(
      token,
      'POST',
      `${DRIVE_UPLOAD_API}/files?uploadType=resumable&supportsAllDrives=true&fields=${fields}`,
      meta,
      contentBlob
    );
  }
}

/**
 * Update the exact same latest `.sksk` file in place on Google Drive.
 * Uses `Blob` + Safari retry, and automatically falls back to Resumable Upload for large files or transport errors.
 */
export async function updateDriveSkskFileInPlace(
  token: string,
  fileId: string,
  content: string
): Promise<DriveSkskFile> {
  const fields = encodeURIComponent('id,name,parents,modifiedTime');
  const contentBlob = new Blob([content], { type: 'application/json' });

  if (contentBlob.size > MULTIPART_MAX_BYTES) {
    return uploadDriveResumable(
      token,
      'PATCH',
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=resumable&supportsAllDrives=true&fields=${fields}`,
      null,
      contentBlob
    );
  }

  try {
    const res = await driveFetch(
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=${fields}`,
      {
        method: 'PATCH',
        headers: authHeaders(token, { 'Content-Type': 'application/json' }),
        body: contentBlob,
      }
    );
    if (!res.ok) {
      const errText = await res.text().catch(() => '');
      throw new Error(`Google Drive save failed (${res.status}): ${errText.slice(0, 140)}`);
    }
    return res.json();
  } catch (err) {
    if (err instanceof DriveAuthExpiredError) throw err;
    return uploadDriveResumable(
      token,
      'PATCH',
      `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=resumable&supportsAllDrives=true&fields=${fields}`,
      null,
      contentBlob
    );
  }
}

/**
 * Save a timestamped backup snapshot into the `_backups` subfolder next to the primary `.sksk` file.
 */
export async function saveBackupToDriveSubfolder(
  token: string,
  primaryFileName: string,
  parentFolderId: string | undefined,
  content: string,
  authorTag?: string
): Promise<void> {
  try {
    const backupFolderId = await ensureDriveBackupSubfolder(token, parentFolderId);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(
      now.getHours()
    )}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`;
    const cleanBase = primaryFileName.replace(/\.(sksk|scriptsketch|json)$/i, '');
    const cleanAuthor = authorTag
      ? `_${authorTag.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}`
      : '';
    const backupName = `${cleanBase}_backup_${stamp}${cleanAuthor}.sksk`;
    await createDriveSkskFile(token, backupName, content, backupFolderId);
  } catch {
    // Non-fatal: don't block primary save if backup folder creation lacks permission on a restricted shared file
  }
}

// --- Conflict-Free 3-Way Project Merge with A/B Alt Panel Stacks ---

function panelArtworkSignature(panel: {
  elements?: unknown[];
  backgroundElements?: unknown[];
  sketchElements?: unknown[];
}): string {
  return JSON.stringify({
    e: panel.elements || [],
    b: panel.backgroundElements || [],
    s: panel.sketchElements || [],
  });
}

function mergePanel3Way(
  basePanel: StoryboardPanel | undefined,
  localPanel: StoryboardPanel,
  remotePanel: StoryboardPanel,
  remoteAuthor?: string
): StoryboardPanel {
  const pickScalar = <K extends keyof StoryboardPanel>(key: K): StoryboardPanel[K] => {
    const bVal = basePanel ? JSON.stringify(basePanel[key] ?? null) : null;
    const lVal = JSON.stringify(localPanel[key] ?? null);
    const rVal = JSON.stringify(remotePanel[key] ?? null);
    if (lVal === rVal) return localPanel[key];
    if (bVal !== null) {
      if (lVal === bVal && rVal !== bVal) return remotePanel[key];
      if (rVal === bVal && lVal !== bVal) return localPanel[key];
    }
    return localPanel[key];
  };

  const baseSig = basePanel ? panelArtworkSignature(basePanel) : null;
  const localSig = panelArtworkSignature(localPanel);
  const remoteSig = panelArtworkSignature(remotePanel);

  // Merge any existing altPanels carried on either side (deduplicated by artwork signature)
  const existingAlts: AltPanelVersion[] = [];
  const seenAltSigs = new Set<string>();
  for (const alt of [...(localPanel.altPanels || []), ...(remotePanel.altPanels || [])]) {
    const sig = panelArtworkSignature(alt);
    if (!seenAltSigs.has(sig)) {
      seenAltSigs.add(sig);
      existingAlts.push(alt);
    }
  }

  let chosenElements = localPanel.elements || [];
  let chosenBg = localPanel.backgroundElements || [];
  let chosenSketch = localPanel.sketchElements || [];
  let chosenGuide = pickScalar('perspectiveGuide');
  let nextAlts = existingAlts.filter((a) => panelArtworkSignature(a) !== localSig);

  if (localSig === remoteSig) {
    // Both sides have identical artwork
    chosenElements = localPanel.elements || [];
    chosenBg = localPanel.backgroundElements || [];
    chosenSketch = localPanel.sketchElements || [];
  } else if (baseSig !== null && localSig === baseSig && remoteSig !== baseSig) {
    // Only remote changed this panel -> adopt remote artwork cleanly (no alt needed!)
    chosenElements = remotePanel.elements || [];
    chosenBg = remotePanel.backgroundElements || [];
    chosenSketch = remotePanel.sketchElements || [];
    chosenGuide = remotePanel.perspectiveGuide;
    nextAlts = existingAlts.filter((a) => panelArtworkSignature(a) !== remoteSig);
  } else if (baseSig !== null && remoteSig === baseSig && localSig !== baseSig) {
    // Only local changed this panel -> keep local artwork cleanly (no alt needed!)
    chosenElements = localPanel.elements || [];
    chosenBg = localPanel.backgroundElements || [];
    chosenSketch = localPanel.sketchElements || [];
  } else {
    // BOTH artists drew different artwork on this same panel!
    // Never mush strokes together -> keep local on top (A) and stack remote behind as Alt (B)!
    chosenElements = localPanel.elements || [];
    chosenBg = localPanel.backgroundElements || [];
    chosenSketch = localPanel.sketchElements || [];
    if (!seenAltSigs.has(remoteSig)) {
      nextAlts = [
        ...nextAlts,
        {
          id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          label: remoteAuthor ? `Alt (${remoteAuthor})` : 'Alt (Drive)',
          author: remoteAuthor,
          createdAt: new Date().toISOString(),
          elements: JSON.parse(JSON.stringify(remotePanel.elements || [])),
          backgroundElements: JSON.parse(JSON.stringify(remotePanel.backgroundElements || [])),
          sketchElements: JSON.parse(JSON.stringify(remotePanel.sketchElements || [])),
          perspectiveGuide: remotePanel.perspectiveGuide
            ? JSON.parse(JSON.stringify(remotePanel.perspectiveGuide))
            : undefined,
          durationSeconds: remotePanel.durationSeconds,
        },
      ];
    }
  }

  return {
    ...localPanel,
    scriptType: pickScalar('scriptType'),
    character: pickScalar('character'),
    isFirstDialogueLine: pickScalar('isFirstDialogueLine'),
    text: pickScalar('text'),
    normalizedKey: pickScalar('normalizedKey'),
    paragraphId: pickScalar('paragraphId'),
    sequenceCode: pickScalar('sequenceCode'),
    shotId: pickScalar('shotId'),
    durationSeconds: pickScalar('durationSeconds'),
    lineGroupId: pickScalar('lineGroupId'),
    highlightRange: pickScalar('highlightRange'),
    perspectiveGuide: chosenGuide,
    elements: chosenElements,
    backgroundElements: chosenBg,
    sketchElements: chosenSketch,
    altPanels: nextAlts.length > 0 ? nextAlts : undefined,
  };
}

/**
 * 3-Way merge between your local project and a collaborator's newly saved Google Drive file.
 * - Panels edited by only one artist update cleanly.
 * - Panels edited by BOTH artists never mush strokes together; instead, the collaborator's
 *   drawing is stacked behind the top panel as an Alt version (A / B) so you can choose & discard!
 */
export function mergeProjects3Way(
  base: ScriptSketchProject | null,
  local: ScriptSketchProject,
  remote: ScriptSketchProject,
  remoteAuthor?: string
): { merged: ScriptSketchProject; remoteChangesDetected: boolean; altConflictsCreated: number } {
  const basePanelMap = new Map<string, StoryboardPanel>();
  if (base) {
    for (const p of base.panels) basePanelMap.set(p.id, p);
  }
  const localPanelMap = new Map<string, StoryboardPanel>();
  for (const p of local.panels) localPanelMap.set(p.id, p);
  const remotePanelMap = new Map<string, StoryboardPanel>();
  for (const p of remote.panels) remotePanelMap.set(p.id, p);

  const mergedPanels: StoryboardPanel[] = [];
  const seen = new Set<string>();
  let altConflictsCreated = 0;

  for (const lp of local.panels) {
    const bp = basePanelMap.get(lp.id);
    const rp = remotePanelMap.get(lp.id);
    if (rp) {
      const prevAltCount = lp.altPanels?.length || 0;
      const mergedP = mergePanel3Way(bp, lp, rp, remoteAuthor);
      if ((mergedP.altPanels?.length || 0) > prevAltCount) {
        altConflictsCreated++;
      }
      mergedPanels.push(mergedP);
      seen.add(lp.id);
    } else if (!bp) {
      // Newly added locally
      mergedPanels.push(lp);
      seen.add(lp.id);
    } else {
      // Existed in base, deleted remotely -> keep only if local drew on it since base
      const localChanged = JSON.stringify(lp) !== JSON.stringify(bp);
      if (localChanged) {
        mergedPanels.push(lp);
        seen.add(lp.id);
      }
    }
  }

  // Insert panels newly added by the collaborator
  for (let i = 0; i < remote.panels.length; i++) {
    const rp = remote.panels[i];
    if (seen.has(rp.id)) continue;
    if (!basePanelMap.has(rp.id)) {
      let insertAt = mergedPanels.length;
      if (i > 0) {
        const prevId = remote.panels[i - 1].id;
        const prevIdx = mergedPanels.findIndex((p) => p.id === prevId);
        if (prevIdx >= 0) insertAt = prevIdx + 1;
      } else {
        insertAt = 0;
      }
      mergedPanels.splice(insertAt, 0, rp);
      seen.add(rp.id);
    }
  }

  // Merge notes by ID
  const mergedNotesMap = new Map<string, NonNullable<ScriptSketchProject['notes']>[number]>();
  for (const n of remote.notes || []) mergedNotesMap.set(n.id, n);
  for (const n of local.notes || []) mergedNotesMap.set(n.id, n);

  const merged: ScriptSketchProject = {
    ...local,
    panels: mergedPanels,
    notes: Array.from(mergedNotesMap.values()),
    sequences:
      (local.sequences?.length || 0) >= (remote.sequences?.length || 0)
        ? local.sequences
        : remote.sequences,
  };

  const remoteChangesDetected =
    JSON.stringify(merged.panels) !== JSON.stringify(local.panels) ||
    JSON.stringify(merged.notes) !== JSON.stringify(local.notes);

  return { merged, remoteChangesDetected, altConflictsCreated };
}
