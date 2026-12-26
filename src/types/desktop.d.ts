export interface DesktopPathsInfo {
  isDesktop: boolean;
  dataDir: string;
  workspaceDir: string;
  configPath: string;
  userEnvPath: string;
  appVersion: string;
}

export interface DesktopDriveCandidate {
  folder: string;
  managementPath: string;
  score: number;
  source: string;
  hasSnapshot?: boolean;
}

export interface DesktopAPI {
  isDesktop: true;
  getPaths: () => Promise<DesktopPathsInfo>;
  detectDrive: () => Promise<{
    found: boolean;
    suggestedPath: string;
    matchedFolder: string;
    candidates: DesktopDriveCandidate[];
  }>;
  pickManagementFolder: () => Promise<{
    canceled: boolean;
    path: string;
    pickedFolder?: string;
  }>;
  saveWorkspaceDir: (nextDir: string) => Promise<{ ok: boolean; workspaceDir?: string }>;
  openFolder: (targetPath?: string) => Promise<{ ok: boolean; path: string }>;
}

declare global {
  interface Window {
    desktopAPI?: DesktopAPI;
  }
}

export {};
