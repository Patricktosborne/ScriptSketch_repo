const { app, BrowserWindow, ipcMain, dialog, session, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const http = require('http');
const zlib = require('zlib');

let mainWindow = null;
let oauthServer = null;
let speechProc = null;
let speechPhrasesTempPath = null;

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 960,
    minHeight: 640,
    backgroundColor: '#141414',
    title: 'ScriptSketch',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  const isDev = !app.isPackaged && process.env.NODE_ENV !== 'production';
  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const distIndex = path.join(__dirname, '..', 'dist', 'index.html');
    if (fs.existsSync(distIndex)) {
      mainWindow.loadFile(distIndex);
    } else {
      mainWindow.loadURL('http://localhost:5173');
    }
  }

  mainWindow.on('closed', () => {
    stopSpeechWorker();
    mainWindow = null;
  });
}

function stopSpeechWorker() {
  if (speechProc) {
    try {
      speechProc.kill();
    } catch {
      // ignore
    }
    speechProc = null;
  }
  if (speechPhrasesTempPath) {
    try {
      if (fs.existsSync(speechPhrasesTempPath)) fs.unlinkSync(speechPhrasesTempPath);
    } catch {
      // ignore
    }
    speechPhrasesTempPath = null;
  }
}

app.whenReady().then(() => {
  // Allow microphone access for Pitch Mode Read-Along voice tracking
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media' || permission === 'audioCapture' || permission === 'microphone') {
      callback(true);
      return;
    }
    callback(false);
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

// Toggle fullscreen
ipcMain.handle('window:toggle-fullscreen', () => {
  if (!mainWindow) return false;
  const next = !mainWindow.isFullScreen();
  mainWindow.setFullScreen(next);
  return next;
});

ipcMain.handle('window:is-fullscreen', () => {
  return mainWindow ? mainWindow.isFullScreen() : false;
});

// Open project file (.sksk, .scriptsketch)
ipcMain.handle('file:open-project', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Open or Merge ScriptSketch Project',
    filters: [
      { name: 'ScriptSketch Storyboard (*.sksk)', extensions: ['sksk', 'scriptsketch', 'json'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  const content = fs.readFileSync(filePath, 'utf-8');
  return { filePath, content };
});

// Save project to existing path
ipcMain.handle('file:save-project', async (_event, { filePath, content }) => {
  if (!filePath) {
    return await saveProjectAs(content, 'Untitled_v001.sksk');
  }
  fs.writeFileSync(filePath, content, 'utf-8');
  return { filePath };
});

async function saveProjectAs(content, defaultName) {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Save ScriptSketch Project As',
    defaultPath: defaultName || 'Untitled_v001.sksk',
    filters: [
      { name: 'ScriptSketch Storyboard (*.sksk)', extensions: ['sksk'] },
      { name: 'Legacy ScriptSketch (*.scriptsketch)', extensions: ['scriptsketch'] },
    ],
  });
  if (result.canceled || !result.filePath) return null;
  fs.writeFileSync(result.filePath, content, 'utf-8');
  return { filePath: result.filePath };
}

// Save As
ipcMain.handle('file:save-project-as', async (_event, { content, defaultName }) => {
  return await saveProjectAs(content, defaultName);
});

// Version Up: increments _v001 -> _v002 in the same directory
ipcMain.handle('file:version-up', async (_event, { currentFilePath, content, projectName }) => {
  if (!currentFilePath) {
    const safeName = (projectName || 'Untitled').replace(/[^a-zA-Z0-9_-]/g, '_');
    return await saveProjectAs(content, `${safeName}_v001.sksk`);
  }
  const dir = path.dirname(currentFilePath);
  const ext = path.extname(currentFilePath) || '.sksk';
  const base = path.basename(currentFilePath, ext);
  const match = base.match(/^(.*)_v(\d+)$/i);
  let nextBase;
  if (match) {
    const prefix = match[1];
    const num = parseInt(match[2], 10) + 1;
    const width = Math.max(3, match[2].length);
    nextBase = `${prefix}_v${String(num).padStart(width, '0')}`;
  } else {
    nextBase = `${base}_v002`;
  }
  let candidate = path.join(dir, `${nextBase}${ext}`);
  // Avoid overwriting if that version already exists
  let safety = 0;
  while (fs.existsSync(candidate) && safety < 999) {
    const m2 = nextBase.match(/^(.*)_v(\d+)$/i);
    if (m2) {
      const n2 = parseInt(m2[2], 10) + 1;
      const w2 = Math.max(3, m2[2].length);
      nextBase = `${m2[1]}_v${String(n2).padStart(w2, '0')}`;
      candidate = path.join(dir, `${nextBase}${ext}`);
    }
    safety++;
  }
  fs.writeFileSync(candidate, content, 'utf-8');
  return { filePath: candidate };
});

/**
 * Lightweight pure-Node PDF text extractor (supports FlateDecode & raw PDF text streams)
 * so users can import screenplay PDFs with SEQ #### markers directly!
 */
function extractTextFromPdfBuffer(buf) {
  const raw = buf.toString('latin1');
  const chunks = [];
  const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
  let m;

  const extractPdfOperators = (content) => {
    const lines = [];
    // Match TJ arrays [(...) -10 (...)] TJ and Tj strings (...) Tj
    const opRegex = /\[((?:[^[\]]|\([^)]*\))*)\]\s*TJ|\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*Tj|T\*/g;
    let currentLine = '';
    let om;
    while ((om = opRegex.exec(content)) !== null) {
      if (om[0] === 'T*') {
        if (currentLine.trim()) lines.push(currentLine.trim());
        currentLine = '';
      } else if (om[1] !== undefined) {
        const inner = om[1];
        const strRegex = /\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
        let sm;
        while ((sm = strRegex.exec(inner)) !== null) {
          currentLine += unescapePdfString(sm[1]);
        }
        currentLine += ' ';
      } else if (om[2] !== undefined) {
        currentLine += unescapePdfString(om[2]) + '\n';
      }
    }
    if (currentLine.trim()) lines.push(currentLine.trim());
    return lines.join('\n');
  };

  while ((m = streamRegex.exec(raw)) !== null) {
    const streamBytes = Buffer.from(m[1], 'latin1');
    let decoded = null;
    try {
      decoded = zlib.inflateSync(streamBytes).toString('latin1');
    } catch {
      decoded = m[1];
    }
    if (decoded && (decoded.includes('Tj') || decoded.includes('TJ'))) {
      const extracted = extractPdfOperators(decoded);
      if (extracted.trim()) chunks.push(extracted);
    }
  }
  return chunks.join('\n\n');
}

