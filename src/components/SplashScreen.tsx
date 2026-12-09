import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Clock,
  Cloud,
  Copy,
  ExternalLink,
  FilePlus,
  FolderOpen,
  LogOut,
  PenTool,
  Sparkles,
  Users,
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

export interface CollabSessionConfig {
  active: boolean;
  roomId: string;
  password: string;
  displayName: string;
  relayUrl?: string;
  isHostInitializer?: boolean;
}

interface SplashScreenProps {
  hasActiveProject?: boolean;
  activeProjectName?: string;
  onResumeCurrent?: () => void;
  recentFiles: RecentProjectEntry[];
  cloudConfig: CloudStorageConfig;
  onUpdateCloudConfig: (next: CloudStorageConfig) => void;
  collabConfig: CollabSessionConfig;
  collabPeerCount?: number;
  collabStatus?: 'connecting' | 'connected' | 'offline' | 'auth-error';
  collabStatusDetail?: string;
  onStartCollabSession: (displayName: string, password: string, relayUrl?: string) => void;
  onJoinCollabSession: (
    roomInput: string,
    password: string,
    displayName: string,
    relayUrl?: string
  ) => void;
  onLeaveCollabSession: () => void;
  onOpenRecentFile: (filePath: string) => void;
  onOpenProject: () => void;
  onImportScript: () => void;
  onStartSample: () => void;
}

