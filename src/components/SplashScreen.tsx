import React, { useEffect, useState } from 'react';
import {
  Check,
  Clock,
  Cloud,
  ExternalLink,
  FilePlus,
  FolderOpen,
  PenTool,
  Sparkles,
  X,
} from 'lucide-react';

export interface RecentProjectEntry {
  name: string;
  filePath: string;
  lastOpenedAt: string;
}

export interface CloudStorageConfig {
  provider: 'none' | 'google-drive' | 'icloud-drive';
  googleDriveFolder?: string;
  googleClientId?: string;
  googleAccessToken?: string;
  googleTokenExpiresAt?: number;
  googleConnected?: boolean;
  icloudDriveFolder?: string;
  icloudAppleId?: string;
  icloudConnected?: boolean;
}

interface SplashScreenProps {
  recentFiles: RecentProjectEntry[];
  cloudConfig: CloudStorageConfig;
  onUpdateCloudConfig: (next: CloudStorageConfig) => void;
  onOpenRecentFile: (filePath: string) => void;
  onOpenProject: () => void;
  onImportScript: () => void;
  onStartSample: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  recentFiles,
  cloudConfig,
  onUpdateCloudConfig,
  onOpenRecentFile,
  onOpenProject,
  onImportScript,
  onStartSample,
}) => {
  const [configuringCloud, setConfiguringCloud] = useState<'google-drive' | 'icloud-drive' | null>(
    null
  );
  const [googleClientIdDraft, setGoogleClientIdDraft] = useState(
    cloudConfig.googleClientId || ''
  );
  const [icloudAppleIdDraft, setIcloudAppleIdDraft] = useState(
    cloudConfig.icloudAppleId || ''
  );

  // Capture Google OAuth #access_token=... callback automatically and remember it across launches!
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('access_token');
    if (token) {
      const expiresIn = Number(params.get('expires_in') || 3600);
      onUpdateCloudConfig({
        ...cloudConfig,
        provider: 'google-drive',
        googleAccessToken: token,
        googleTokenExpiresAt: Date.now() + expiresIn * 1000,
        googleConnected: true,
      });
      // Clean sensitive token from URL hash
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
  }, []);

  // Auto-detect local Google Drive / iCloud Drive folders on mount
  useEffect(() => {
    if (!window.scriptSketchAPI?.cloudDetectFolders) return;
    window.scriptSketchAPI
      .cloudDetectFolders()
      .then((detected) => {
        if (!detected) return;
        const patch: Partial<CloudStorageConfig> = {};
        if (!cloudConfig.googleDriveFolder && detected.googleDrive) {
          patch.googleDriveFolder = detected.googleDrive;
        }
        if (!cloudConfig.icloudDriveFolder && detected.icloudDrive) {
          patch.icloudDriveFolder = detected.icloudDrive;
        }
        if (Object.keys(patch).length > 0) {
          onUpdateCloudConfig({ ...cloudConfig, ...patch });
        }
      })
      .catch(() => {});
  }, []);

  const handleGoogleSignIn = async () => {
    const clientId = googleClientIdDraft.trim();
    const redirectUri =
      window.scriptSketchAPI?.isElectron
        ? 'http://127.0.0.1:48291/oauth/callback'
        : `${window.location.origin}${window.location.pathname}`;
    const authUrl = clientId
      ? `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(
          clientId
        )}&redirect_uri=${encodeURIComponent(
          redirectUri
        )}&response_type=token&scope=${encodeURIComponent(
          'https://www.googleapis.com/auth/drive.file'
        )}`
      : 'https://drive.google.com/drive/my-drive';
    if (window.scriptSketchAPI?.cloudOpenAuth) {
      await window.scriptSketchAPI.cloudOpenAuth(authUrl);
    } else if (clientId) {
      window.location.href = authUrl;
      return;
    } else {
      window.open(authUrl, '_blank', 'noopener');
    }
    onUpdateCloudConfig({
      ...cloudConfig,
      provider: 'google-drive',
      googleClientId: clientId || undefined,
      googleConnected: true,
    });
  };

  const handleIcloudSignIn = async () => {
    const authUrl = 'https://www.icloud.com/iclouddrive';
    if (window.scriptSketchAPI?.cloudOpenAuth) {
      await window.scriptSketchAPI.cloudOpenAuth(authUrl);
    } else {
      window.open(authUrl, '_blank', 'noopener');
    }
    onUpdateCloudConfig({
      ...cloudConfig,
      provider: 'icloud-drive',
      icloudAppleId: icloudAppleIdDraft.trim() || undefined,
      icloudConnected: true,
    });
  };

  const handlePickCloudFolder = async (provider: 'google-drive' | 'icloud-drive') => {
    if (!window.scriptSketchAPI?.cloudPickFolder) return;
    const folder = await window.scriptSketchAPI.cloudPickFolder(provider);
    if (!folder) return;
    if (provider === 'google-drive') {
      onUpdateCloudConfig({
        ...cloudConfig,
        provider: 'google-drive',
        googleDriveFolder: folder,
        googleConnected: true,
      });
    } else {
      onUpdateCloudConfig({
        ...cloudConfig,
        provider: 'icloud-drive',
        icloudDriveFolder: folder,
        icloudConnected: true,
      });
    }
  };

  const visibleRecents = recentFiles.slice(0, 5);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: 'radial-gradient(circle at 50% 35%, #242424 0%, #141414 70%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 24,
        overflowY: 'auto',
      }}
    >
      <div
        className="ss-panel-bar"
        style={{
          width: 'min(780px, 100%)',
          borderRadius: 16,
          padding: '28px 30px 24px',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.7)',
          display: 'flex',
          flexDirection: 'column',
          gap: 20,
        }}
      >
        {/* Header Emblem */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              width: 48,
              height: 48,
              borderRadius: 12,
              background: 'rgba(255, 255, 255, 0.08)',
              border: '1px solid rgba(255, 255, 255, 0.2)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#e5e5e5',
              flexShrink: 0,
            }}
          >
            <PenTool size={22} />
          </div>
          <div>
            <h1
              style={{
                fontSize: 22,
                fontWeight: 700,
                letterSpacing: '-0.02em',
                color: '#f0f0f0',
                margin: 0,
              }}
            >
              ScriptSketch
            </h1>
            <p style={{ fontSize: 12.5, color: '#a3a3a3', margin: '3px 0 0' }}>
              Vector thumbnail storyboarding from Fountain, Final Draft &amp; PDF screenplays.
            </p>
          </div>
        </div>

        {/* Two-column body: Left = Start / Open Actions + Cloud Storage, Right = Recent 5 Files */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 18,
          }}
        >
          {/* Left Column: Actions & Cloud Storage */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <button
              onClick={onOpenProject}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '11px 14px',
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                textAlign: 'left',
              }}
            >
              <FolderOpen size={18} color="#d4d4d4" />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#f4f4f7' }}>
                  Open Existing Project
                </div>
                <div style={{ fontSize: 11.5, color: '#999999' }}>
                  Resume a saved .sksk storyboard file
                </div>
              </div>
            </button>

            <button
              onClick={onImportScript}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '11px 14px',
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.05)',
                border: '1px solid rgba(255, 255, 255, 0.1)',
                textAlign: 'left',
              }}
            >
              <FilePlus size={18} color="#d4d4d4" />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#f4f4f7' }}>
                  Import Screenplay
                </div>
                <div style={{ fontSize: 11.5, color: '#999999' }}>
                  Start from .fountain, .fdx, or .pdf (with SEQ ####)
                </div>
              </div>
            </button>

            <button
              onClick={onStartSample}
              style={{
                width: '100%',
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '11px 14px',
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.12)',
                border: '1px solid rgba(255, 255, 255, 0.28)',
                textAlign: 'left',
              }}
            >
              <Sparkles size={18} color="#ffffff" />
              <div>
                <div style={{ fontSize: 13.5, fontWeight: 600, color: '#ffffff' }}>
                  Start with Sample Script
                </div>
                <div style={{ fontSize: 11.5, color: '#cccccc' }}>
                  Explore with &ldquo;The Windmill Keeper&rdquo;
                </div>
              </div>
            </button>

            {/* Cloud Storage Connectors (Google Drive & iCloud Drive) */}
            <div
              style={{
                marginTop: 6,
                padding: 12,
                borderRadius: 10,
                background: '#1a1a1a',
                border: '1px solid rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: '#cccccc',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Cloud size={13} /> Cloud Storage
                </span>
                {cloudConfig.provider !== 'none' && (
                  <span className="font-script" style={{ fontSize: 10, color: '#4ade80' }}>
                    {cloudConfig.provider === 'google-drive' ? 'Google Drive' : 'iCloud Drive'}
                  </span>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 7 }}>
                <button
                  className={`ss-btn ${
                    cloudConfig.provider === 'google-drive' ? 'ss-btn-active' : ''
                  }`}
                  style={{ justifyContent: 'center', padding: '7px 8px', fontSize: 11.5 }}
                  onClick={() =>
                    setConfiguringCloud((c) => (c === 'google-drive' ? null : 'google-drive'))
                  }
                >
                  {cloudConfig.googleConnected && <Check size={12} color="#4ade80" />}
                  Google Drive
                </button>
                <button
                  className={`ss-btn ${
                    cloudConfig.provider === 'icloud-drive' ? 'ss-btn-active' : ''
                  }`}
                  style={{ justifyContent: 'center', padding: '7px 8px', fontSize: 11.5 }}
                  onClick={() =>
                    setConfiguringCloud((c) => (c === 'icloud-drive' ? null : 'icloud-drive'))
                  }
                >
                  {cloudConfig.icloudConnected && <Check size={12} color="#4ade80" />}
                  iCloud Drive
                </button>
              </div>

              {/* Google Drive OAuth & Sync Folder Configuration */}
              {configuringCloud === 'google-drive' && (
                <div
                  style={{
                    marginTop: 4,
                    padding: 10,
                    borderRadius: 8,
                    background: '#222222',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 7,
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: '#efefef' }}>Google Drive API / Sync</strong>
                    <button
                      className="ss-btn"
                      style={{ padding: 2 }}
                      onClick={() => setConfiguringCloud(null)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <input
                    className="ss-input"
                    value={googleClientIdDraft}
                    onChange={(e) => setGoogleClientIdDraft(e.target.value)}
                    placeholder="Google OAuth Client ID (optional for web sign-in)"
                    style={{ fontSize: 11, padding: '4px 7px' }}
                  />
                  {cloudConfig.googleDriveFolder && (
                    <div
                      className="font-script"
                      style={{
                        fontSize: 10,
                        color: '#a3a3a3',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={cloudConfig.googleDriveFolder}
                    >
                      Folder: {cloudConfig.googleDriveFolder}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="ss-btn ss-btn-active"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                      onClick={handleGoogleSignIn}
                    >
                      <ExternalLink size={11} /> Sign In with Google
                    </button>
                    <button
                      className="ss-btn"
                      style={{ fontSize: 11 }}
                      onClick={() => handlePickCloudFolder('google-drive')}
                    >
                      Folder...
                    </button>
                  </div>
                </div>
              )}

              {/* iCloud Drive Sign-In & Sync Folder Configuration */}
              {configuringCloud === 'icloud-drive' && (
                <div
                  style={{
                    marginTop: 4,
                    padding: 10,
                    borderRadius: 8,
                    background: '#222222',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 7,
                    fontSize: 11,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <strong style={{ color: '#efefef' }}>iCloud Drive API / Sync</strong>
                    <button
                      className="ss-btn"
                      style={{ padding: 2 }}
                      onClick={() => setConfiguringCloud(null)}
                    >
                      <X size={12} />
                    </button>
                  </div>
                  <input
                    className="ss-input"
                    value={icloudAppleIdDraft}
                    onChange={(e) => setIcloudAppleIdDraft(e.target.value)}
                    placeholder="Apple ID email (optional)"
                    style={{ fontSize: 11, padding: '4px 7px' }}
                  />
                  {cloudConfig.icloudDriveFolder && (
                    <div
                      className="font-script"
                      style={{
                        fontSize: 10,
                        color: '#a3a3a3',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                      title={cloudConfig.icloudDriveFolder}
                    >
                      Folder: {cloudConfig.icloudDriveFolder}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      className="ss-btn ss-btn-active"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                      onClick={handleIcloudSignIn}
                    >
                      <ExternalLink size={11} /> Sign In to iCloud
                    </button>
                    <button
                      className="ss-btn"
                      style={{ fontSize: 11 }}
                      onClick={() => handlePickCloudFolder('icloud-drive')}
                    >
                      Folder...
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Right Column: Recent 5 Opened Files */}
          <div
            style={{
              background: '#1a1a1a',
              border: '1px solid rgba(255,255,255,0.08)',
              borderRadius: 10,
              padding: 14,
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 6,
                fontSize: 12,
                fontWeight: 700,
                color: '#d4d4d4',
                marginBottom: 2,
              }}
            >
              <Clock size={13} /> Recent Projects (Last 5)
            </div>

            {visibleRecents.length === 0 ? (
              <div
                style={{
                  flex: 1,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                  fontSize: 11.5,
                  color: '#7a7a7a',
                  padding: '24px 10px',
                }}
              >
                No recently opened .sksk files yet. Open or save a project and it will appear here.
              </div>
            ) : (
              visibleRecents.map((item) => (
                <button
                  key={item.filePath}
                  type="button"
                  onClick={() => onOpenRecentFile(item.filePath)}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '9px 11px',
                    borderRadius: 8,
                    background: '#242424',
                    border: '1px solid rgba(255,255,255,0.07)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 3,
                    cursor: 'pointer',
                  }}
                  title={item.filePath}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <span
                      style={{
                        fontSize: 12.5,
                        fontWeight: 600,
                        color: '#f0f0f0',
                        overflow: 'hidden',
                        textOverflow: 'ellipsis',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {item.name}
                    </span>
                    <span className="font-script" style={{ fontSize: 9.5, color: '#888888', flexShrink: 0 }}>
                      {new Date(item.lastOpenedAt).toLocaleDateString()}
                    </span>
                  </div>
                  <div
                    className="font-script"
                    style={{
                      fontSize: 10,
                      color: '#888888',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {item.filePath}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>

        <div
          className="font-script"
          style={{
            fontSize: 11,
            color: '#7a7a7a',
            textAlign: 'center',
          }}
        >
          Tip: Press Tab anytime to hide the UI &middot; Arrow keys step panels
        </div>
      </div>
    </div>
  );
};