function unescapePdfString(s) {
  return s
    .replace(/\\n/g, '\n')
    .replace(/\\r/g, '')
    .replace(/\\t/g, ' ')
    .replace(/\\\(/g, '(')
    .replace(/\\\)/g, ')')
    .replace(/\\\\/g, '\\');
}

// Import screenplay (.fountain, .fdx, .pdf)
ipcMain.handle('file:open-script', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Import Screenplay (Fountain, Final Draft FDX, or PDF)',
    filters: [
      { name: 'Screenplays (*.fountain, *.fdx, *.pdf)', extensions: ['fountain', 'fdx', 'pdf', 'txt'] },
    ],
    properties: ['openFile'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const filePath = result.filePaths[0];
  const fileName = path.basename(filePath);
  if (fileName.toLowerCase().endsWith('.pdf')) {
    const buf = fs.readFileSync(filePath);
    const content = extractTextFromPdfBuffer(buf);
    return { filePath, fileName, content, pdfBase64: buf.toString('base64') };
  }
  const content = fs.readFileSync(filePath, 'utf-8');
  return { filePath, fileName, content };
});

// Save PDF file
ipcMain.handle('file:save-pdf', async (_event, { base64Data, defaultName }) => {
  const result = await dialog.showSaveDialog(mainWindow, {
    title: 'Export Miyazaki Storyboard PDF',
    defaultPath: defaultName || 'Storyboard.pdf',
    filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
  });
  if (result.canceled || !result.filePath) return null;
  const buffer = Buffer.from(base64Data, 'base64');
  fs.writeFileSync(result.filePath, buffer);
  return { filePath: result.filePath };
});

// Export Blender bundle (folder with manifest JSON + PNG images)
ipcMain.handle('file:export-blender', async (_event, { manifestJson, images, defaultFolderName }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Folder for Blender Export',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const targetDir = path.join(result.filePaths[0], defaultFolderName || 'ScriptSketch_Blender_Export');
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  const imagesDir = path.join(targetDir, 'frames');
  if (!fs.existsSync(imagesDir)) {
    fs.mkdirSync(imagesDir, { recursive: true });
  }
  fs.writeFileSync(path.join(targetDir, 'scriptsketch_export.json'), manifestJson, 'utf-8');
  for (const img of images) {
    const outPath = path.join(imagesDir, img.fileName);
    const parentDir = path.dirname(outPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
    const buf = Buffer.from(img.base64, 'base64');
    fs.writeFileSync(outPath, buf);
  }
  return { exportDir: targetDir, manifestPath: path.join(targetDir, 'scriptsketch_export.json') };
});

// Export PNG Image Sequence into a user-chosen folder
ipcMain.handle('file:export-image-sequence', async (_event, { files }) => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Choose Folder for PNG Image Sequence',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  const targetDir = path.join(result.filePaths[0], 'ScriptSketch_ImageSequence');
  if (!fs.existsSync(targetDir)) {
    fs.mkdirSync(targetDir, { recursive: true });
  }
  for (const f of files || []) {
    const base64 = String(f.dataUrl || '').replace(/^data:image\/png;base64,/, '');
    const buf = Buffer.from(base64, 'base64');
    fs.writeFileSync(path.join(targetDir, f.name), buf);
  }
  return { exportDir: targetDir };
});

