export type Priority = 'High' | 'Medium' | 'Low';
export type ProjectStatus = 'active' | 'on_hold' | 'completed';
export type TaskStatus = 'pending' | 'in_progress' | 'completed';
export type CaseStatus = 'ongoing' | 'stayed' | 'disposed';
export type RepresentedSide = 'badi' | 'bibadi' | 'both';
export type CompanyType = 'limited' | 'proprietorship';
export type PaperTarget = 'A4' | 'Legal' | 'Original';
export type OptimizationMode =
  | 'print_safe_crisp'
  | 'balanced_compact'
  | 'high_compression'
  | 'none_fallback';

export interface AppSettings {
  workspaceDir: string;
  excludeSaturday: boolean;
  confirmPdfOptimization: boolean;
  defaultPaperTarget: PaperTarget;
  defaultOptimizationMode: Exclude<OptimizationMode, 'none_fallback'>;
  languageDefault: 'en' | 'bn';
  defaultPriority: Priority;
  autoTransferOnHandover: boolean;
  showContactsInReport: boolean;
  showHearingSuggestions: boolean;
  autoCleanSpelling: boolean;
  nbrPersonalTaxMonthDay: string;
  lastSnapshotAt: string | null;
  lastSnapshotPath: string | null;
  lastSnapshotStatus: string | null;
}
