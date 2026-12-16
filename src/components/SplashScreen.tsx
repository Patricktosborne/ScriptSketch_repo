import React, { useCallback, useEffect, useState } from 'react';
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
  RefreshCw,
  Sparkles,
  Upload,
  Users,
} from 'lucide-react';
import {
  DriveSkskFile,
  fetchGoogleUserProfile,
  LinkedDriveFile,
  listDriveSkskFiles,
} from '../cloud/googleDriveSync';
import { requestGoogleTokenViaGis } from '../cloud/localSessionStore';

export const DEFAULT_GOOGLE_CLIENT_ID =
  '721567483041-4fg9f7ti496mku54a8cgnok1vvggbf4l.apps.googleusercontent.com';

export interface RecentProjectEntry {
  name: string;
  filePath: string;
  lastOpenedAt: string;
}

export interface CloudStorageConfig {
  provider: 'none' | 'google-drive';
  googleDriveFolder?: string;
  googleClientId?: string;
  googleAccessToken?: string;
  googleTokenExpiresAt?: number;
  googleAccountEmail?: string;
  googleAccountName?: string;
  googleConnected?: boolean;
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
  linkedDriveFile?: LinkedDriveFile | null;
  onOpenDriveFile: (file: DriveSkskFile) => void;
  onSaveCurrentToDrive: () => void;
  onCreateDriveProject: (projectName: string, useSample: boolean) => Promise<void> | void;
  isSyncingDrive?: boolean;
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
  linkedDriveFile,
  onOpenDriveFile,
  onSaveCurrentToDrive,
  onCreateDriveProject,
  isSyncingDrive = false,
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
  const [driveFiles, setDriveFiles] = useState<DriveSkskFile[]>([]);
  const [loadingDriveFiles, setLoadingDriveFiles] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [newDriveProjectName, setNewDriveProjectName] = useState(
    activeProjectName || 'The Windmill Keeper'
  );
  const [showLiveSyncPanel, setShowLiveSyncPanel] = useState(Boolean(collabConfig.active));

  const [collabNameDraft, setCollabNameDraft] = useState(
    collabConfig.displayName || cloudConfig.googleAccountName || 'Artist'
  );
  const [collabJoinDraft, setCollabJoinDraft] = useState(collabConfig.roomId || '');
  const [collabPassDraft, setCollabPassDraft] = useState(collabConfig.password || '');
  const [collabRelayDraft, setCollabRelayDraft] = useState(collabConfig.relayUrl || '');
  const [copiedInvite, setCopiedInvite] = useState(false);

  const tokenValid =
    Boolean(cloudConfig.googleAccessToken) &&
    (!cloudConfig.googleTokenExpiresAt || Date.now() < cloudConfig.googleTokenExpiresAt - 30000);