// Export Edit Timeline (.otio and/or .xml + linked frames/ PNG folder)
ipcMain.handle(
  'file:export-edit-timeline',
  async (_event, { defaultFolderName, otioFileName, otioContent, xmlFileName, xmlContent, frames }) => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: 'Choose Folder for Edit Timeline Export (.otio / .xml)',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) return null;
    const targetDir = path.join(result.filePaths[0], defaultFolderName || 'ScriptSketch_Edit_Export');
    const framesDir = path.join(targetDir, 'frames');
    if (!fs.existsSync(framesDir)) {
      fs.mkdirSync(framesDir, { recursive: true });
    }
    if (otioContent && otioFileName) {
      fs.writeFileSync(path.join(targetDir, otioFileName), otioContent, 'utf-8');
    }
    if (xmlContent && xmlFileName) {
      fs.writeFileSync(path.join(targetDir, xmlFileName), xmlContent, 'utf-8');
    }
    for (const f of frames || []) {
      const base64 = String(f.dataUrl || '').replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(path.join(framesDir, f.name), Buffer.from(base64, 'base64'));
    }
    return { exportDir: targetDir };
  }
);

// Open a specific .sksk project directly by file path (used by Splash Screen Recent 5 Files!)
ipcMain.handle('file:open-project-by-path', async (_event, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const content = fs.readFileSync(filePath, 'utf-8');
  return { filePath, content };
});

// Detect local Google Drive / iCloud Drive sync folders on Windows & macOS
ipcMain.handle('cloud:detect-folders', async () => {
  const home = os.homedir();
  const googleCandidates = [
    'G:\\My Drive',
    path.join(home, 'Google Drive', 'My Drive'),
    path.join(home, 'Google Drive'),
    path.join(home, 'Library', 'CloudStorage'),
  ];
  const icloudCandidates = [
    path.join(home, 'iCloudDrive'),
    path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs'),
  ];
  const firstExisting = (list) => list.find((p) => p && fs.existsSync(p)) || null;
  return {
    googleDrive: firstExisting(googleCandidates),
    icloudDrive: firstExisting(icloudCandidates),
  };
});

