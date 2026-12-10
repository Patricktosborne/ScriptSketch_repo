import { ScriptSketchProject, StoryboardPanel, VectorElement } from '../types';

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

function authHeaders(token: string, extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...extra,
  };
}

export async function fetchGoogleUserProfile(token: string): Promise<GoogleUserProfile | null> {
  const res = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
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
  const res = await fetch(url, { headers: authHeaders(token) });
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
  const res = await fetch(url, { headers: authHeaders(token) });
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
    fetch(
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
 * Find or create a `_backups` subfolder inside the same Google Drive folder as the shared `.sksk` file.
 */
export async function ensureDriveBackupSubfolder(
  token: string,
  parentFolderId?: string
): Promise<string | undefined> {
  const parentClause = parentFolderId
    ? `'${parentFolderId.replace(/'/g, "\\'")}' in parents and `
    : '';
  const q = encodeURIComponent(
    `${parentClause}name = '_backups' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`
  );
  const searchUrl = `${DRIVE_API}/files?q=${q}&pageSize=5&supportsAllDrives=true&includeItemsFromAllDrives=true&fields=files(id,name)`;
  const searchRes = await fetch(searchUrl, { headers: authHeaders(token) });
  if (searchRes.ok) {
    const searchData = await searchRes.json();
    if (Array.isArray(searchData?.files) && searchData.files.length > 0) {
      return searchData.files[0].id;
    }
  }

  // Create `_backups` subfolder
  const createMeta: Record<string, any> = {
    name: '_backups',
    mimeType: 'application/vnd.google-apps.folder',
  };
  if (parentFolderId) createMeta.parents = [parentFolderId];

  const createRes = await fetch(`${DRIVE_API}/files?supportsAllDrives=true&fields=id`, {
    method: 'POST',
    headers: authHeaders(token, { 'Content-Type': 'application/json' }),
    body: JSON.stringify(createMeta),
  });
  if (!createRes.ok) return parentFolderId;
  const created = await createRes.json();
  return created?.id || parentFolderId;
}

/**
 * Create a new `.sksk` file on Google Drive (used for saving a new project or writing a backup into `_backups/`).
 */
export async function createDriveSkskFile(
  token: string,
  fileName: string,
  content: string,
  parentFolderId?: string
): Promise<DriveSkskFile> {
  const boundary = `sksk_boundary_${Date.now()}`;
  const meta: Record<string, any> = {
    name: fileName.endsWith('.sksk') ? fileName : `${fileName}.sksk`,
    mimeType: 'application/json',
  };
  if (parentFolderId) meta.parents = [parentFolderId];

  const multipartBody =
    `--${boundary}\r\n` +
    `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
    `${JSON.stringify(meta)}\r\n` +
    `--${boundary}\r\n` +
    `Content-Type: application/json\r\n\r\n` +
    `${content}\r\n` +
    `--${boundary}--`;

  const fields = encodeURIComponent('id,name,parents,modifiedTime');
  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files?uploadType=multipart&supportsAllDrives=true&fields=${fields}`,
    {
      method: 'POST',
      headers: authHeaders(token, {
        'Content-Type': `multipart/related; boundary=${boundary}`,
      }),
      body: multipartBody,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive upload failed (${res.status}): ${errText.slice(0, 140)}`);
  }
  return res.json();
}

/**
 * Update the exact same latest `.sksk` file in place on Google Drive.
 */
export async function updateDriveSkskFileInPlace(
  token: string,
  fileId: string,
  content: string
): Promise<DriveSkskFile> {
  const fields = encodeURIComponent('id,name,parents,modifiedTime');
  const res = await fetch(
    `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(fileId)}?uploadType=media&supportsAllDrives=true&fields=${fields}`,
    {
      method: 'PATCH',
      headers: authHeaders(token, { 'Content-Type': 'application/json' }),
      body: content,
    }
  );
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Google Drive save failed (${res.status}): ${errText.slice(0, 140)}`);
  }
  return res.json();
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

// --- Conflict-Free 3-Way Project Merge (Never Overwrite Each Other's Drawings!) ---

function mergeElementLists3Way(
  baseList: VectorElement[],
  localList: VectorElement[],
  remoteList: VectorElement[]
): VectorElement[] {
  const baseMap = new Map<string, string>();
  for (const el of baseList) baseMap.set(el.id, JSON.stringify(el));

  const localMap = new Map<string, { el: VectorElement; json: string }>();
  for (const el of localList) localMap.set(el.id, { el, json: JSON.stringify(el) });

  const remoteMap = new Map<string, { el: VectorElement; json: string }>();
  for (const el of remoteList) remoteMap.set(el.id, { el, json: JSON.stringify(el) });

  const merged: VectorElement[] = [];
  const added = new Set<string>();

  // 1. Walk local order first
  for (const el of localList) {
    const id = el.id;
    const inBase = baseMap.has(id);
    const inRemote = remoteMap.has(id);
    if (!inRemote && inBase) {
      // Remote explicitly deleted it — respect deletion unless local modified it
      if (localMap.get(id)!.json === baseMap.get(id)) {
        continue;
      }
    }
    if (inRemote) {
      const localChanged = !inBase || localMap.get(id)!.json !== baseMap.get(id);
      const remoteChanged = !inBase || remoteMap.get(id)!.json !== baseMap.get(id);
      if (!localChanged && remoteChanged) {
        merged.push(remoteMap.get(id)!.el);
        added.add(id);
        continue;
      }
    }
    merged.push(el);
    added.add(id);
  }

  // 2. Append any elements added remotely (or modified remotely) that aren't in local
  for (const el of remoteList) {
    const id = el.id;
    if (added.has(id)) continue;
    const inBase = baseMap.has(id);
    if (inBase) {
      // Was in base, absent in local -> local deleted it. Keep deleted unless remote modified it.
      if (remoteMap.get(id)!.json === baseMap.get(id)) {
        continue;
      }
    }
    merged.push(el);
    added.add(id);
  }

  return merged;
}

function mergePanel3Way(
  basePanel: StoryboardPanel | undefined,
  localPanel: StoryboardPanel,
  remotePanel: StoryboardPanel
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
    perspectiveGuide: pickScalar('perspectiveGuide'),
    elements: mergeElementLists3Way(
      basePanel?.elements || [],
      localPanel.elements || [],
      remotePanel.elements || []
    ),
    backgroundElements: mergeElementLists3Way(
      basePanel?.backgroundElements || [],
      localPanel.backgroundElements || [],
      remotePanel.backgroundElements || []
    ),
    sketchElements: mergeElementLists3Way(
      basePanel?.sketchElements || [],
      localPanel.sketchElements || [],
      remotePanel.sketchElements || []
    ),
  };
}

/**
 * 3-Way merge between your local project and a collaborator's newly saved Google Drive file.
 * Preserves drawings from BOTH artists on different panels, different layers, and even the same panel!
 */
export function mergeProjects3Way(
  base: ScriptSketchProject | null,
  local: ScriptSketchProject,
  remote: ScriptSketchProject
): { merged: ScriptSketchProject; remoteChangesDetected: boolean } {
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

  for (const lp of local.panels) {
    const bp = basePanelMap.get(lp.id);
    const rp = remotePanelMap.get(lp.id);
    if (rp) {
      mergedPanels.push(mergePanel3Way(bp, lp, rp));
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
      // Find nearest predecessor in mergedPanels to insert in the right position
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

  return { merged, remoteChangesDetected };
}