export const SplashScreen: React.FC<SplashScreenProps> = ({
  hasActiveProject = false,
  activeProjectName,
  onResumeCurrent,
  recentFiles,
  cloudConfig,
  onUpdateCloudConfig,
  collabConfig,
  collabPeerCount = 0,
  collabStatus = 'offline',
  collabStatusDetail,
  onStartCollabSession,
  onJoinCollabSession,
  onLeaveCollabSession,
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
  const [collabNameDraft, setCollabNameDraft] = useState(collabConfig.displayName || 'Artist');
  const [collabJoinDraft, setCollabJoinDraft] = useState(collabConfig.roomId || '');
  const [collabPassDraft, setCollabPassDraft] = useState(collabConfig.password || '');
  const [collabRelayDraft, setCollabRelayDraft] = useState(collabConfig.relayUrl || '');
  const [copiedInvite, setCopiedInvite] = useState(false);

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
        {/* Header Emblem + Return to Current Project */}
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 14,
            flexWrap: 'wrap',
          }}
        >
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
                Vector thumbnail storyboarding, accounts &amp; simultaneous work.
              </p>
            </div>
          </div>

          {hasActiveProject && onResumeCurrent && (
            <button
              type="button"
              className="ss-btn ss-btn-active"
              onClick={onResumeCurrent}
              style={{ padding: '8px 13px', fontSize: 12, fontWeight: 600 }}
              title="Return to your currently open project"
            >
              <ArrowLeft size={14} /> Return to {activeProjectName || 'Project'}
            </button>
          )}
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
                  <Cloud size={13} /> Accounts &amp; Cloud Storage
                </span>
                {cloudConfig.provider !== 'none' && (
                  <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="font-script" style={{ fontSize: 10, color: '#4ade80' }}>
                      {cloudConfig.provider === 'google-drive' ? 'Google Drive' : 'iCloud Drive'}
                    </span>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ padding: '1px 5px', fontSize: 10, color: '#f87171' }}
                      onClick={() =>
                        onUpdateCloudConfig({
                          ...cloudConfig,
                          provider: 'none',
                          googleConnected: false,
                          googleAccessToken: undefined,
                          googleTokenExpiresAt: undefined,
                          icloudConnected: false,
                        })
                      }
                      title="Sign out / disconnect cloud account"
                    >
                      <LogOut size={10} /> Sign Out
                    </button>
                  </div>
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

          {/* Right Column: Recent 5 Opened Files + Simultaneous Work (Live Collaboration) */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    textAlign: 'center',
                    fontSize: 11.5,
                    color: '#7a7a7a',
                    padding: '16px 10px',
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
                      padding: '8px 10px',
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

            {/* Simultaneous Work (Live Collaboration Session) */}
            <div
              style={{
                background: '#1a1a1a',
                border: collabConfig.active
                  ? '1px solid rgba(74, 222, 128, 0.45)'
                  : '1px solid rgba(255,255,255,0.08)',
                borderRadius: 10,
                padding: 13,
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
                  fontSize: 12,
                  fontWeight: 700,
                  color: '#d4d4d4',
                }}
              >
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Users size={13} /> Simultaneous Work
                </span>
                {collabConfig.active && (
                  <span className="font-script" style={{ fontSize: 10, color: '#4ade80' }}>
                    LIVE &middot; {collabConfig.roomId} ({collabPeerCount + 1})
                  </span>
                )}
              </div>

              <input
                className="ss-input"
                placeholder="Your Name (e.g. Patrick)"
                value={collabNameDraft}
                onChange={(e) => setCollabNameDraft(e.target.value)}
                style={{ fontSize: 11, padding: '5px 8px' }}
              />

              {collabConfig.active ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      fontSize: 11,
                      color: '#a3a3a3',
                    }}
                  >
                    <span>
                      Code:{' '}
                      <strong className="font-script" style={{ color: '#f0f0f0' }}>
                        {collabConfig.roomId}
                      </strong>
                    </span>
                    <span>
                      Pass:{' '}
                      <strong className="font-script" style={{ color: '#fde047' }}>
                        {collabConfig.password}
                      </strong>
                    </span>
                  </div>
                  <div
                    style={{
                      fontSize: 10.5,
                      color:
                        collabStatus === 'auth-error'
                          ? '#f87171'
                          : collabStatus === 'offline'
                          ? '#fbbf24'
                          : '#9a9a9a',
                    }}
                  >
                    {collabStatusDetail ||
                      'Full copy saved locally on this device — offline edits merge automatically on reconnect.'}
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ss-btn ss-btn-active"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                      onClick={() => {
                        const base =
                          typeof window !== 'undefined'
                            ? `${window.location.origin}${window.location.pathname}`
                            : 'https://patricktosborne.github.io/ScriptSketch_repo/';
                        const link = `${base}?room=${encodeURIComponent(collabConfig.roomId)}`;
                        const msg = `ScriptSketch Live Session\nCode: ${collabConfig.roomId}\nPassword: ${collabConfig.password}\nLink: ${link}`;
                        navigator.clipboard?.writeText(msg).catch(() => {});
                        setCopiedInvite(true);
                        setTimeout(() => setCopiedInvite(false), 1800);
                      }}
                    >
                      {copiedInvite ? <Check size={12} /> : <Copy size={12} />}
                      {copiedInvite ? 'Copied Code & Password' : 'Copy Code & Password'}
                    </button>
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 11, color: '#f87171' }}
                      onClick={onLeaveCollabSession}
                    >
                      Leave
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <input
                    className="ss-input font-script"
                    placeholder="Room Password (leave blank to auto-generate)"
                    value={collabPassDraft}
                    onChange={(e) => setCollabPassDraft(e.target.value)}
                    style={{ fontSize: 11, padding: '5px 8px' }}
                  />
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="ss-btn ss-btn-active"
                      style={{ flex: 1, justifyContent: 'center', fontSize: 11 }}
                      onClick={() =>
                        onStartCollabSession(
                          collabNameDraft.trim() || 'Artist',
                          collabPassDraft.trim(),
                          collabRelayDraft.trim() || undefined
                        )
                      }
                    >
                      <Users size={12} /> Start Live Session
                    </button>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <input
                      className="ss-input font-script"
                      placeholder="Room Code or Invite Link..."
                      value={collabJoinDraft}
                      onChange={(e) => setCollabJoinDraft(e.target.value)}
                      style={{ flex: 1, fontSize: 11, padding: '4px 7px' }}
                    />
                    <button
                      type="button"
                      className="ss-btn"
                      style={{ fontSize: 11 }}
                      disabled={!collabJoinDraft.trim() || !collabPassDraft.trim()}
                      onClick={() =>
                        onJoinCollabSession(
                          collabJoinDraft.trim(),
                          collabPassDraft.trim(),
                          collabNameDraft.trim() || 'Artist',
                          collabRelayDraft.trim() || undefined
                        )
                      }
                      title="Enter Room Code and Password above to join"
                    >
                      Join
                    </button>
                  </div>
                  <input
                    className="ss-input"
                    placeholder="Optional Relay WebSocket URL (wss://... for remote)"
                    value={collabRelayDraft}
                    onChange={(e) => setCollabRelayDraft(e.target.value)}
                    style={{ fontSize: 10.5, padding: '4px 7px', color: '#a3a3a3' }}
                  />
                  <div style={{ fontSize: 10, color: '#7a7a7a' }}>
                    End-to-end encrypted with your password. Both artists keep a local copy &amp; offline edits merge automatically.
                  </div>
                </>
              )}
            </div>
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