// Pick a cloud storage folder (Google Drive or iCloud Drive)
ipcMain.handle('cloud:pick-folder', async (_event, provider) => {
  const label = provider === 'icloud-drive' ? 'iCloud Drive' : 'Google Drive';
  const result = await dialog.showOpenDialog(mainWindow, {
    title: `Select ${label} Folder for ScriptSketch Projects`,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// Launch OAuth / Cloud Login URL in system browser and capture loopback callback on 127.0.0.1:48291
ipcMain.handle('cloud:open-auth', async (_event, url) => {
  if (typeof url !== 'string' || (!url.startsWith('https://') && !url.startsWith('http://'))) {
    return false;
  }

  // Start temporary loopback listener to receive Google OAuth #access_token callback cleanly
  // Note: redirect_uri is URL-encoded (127.0.0.1%3A48291), so check host & port separately!
  if (url.includes('127.0.0.1') && url.includes('48291')) {
    if (oauthServer) {
      try {
        oauthServer.close();
      } catch {
        // ignore
      }
      oauthServer = null;
    }

    await new Promise((resolve) => {
      const server = http.createServer((req, res) => {
        if (req.url && req.url.startsWith('/oauth/callback')) {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<!doctype html>
<html>
<head><title>ScriptSketch Sign In</title></head>
<body style="background:#181818;color:#f0f0f0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;">
  <div style="text-align:center;">
    <h2 id="msg">Completing Google Drive sign-in...</h2>
    <p id="sub" style="color:#a3a3a3;font-size:14px;">Returning to ScriptSketch...</p>
  </div>
  <script>
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('access_token');
    const expiresIn = Number(params.get('expires_in') || 3600);
    if (token) {
      fetch('/oauth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accessToken: token, expiresIn })
      }).then(() => {
        document.getElementById('msg').textContent = 'Signed in to ScriptSketch!';
        document.getElementById('sub').textContent = 'You can close this browser tab and return to ScriptSketch.';
      });
    } else {
      document.getElementById('msg').textContent = 'Sign-in cancelled or failed.';
      document.getElementById('sub').textContent = 'You can close this tab and try again.';
    }
  </script>
</body>
</html>`);
          return;
        }

        if (req.method === 'POST' && req.url === '/oauth/token') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            try {
              const parsed = JSON.parse(body);
              if (parsed && parsed.accessToken && mainWindow && !mainWindow.isDestroyed()) {
                mainWindow.webContents.send('cloud:oauth-token', {
                  accessToken: parsed.accessToken,
                  expiresIn: parsed.expiresIn || 3600,
                });
                mainWindow.show();
                mainWindow.focus();
              }
            } catch {
              // ignore
            }
            res.writeHead(200, { 'Content-Type': 'application/json' });
            res.end('{"ok":true}');
            setTimeout(() => {
              try {
                server.close();
              } catch {
                // ignore
              }
              if (oauthServer === server) oauthServer = null;
            }, 400);
          });
          return;
        }

        res.writeHead(404);
        res.end('Not found');
      });

      server.on('error', () => resolve());
      server.listen(48291, '127.0.0.1', () => {
        oauthServer = server;
        resolve();
      });
    });
  }

  await shell.openExternal(url);
  return true;
});

// Offloaded on-disk Scrap Bin (not kept in renderer memory until user opens Scrap Bin)
function getScrapBinPath() {
  return path.join(app.getPath('userData'), 'scriptsketch_scrapbin.json');
}

function readScrapDisk() {
  try {
    const p = getScrapBinPath();
    if (!fs.existsSync(p)) return [];
    const parsed = JSON.parse(fs.readFileSync(p, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeScrapDisk(items) {
  const p = getScrapBinPath();
  fs.writeFileSync(p, JSON.stringify(items), 'utf-8');
}

ipcMain.handle('scrap:count', () => {
  return readScrapDisk().length;
});

ipcMain.handle('scrap:load', () => {
  return readScrapDisk();
});

ipcMain.handle('scrap:append', (_event, newItems) => {
  const existing = readScrapDisk();
  const merged = [...(Array.isArray(newItems) ? newItems : []), ...existing];
  writeScrapDisk(merged);
  return merged.length;
});

ipcMain.handle('scrap:save', (_event, items) => {
  const list = Array.isArray(items) ? items : [];
  writeScrapDisk(list);
  return list.length;
});

// 100% Offline Windows Speech Recognition worker (no internet / no Google API key needed!)
ipcMain.handle('speech:start', (_event, phrases) => {
  stopSpeechWorker();

  if (process.platform !== 'win32') {
    return { ok: false, error: 'Offline Windows speech helper is only available on Windows.' };
  }

  try {
    const tmpFile = path.join(os.tmpdir(), `scriptsketch_phrases_${Date.now()}.txt`);
    const lines = Array.isArray(phrases) ? phrases.filter((s) => typeof s === 'string') : [];
    fs.writeFileSync(tmpFile, lines.join('\n'), 'utf-8');
    speechPhrasesTempPath = tmpFile;

    const workerDir = app.isPackaged
      ? __dirname.replace('app.asar', 'app.asar.unpacked')
      : __dirname;
    const workerScript = path.join(workerDir, 'speech_worker.ps1');
    const proc = spawn(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', workerScript, '-PhrasesFile', tmpFile],
      { windowsHide: true }
    );
    speechProc = proc;

    let buffer = '';
    proc.stdout.on('data', (chunk) => {
      buffer += chunk.toString('utf-8');
      const parts = buffer.split(/\r?\n/);
      buffer = parts.pop() || '';
      for (const line of parts) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        try {
          const payload = JSON.parse(trimmed);
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('speech:event', payload);
          }
        } catch {
          // ignore non-JSON output
        }
      }
    });

    proc.stderr.on('data', (chunk) => {
      const msg = chunk.toString('utf-8').trim();
      if (msg && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('speech:event', { type: 'error', message: msg });
      }
    });

    proc.on('exit', () => {
      if (speechProc === proc) speechProc = null;
    });

    return { ok: true };
  } catch (err) {
    return { ok: false, error: err.message || String(err) };
  }
});

ipcMain.handle('speech:stop', () => {
  stopSpeechWorker();
  return { ok: true };
});