  // Capture Google OAuth #access_token=... callback automatically, fetch account email, and remember across launches!
  useEffect(() => {
    if (typeof window === 'undefined' || !window.location.hash) return;
    const params = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    const token = params.get('access_token');
    if (token) {
      const expiresIn = Number(params.get('expires_in') || 3600);
      const baseNext: CloudStorageConfig = {
        ...cloudConfig,
        provider: 'google-drive',
        googleAccessToken: token,
        googleTokenExpiresAt: Date.now() + expiresIn * 1000,
        googleConnected: true,
      };
      onUpdateCloudConfig(baseNext);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);

      fetchGoogleUserProfile(token)
        .then((profile) => {
          if (profile) {
            onUpdateCloudConfig({
              ...baseNext,
              googleAccountEmail: profile.email,
              googleAccountName: profile.name,
            });
            if (profile.name) setCollabNameDraft(profile.name);
          }
        })
        .catch(() => {});
    }
  }, []);

  // Also capture Google OAuth token sent back from Electron's loopback callback server (127.0.0.1:48291)
  useEffect(() => {
    if (!window.scriptSketchAPI?.onOAuthToken) return;
    return window.scriptSketchAPI.onOAuthToken(({ accessToken, expiresIn }) => {
      const baseNext: CloudStorageConfig = {
        ...cloudConfig,
        provider: 'google-drive',
        googleAccessToken: accessToken,
        googleTokenExpiresAt: Date.now() + (expiresIn || 3600) * 1000,
        googleConnected: true,
      };
      onUpdateCloudConfig(baseNext);
      fetchGoogleUserProfile(accessToken)
        .then((profile) => {
          if (profile) {
            onUpdateCloudConfig({
              ...baseNext,
              googleAccountEmail: profile.email,
              googleAccountName: profile.name,
            });
            if (profile.name) setCollabNameDraft(profile.name);
          }
        })
        .catch(() => {});
    });
  }, [cloudConfig, onUpdateCloudConfig]);

  // Auto-detect local Google Drive folder on Desktop (Electron)
  useEffect(() => {
    if (!window.scriptSketchAPI?.cloudDetectFolders) return;
    window.scriptSketchAPI
      .cloudDetectFolders()
      .then((detected) => {
        if (!detected) return;
        if (!cloudConfig.googleDriveFolder && detected.googleDrive) {
          onUpdateCloudConfig({
            ...cloudConfig,
            googleDriveFolder: detected.googleDrive,
          });
        }
      })
      .catch(() => {});
  }, []);

  const refreshDriveFiles = useCallback(async () => {
    if (!cloudConfig.googleAccessToken || !tokenValid) return;
    setLoadingDriveFiles(true);
    setDriveError(null);
    try {
      const files = await listDriveSkskFiles(cloudConfig.googleAccessToken);
      setDriveFiles(files);
    } catch (err: any) {
      setDriveError(err?.message || 'Could not list Google Drive files');
    } finally {
      setLoadingDriveFiles(false);
    }
  }, [cloudConfig.googleAccessToken, tokenValid]);

  useEffect(() => {
    if (tokenValid) {
      refreshDriveFiles();
    } else {
      setDriveFiles([]);
    }
  }, [tokenValid, refreshDriveFiles]);

  const handleGoogleSignIn = async () => {
    const clientId = cloudConfig.googleClientId?.trim() || DEFAULT_GOOGLE_CLIENT_ID;

    // On web / iPad, try in-page Google Identity Services (GIS) first so we stay in the open project without a page reload!
    if (!window.scriptSketchAPI?.cloudOpenAuth) {
      const gisRes = await requestGoogleTokenViaGis({
        clientId,
        hintEmail: cloudConfig.googleAccountEmail,
        prompt: cloudConfig.googleAccountEmail ? '' : 'select_account',
        timeoutMs: 25000,
      });
      if (gisRes?.accessToken) {
        const baseNext: CloudStorageConfig = {
          ...cloudConfig,
          provider: 'google-drive',
          googleClientId: clientId,
          googleAccessToken: gisRes.accessToken,
          googleTokenExpiresAt: Date.now() + gisRes.expiresIn * 1000,
          googleConnected: true,
        };
        onUpdateCloudConfig(baseNext);
        fetchGoogleUserProfile(gisRes.accessToken)
          .then((profile) => {
            if (profile) {
              onUpdateCloudConfig({
                ...baseNext,
                googleAccountEmail: profile.email,
                googleAccountName: profile.name,
              });
              if (profile.name) setCollabNameDraft(profile.name);
            }
          })
          .catch(() => {});
        return;
      }
    }

    const rawPath = window.location.pathname.replace(/index\.html$/i, '');
    const normalizedPath = rawPath.endsWith('/') ? rawPath : `${rawPath}/`;
    const redirectUri = window.scriptSketchAPI?.isElectron
      ? 'http://127.0.0.1:48291/oauth/callback'
      : `${window.location.origin}${normalizedPath}`;

    const scope = 'https://www.googleapis.com/auth/drive email profile';
    const hintParam = cloudConfig.googleAccountEmail
      ? `&login_hint=${encodeURIComponent(cloudConfig.googleAccountEmail)}`
      : '&prompt=select_account';
    const authUrl =
      `https://accounts.google.com/o/oauth2/v2/auth?client_id=${encodeURIComponent(clientId)}` +
      `&redirect_uri=${encodeURIComponent(redirectUri)}` +
      `&response_type=token` +
      hintParam +
      `&scope=${encodeURIComponent(scope)}`;

    onUpdateCloudConfig({
      ...cloudConfig,
      provider: 'google-drive',
      googleClientId: clientId,
    });

    if (window.scriptSketchAPI?.cloudOpenAuth) {
      await window.scriptSketchAPI.cloudOpenAuth(authUrl);
    } else {
      window.location.href = authUrl;
    }
  };

  const handlePickLocalDriveFolder = async () => {
    if (!window.scriptSketchAPI?.cloudPickFolder) return;
    const folder = await window.scriptSketchAPI.cloudPickFolder('google-drive');
    if (!folder) return;
    onUpdateCloudConfig({
      ...cloudConfig,
      provider: 'google-drive',
      googleDriveFolder: folder,
      googleConnected: true,
    });
  };

  const handleGoogleSignOut = () => {
    onUpdateCloudConfig({
      ...cloudConfig,
      provider: 'none',
      googleAccessToken: undefined,
      googleTokenExpiresAt: undefined,
      googleAccountEmail: undefined,
      googleAccountName: undefined,
      googleConnected: false,
    });
    setDriveFiles([]);
    setDriveError(null);
  };

  // Close overlay dialog on Escape when a project is already loaded underneath
  useEffect(() => {
    if (!hasActiveProject || !onResumeCurrent) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onResumeCurrent();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [hasActiveProject, onResumeCurrent]);

  const visibleRecents = recentFiles.slice(0, 5);

  return (
    <div
      onClick={(e) => {
        if (hasActiveProject && onResumeCurrent && e.target === e.currentTarget) {
          onResumeCurrent();
        }
      }}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 100,
        background: hasActiveProject
          ? 'rgba(10, 10, 10, 0.58)'
          : 'radial-gradient(circle at 50% 35%, #242424 0%, #141414 70%)',
        backdropFilter: hasActiveProject ? 'blur(5px)' : undefined,
        WebkitBackdropFilter: hasActiveProject ? 'blur(5px)' : undefined,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 'calc(20px + var(--ss-safe-top)) 20px calc(20px + var(--ss-safe-bottom))',
        overflowY: 'auto',
      }}
    >
      <div
        className="ss-panel-bar"
        onClick={(e) => e.stopPropagation()}
        style={{
          width: 'min(840px, 100%)',
          borderRadius: 16,
          padding: '24px 26px 20px',
          boxShadow: '0 24px 70px rgba(0, 0, 0, 0.78)',
          border: '1px solid rgba(255, 255, 255, 0.14)',
          display: 'flex',
          flexDirection: 'column',
          gap: 18,
          maxHeight: 'calc(100vh - 36px - var(--ss-safe-top) - var(--ss-safe-bottom))',
          overflowY: 'auto',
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
                width: 46,
                height: 46,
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
              <PenTool size={21} />
            </div>
            <div>
              <h1
                style={{
                  fontSize: 21,
                  fontWeight: 700,
                  letterSpacing: '-0.02em',
                  color: '#f0f0f0',
                  margin: 0,
                }}
              >
                ScriptSketch
              </h1>
              <p style={{ fontSize: 12, color: '#a3a3a3', margin: '2px 0 0' }}>
                Vector storyboarding with shared Google Drive sync &amp; automatic _backups.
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

        {/* Google Drive Account Prompt Banner (asks which Google Drive to log in to right on Splash!) */}
        <div
          style={{
            padding: '12px 14px',
            borderRadius: 10,
            background: '#1a1a1a',
            border: tokenValid
              ? '1px solid rgba(74, 222, 128, 0.35)'
              : '1px solid rgba(255, 255, 255, 0.12)',
            display: 'flex',
            flexDirection: 'column',
            gap: 10,
          }}
        >
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              flexWrap: 'wrap',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
              <Cloud size={16} color={tokenValid ? '#4ade80' : '#d4d4d4'} />
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, color: '#f0f0f0' }}>
                  {tokenValid
                    ? `Google Drive: ${cloudConfig.googleAccountEmail || 'Signed In'}`
                    : 'Choose a Google Drive Account to Sign In'}
                </div>
                <div style={{ fontSize: 11, color: '#999999' }}>
                  {tokenValid
                    ? 'Open a shared .sksk file below — latest stays in place, backups save in _backups/, edits merge safely.'
                    : 'Sign in to open shared .sksk boards with collaborators and auto-save backups to _backups/.'}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className={`ss-btn ${tokenValid ? '' : 'ss-btn-active'}`}
                style={{ fontSize: 11.5, padding: '6px 10px' }}
                onClick={handleGoogleSignIn}
              >
                <ExternalLink size={12} /> {tokenValid ? 'Switch Account' : 'Sign In with Google'}
              </button>
              {window.scriptSketchAPI?.cloudPickFolder && (
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 11, padding: '6px 8px' }}
                  onClick={handlePickLocalDriveFolder}
                  title={cloudConfig.googleDriveFolder || 'Pick local Google Drive desktop folder'}
                >
                  Local Folder
                </button>
              )}
              {(tokenValid || cloudConfig.googleConnected) && (
                <button
                  type="button"
                  className="ss-btn"
                  style={{ fontSize: 11, padding: '6px 8px', color: '#f87171' }}
                  onClick={handleGoogleSignOut}
                  title="Sign out of Google Drive"
                >
                  <LogOut size={12} /> Sign Out
                </button>
              )}
            </div>
          </div>

          {driveError && (
            <div style={{ fontSize: 11, color: '#f87171' }}>{driveError}</div>
          )}

          {/* Shared & My Drive .sksk File Browser */}
          {tokenValid && (
            <div
              style={{
                background: '#161616',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: 8,
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 7,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 8,
                }}
              >
                <span style={{ fontSize: 11.5, fontWeight: 700, color: '#d4d4d4' }}>
                  Shared &amp; My Drive Storyboards (.sksk)
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  {hasActiveProject && (
                    <button
                      type="button"
                      className="ss-btn ss-btn-active"
                      style={{ fontSize: 10.5, padding: '3px 8px' }}
                      onClick={onSaveCurrentToDrive}
                      title="Upload & link your current project to Google Drive so others can share it"
                    >
                      <Upload size={11} /> Save Current to Drive
                    </button>
                  )}
                  <button
                    type="button"
                    className="ss-btn"
                    style={{ fontSize: 10.5, padding: '3px 7px' }}
                    onClick={refreshDriveFiles}
                    disabled={loadingDriveFiles}
                  >
                    <RefreshCw size={11} /> {loadingDriveFiles ? 'Loading...' : 'Refresh'}
                  </button>
                </div>
              </div>

              {/* Create a new project in Google Drive (ScriptSketch/<ProjectName>/<file>.sksk) */}
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  flexWrap: 'wrap',
                  padding: '7px 8px',
                  borderRadius: 7,
                  background: '#1e1e1e',
                  border: '1px solid rgba(255,255,255,0.08)',
                }}
              >
                <input
                  className="ss-input"
                  value={newDriveProjectName}
                  onChange={(e) => setNewDriveProjectName(e.target.value)}
                  placeholder="Project name (e.g. The Windmill Keeper)"
                  style={{ flex: 1, minWidth: 160, fontSize: 11, padding: '4px 8px' }}
                />
                <button
                  type="button"
                  className="ss-btn ss-btn-active"
                  style={{ fontSize: 11, padding: '5px 10px', fontWeight: 600 }}
                  disabled={isSyncingDrive}
                  onClick={async () => {
                    await onCreateDriveProject(
                      newDriveProjectName.trim() || 'The Windmill Keeper',
                      !hasActiveProject
                    );
                    refreshDriveFiles();
                  }}
                  title="Creates ScriptSketch/<ProjectName>/ in Google Drive and saves the .sksk file + _backups/ there"
                >
                  <FilePlus size={12} />{' '}
                  {isSyncingDrive ? 'Creating...' : 'Create File in GDrive'}
                </button>
              </div>

              {driveFiles.length === 0 ? (
                <div
                  style={{
                    padding: '10px 10px',
                    borderRadius: 7,
                    background: 'rgba(74, 222, 128, 0.08)',
                    border: '1px solid rgba(74, 222, 128, 0.28)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ fontSize: 11.5, color: '#e5e5e5', lineHeight: 1.4 }}>
                    {loadingDriveFiles
                      ? 'Scanning Google Drive for .sksk files...'
                      : 'Ready to set up Google Drive! Create a ScriptSketch folder with a subfolder for the sample project ("The Windmill Keeper") and save it there?'}
                  </div>
                  {!loadingDriveFiles && (
                    <button
                      type="button"
                      className="ss-btn ss-btn-active"
                      style={{ alignSelf: 'flex-start', fontSize: 11.5, padding: '6px 12px', fontWeight: 600 }}
                      disabled={isSyncingDrive}
                      onClick={async () => {
                        await onCreateDriveProject('The Windmill Keeper', true);
                        refreshDriveFiles();
                      }}
                    >
                      <Sparkles size={12} />{' '}
                      {isSyncingDrive
                        ? 'Creating Folder & Saving...'
                        : 'Create ScriptSketch Folder & Save Sample to GDrive'}
                    </button>
                  )}
                </div>
              ) : (
                <div
                  style={{
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 5,
                    maxHeight: 160,
                    overflowY: 'auto',
                  }}
                >
                  {driveFiles.map((file) => {
                    const isLinked = linkedDriveFile?.fileId === file.id;
                    const lastBy =
                      file.lastModifyingUser?.displayName ||
                      file.lastModifyingUser?.emailAddress ||
                      '';
                    return (
                      <button
                        key={file.id}
                        type="button"
                        onClick={() => onOpenDriveFile(file)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '7px 10px',
                          borderRadius: 7,
                          background: isLinked ? 'rgba(74, 222, 128, 0.12)' : '#232323',
                          border: isLinked
                            ? '1px solid rgba(74, 222, 128, 0.45)'
                            : '1px solid rgba(255,255,255,0.07)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ minWidth: 0 }}>
                          <div
                            style={{
                              fontSize: 12,
                              fontWeight: 600,
                              color: '#f0f0f0',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 6,
                            }}
                          >
                            <span
                              style={{
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {file.name}
                            </span>
                            {file.shared && (
                              <span
                                className="font-script"
                                style={{
                                  fontSize: 9,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                  background: 'rgba(56, 189, 248, 0.16)',
                                  color: '#38bdf8',
                                  flexShrink: 0,
                                }}
                              >
                                SHARED
                              </span>
                            )}
                            {isLinked && (
                              <span
                                className="font-script"
                                style={{ fontSize: 9, color: '#4ade80', flexShrink: 0 }}
                              >
                                OPEN
                              </span>
                            )}
                          </div>
                          <div className="font-script" style={{ fontSize: 9.5, color: '#8a8a8a' }}>
                            {lastBy ? `Last saved by ${lastBy}` : 'Google Drive'}
                            {file.modifiedTime
                              ? ` · ${new Date(file.modifiedTime).toLocaleString()}`
                              : ''}
                          </div>
                        </div>
                        <span style={{ fontSize: 10.5, color: '#d4d4d4', flexShrink: 0 }}>
                          Open &rarr;
                        </span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {/* Two-column body: Left = Local Open/Import/Sample, Right = Recent Files + Live Room */}
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: 16,
          }}
        >
          {/* Left Column: Local Project Actions */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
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
                  Open Local Project (.sksk)
                </div>
                <div style={{ fontSize: 11.5, color: '#999999' }}>
                  Open or merge a storyboard from this device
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

            {/* Recent 5 Opened Local Files */}
            <div
              style={{
                background: '#1a1a1a',
                border: '1px solid rgba(255,255,255,0.08)',
                borderRadius: 10,
                padding: 12,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                marginTop: 2,
              }}
            >
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: 6,
                  fontSize: 11.5,
                  fontWeight: 700,
                  color: '#d4d4d4',
                }}
              >
                <Clock size={12} /> Recent Local Projects (Last 5)
              </div>

              {visibleRecents.length === 0 ? (
                <div style={{ fontSize: 11, color: '#7a7a7a', padding: '8px 2px' }}>
                  No recent local .sksk files yet.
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
                      padding: '6px 9px',
                      borderRadius: 7,
                      background: '#242424',
                      border: '1px solid rgba(255,255,255,0.06)',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      cursor: 'pointer',
                    }}
                    title={item.filePath}
                  >
                    <span
                      style={{
                        fontSize: 11.5,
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
                  </button>
                ))
              )}
            </div>
          </div>

          {/* Right Column: Recent Local Projects + Hidden-by-default Live Synchronous Mode */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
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
                gap: 9,
              }}
            >
              {!showLiveSyncPanel && !collabConfig.active ? (
                <button
                  type="button"
                  className="ss-btn"
                  style={{
                    width: '100%',
                    justifyContent: 'center',
                    padding: '9px 12px',
                    fontSize: 12,
                    fontWeight: 600,
                  }}
                  onClick={() => setShowLiveSyncPanel(true)}
                >
                  <Users size={13} /> Start Live Synchronous Mode
                </button>
              ) : (
                <>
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
                      <Users size={13} /> Live Synchronous Mode
                    </span>
                    {collabConfig.active ? (
                      <span className="font-script" style={{ fontSize: 10, color: '#4ade80' }}>
                        LIVE &middot; {collabConfig.roomId} ({collabPeerCount + 1})
                      </span>
                    ) : (
                      <button
                        type="button"
                        className="ss-btn"
                        style={{ padding: '1px 6px', fontSize: 10 }}
                        onClick={() => setShowLiveSyncPanel(false)}
                      >
                        Hide
                      </button>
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
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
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
                          'Full copy saved locally — offline edits merge automatically on reconnect.'}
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
                      <button
                        type="button"
                        className="ss-btn ss-btn-active"
                        style={{ width: '100%', justifyContent: 'center', fontSize: 11 }}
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
                        >
                          Join
                        </button>
                      </div>
                      <input
                        className="ss-input"
                        placeholder="Optional Relay WebSocket URL (wss://...)"
                        value={collabRelayDraft}
                        onChange={(e) => setCollabRelayDraft(e.target.value)}
                        style={{ fontSize: 10.5, padding: '4px 7px', color: '#a3a3a3' }}
                      />
                    </>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
