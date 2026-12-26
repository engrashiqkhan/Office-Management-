import express from 'express';
import fs from 'fs';
import path from 'path';
import multer from 'multer';
import ExcelJS from 'exceljs';
import {
  changeMasterPassword,
  isEnvMasterPasswordConfigured,
  isMasterPasswordConfigured,
  issueUnlockToken,
  logAudit,
  setupInitialMasterPassword,
  verifyMasterPassword,
  verifyProtectedRequest,
} from './server/auth.ts';
import {
  createDriveSnapshot,
  DATA_DIR,
  db,
  DB_FILE_PATH,
  findBestWorkspaceSnapshot,
  generateAutoCode,
  getLastAutoRestoreInfo,
  getSettings,
  initDatabase,
  inspectSnapshotFile,
  isLocalDatabaseEmpty,
  restoreFromSqliteSnapshot,
  saveDocumentSuggestion,
  saveLegalSuggestion,
  updateSetting,
  verifyWorkspaceDocuments,
} from './server/db.ts';
import {
  auditSolarFeasibilityWithAi,
  categorizeProjectWithAi,
  draftEmailWithAi,
  draftLegalOrComplianceDocWithAi,
  explainBdLawSectionWithAi,
  extractDeskSitesFromDocumentWithAi,
  extractDocumentMetadataWithAi,
  extractSolarSurveyFromImageWithAi,
  extractSolarSurveysBatchWithAi,
  generateSolarLayoutAdviceWithAi,
  generateDailyBriefWithAi,
  polishReportWithAi,
} from './server/aiService.ts';
import {
  BD_STATUTORY_SECTIONS,
  LAWFUL_CASE_PREFIXES,
  LAWFUL_COURT_FORUMS,
  parseLegalSectionsJson,
  resolveSectionMeanings,
  searchStatutorySections,
  type LegalSectionItem,
} from './src/data/bdLawsSections.ts';
import { analyzeUploadedFile, optimizeDocumentBuffer, type PdfColorMode } from './server/pdfOptimizer.ts';
import {
  generateCourtCaseDocxReport,
  generateCourtCasePdfReport,
  generateProjectDocxReport,
  generateProjectPdfReport,
} from './server/reportGenerator.ts';
import {
  generateSolarBuildingSurveyPdf,
  generateSolarExcelWorkbook,
  generateSolarFeasibilityDocx,
  generateSolarFeasibilityPdf,
  generateSolarImportTemplateExcel,
  generateSolarSiteAllSurveysPdf,
  generateSolarSiteFormPdf,
} from './server/solarReports.ts';
import {
  addReportLearningMemoryItem,
  applyAiReportCorrection,
  auditAndLearnFromFinalReport,
  buildBaselineReportSections,
  defaultTechnicalReportConfig,
  deleteReportLearningMemoryItem,
  generateTechnicalReportWithAi,
  getReportLearningMemory,
  getSavedReportDraft,
  normalizeReportConfig,
  normalizeReportSections,
  saveReportDraft,
} from './server/solarReportAi.ts';
import { generateSolarBoqExcel } from './server/solarBoq.ts';
import { buildZipBuffer, type ZipEntry } from './server/zipBuilder.ts';
import {
  checkAndUpdateSolarPolicyOnline,
  getActiveSolarPolicy,
  scheduleDailyPolicyAutoCheck,
  updateSolarPolicyManual,
} from './server/policyUpdater.ts';
import { registerSolarQuotationRoutes } from './server/solarQuotationRoutes.ts';
import { getActiveSolarTaxSro, scheduleDailyTaxSroAutoCheck } from './server/solarTaxSroUpdater.ts';
import {
  buildSolarOcrPreviewPayload,
  commitSolarExcelRows,
  parseSolarExcelPreview,
} from './server/solarExcelImport.ts';
import {
  generateDeskDashboardPdf,
  generateDeskTemplateExcel,
  generateDeskWorkbookExcel,
  parseDeskExcelUpload,
} from './server/deskFeasibilityReports.ts';
import {
  DEFAULT_DESK_ASSUMPTIONS,
  defaultTrackStages,
  hasStageCompletionProof,
  normalizeDeskAssumptions,
  parseDeskProjectStages,
  parsePpaBatches,
  type DeskFeasibilityRowRaw,
  type PpaBatch,
  type SolarTrackKey,
  type TrackGateState,
} from './src/lib/deskFeasibility.ts';
import {
  aggregateSolarProject,
  calcBlockPanels,
  calcSumArea,
  parseContacts,
  parseElectricalInfo,
  parsePanelConfig,
  parseRevisionHistory,
  parseRoofBlocks,
  parseSolarAssumptions,
  parseSolarStages,
  parseSurveyorTeam,
  resolveEffectivePanelConfig,
} from './src/lib/solarCalculations.ts';
import {
  computeMultiBuildingVisitSummary,
  getEffectiveUsableSqft,
  parseVisitFormStructured,
  serializeVisitFormStructured,
} from './src/lib/projectForms.ts';
import type { OptimizationMode, PaperTarget, Priority } from './server/types.ts';
import { cleanReportText, formatDateDMY, formatHumanDate, getNextWorkingDay, type HolidayRecord } from './server/workingDays.ts';
import {
  atomicWriteFile,
  deriveCompanyInitials,
  deriveProjectShortCode,
  detectGoogleDriveManagementDir,
  ensureWorkspaceStructure,
  extractThanaGrSuggestion,
  getLanAccessUrls,
  listDriveSnapshots,
  resolveSafeWorkspacePath,
  sanitizeFolderSegment,
  WORKSPACE_SUBDIRS,
} from './server/workspace.ts';

initDatabase();

function syncSolarProjectMetrics(projectId: number) {
  if (!Number.isFinite(projectId) || projectId <= 0) return;
  const proj = db
    .prepare('SELECT id, category, solar_type, solar_assumptions_json FROM projects WHERE id = ?')
    .get(projectId) as { id: number; category?: string; solar_type?: string; solar_assumptions_json?: string } | undefined;
  if (!proj) return;
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const progressRows = db
    .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
    .all(projectId) as any[];
  const now = new Date().toISOString();
  if (sites.length === 0 && buildings.length === 0) {
    db.prepare(
      `UPDATE projects SET site_count = 0, solar_dc_kwp = 0, solar_ac_kw = 0, solar_panel_count = 0, solar_area_sqft = 0, solar_building_count = 0, updated_at = ? WHERE id = ?`
    ).run(now, projectId);
    return;
  }
  const summary = aggregateSolarProject(sites, buildings, progressRows, proj.solar_assumptions_json, proj.solar_type);
  db.prepare(
    `UPDATE projects SET
      has_multiple_sites = CASE WHEN ? > 0 THEN 1 ELSE has_multiple_sites END,
      site_count = ?,
      solar_dc_kwp = ?,
      solar_ac_kw = ?,
      solar_panel_count = ?,
      solar_area_sqft = ?,
      solar_building_count = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    sites.length,
    sites.length,
    Number(summary.totalDcKwp || 0),
    Number(summary.totalAcKw || 0),
    Number(summary.totalPanels || 0),
    Number(summary.totalUsableAreaSqft || 0),
    Number(summary.totalBuildings || 0),
    now,
    projectId
  );

  // Auto-merge every site's building surveys into project_sites (GPS/contacts) & solar_site_progress (Stage 1 + auto DC/AC)
  const upsertSiteProgressStmt = db.prepare(
    `INSERT INTO solar_site_progress (project_id, site_id, stages_json, verified_dc_kwp, verified_ac_kw, capacity_manual_override, maintenance_logs_json, updated_at)
     VALUES (?, ?, ?, ?, ?, 0, '[]', ?)
     ON CONFLICT(site_id) DO UPDATE SET
       stages_json = excluded.stages_json,
       verified_dc_kwp = excluded.verified_dc_kwp,
       verified_ac_kw = CASE WHEN solar_site_progress.capacity_manual_override = 1 THEN solar_site_progress.verified_ac_kw ELSE excluded.verified_ac_kw END,
       updated_at = excluded.updated_at`
  );
  const backfillSiteStmt = db.prepare(
    `UPDATE project_sites SET
       gps_coords = CASE WHEN COALESCE(TRIM(gps_coords), '') = '' THEN ? ELSE gps_coords END,
       contact_person = CASE WHEN COALESCE(TRIM(contact_person), '') = '' THEN ? ELSE contact_person END,
       contact_number = CASE WHEN COALESCE(TRIM(contact_number), '') = '' THEN ? ELSE contact_number END,
       contacts_json = CASE WHEN COALESCE(TRIM(contacts_json), '') IN ('', '[]') THEN ? ELSE contacts_json END
     WHERE id = ?`
  );
  for (const s of summary.sites) {
    if (s.buildings.length === 0) continue;
    // Backfill blank site GPS & contacts from building surveys
    const primaryContact = s.contacts[0];
    backfillSiteStmt.run(
      s.mergedGps || '',
      primaryContact?.name || '',
      primaryContact?.mobile || '',
      JSON.stringify(s.contacts || []),
      s.site.id
    );
    // Persist auto-merged Stage 1 + auto DC/AC capacity (never overwrites manual override when flag=1)
    const isManual = s.progress?.capacity_manual_override === 1;
    const autoDc = s.dcKwp;
    const autoAc = s.acKw;
    const needsSync =
      !s.progress ||
      s.autoMergedStage1 ||
      (!isManual && (s.progress.verified_dc_kwp !== autoDc || s.progress.verified_ac_kw !== autoAc)) ||
      (isManual && s.progress.verified_dc_kwp !== autoDc);
    if (needsSync) {
      upsertSiteProgressStmt.run(
        projectId,
        s.site.id,
        JSON.stringify(s.stages),
        autoDc,
        autoAc,
        now
      );
    }
  }
}

// One-time startup backfill so existing Solar projects always reflect live unified DC/AC metrics
try {
  const existingSolarProjectIds = db
    .prepare(
      `SELECT DISTINCT id FROM projects
       WHERE id IN (SELECT project_id FROM solar_buildings)
          OR id IN (SELECT project_id FROM project_sites)
          OR LOWER(COALESCE(category, '')) LIKE '%solar%'`
    )
    .all() as Array<{ id: number }>;
  for (const row of existingSolarProjectIds) {
    syncSolarProjectMetrics(Number(row.id));
  }
} catch (err) {
  console.warn('Solar metrics startup backfill skipped:', err);
}

// One-time startup backfill so existing company compliance slots map cleanly to Bangladesh statutory tabs
try {
  const activeFyEnd = new Date().getMonth() >= 6 ? new Date().getFullYear() + 1 : new Date().getFullYear();
  const activeFyLabel = `FY ${activeFyEnd - 1}-${String(activeFyEnd).slice(-2)}`;
  const tlStart = `${activeFyEnd - 1}-07-01`;
  const tlDeadline = `${activeFyEnd - 1}-09-30`;
  const monthLabel = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`;

  const oldSlots = db
    .prepare(
      `SELECT id, slot_key, title, due_date, section_group, cycle_type, submission_year, period_start_date
       FROM company_compliance_slots
       WHERE COALESCE(TRIM(section_group), '') IN ('', 'other')
          OR title LIKE '%30 June%'
          OR title LIKE '%9th Mo%'`
    )
    .all() as Array<{
      id: number;
      slot_key: string;
      title: string;
      due_date: string;
      section_group: string;
      cycle_type: string;
      submission_year: string;
      period_start_date: string;
    }>;

  const updSlot = db.prepare(
    `UPDATE company_compliance_slots
     SET title = ?, section_group = ?, cycle_type = ?, submission_year = ?, period_start_date = ?, due_date = ?,
         workflow_step = CASE WHEN COALESCE(TRIM(workflow_step), '') = '' THEN CASE WHEN status = 'done' THEN 'Completed' ELSE 'Not Started' END ELSE workflow_step END
     WHERE id = ?`
  );

  for (const sl of oldSlots) {
    const k = String(sl.slot_key || '').toLowerCase();
    let title = sl.title;
    let sec = sl.section_group || 'other';
    let cyc = sl.cycle_type || 'annual_submission';
    let subYr = sl.submission_year || '';
    let pStart = sl.period_start_date || '';
    let due = sl.due_date || '';

    if (k === 'trade_license') {
      sec = 'trade_license';
      cyc = 'fiscal_renewal';
      title = 'Trade License Renewal (City Corp / UP — Jul 1 to Sep 30)';
      if (!subYr) subYr = activeFyLabel;
      if (!pStart) pStart = tlStart;
      if (!due || due.endsWith('-06-30')) due = tlDeadline;
    } else if (k === 'corp_tax') {
      sec = 'income_tax';
      cyc = 'annual_submission';
      title = 'Corporate Income Tax Return (NBR — 15 Jan)';
      if (!subYr) subYr = activeFyLabel;
      if (!pStart) pStart = `${activeFyEnd - 1}-07-01`;
    } else if (k === 'etin_personal_tax') {
      sec = 'income_tax';
      cyc = 'annual_submission';
      title = 'Personal Income Tax Return / PSR (IT-11GA)';
      if (!subYr) subYr = activeFyLabel;
      if (!pStart) pStart = `${activeFyEnd - 1}-07-01`;
    } else if (k === 'etin') {
      sec = 'income_tax';
      cyc = 'one_time';
    } else if (k === 'bin_vat') {
      sec = 'vat_bin';
      cyc = 'monthly_return';
      if (!subYr) subYr = monthLabel;
    } else if (k === 'audit_report') {
      sec = 'audit_finance';
      cyc = 'annual_submission';
      if (!subYr) subYr = activeFyLabel;
    } else if (k === 'bank_info') {
      sec = 'audit_finance';
      cyc = 'one_time';
    } else if (['incorporation_cert', 'moa', 'aoa'].includes(k)) {
      sec = 'rjsc';
      cyc = 'one_time';
    } else if (['form_xii', 'schedule_x', 'rjsc_accounts', 'agm_minutes'].includes(k)) {
      sec = 'rjsc';
      cyc = 'annual_submission';
      if (!subYr) subYr = activeFyLabel;
    } else if (sec === '' || sec === 'other') {
      if (/trade\s*licen/i.test(title)) { sec = 'trade_license'; cyc = 'fiscal_renewal'; }
      else if (/tax|etin|tin|psr/i.test(title)) { sec = 'income_tax'; }
      else if (/rjsc|agm|schedule\s*x|form\s*xii|moa|aoa/i.test(title)) { sec = 'rjsc'; }
      else if (/audit|bank|financ/i.test(title)) { sec = 'audit_finance'; }
      else if (/vat|bin|mushak/i.test(title)) { sec = 'vat_bin'; cyc = 'monthly_return'; }
    }

    updSlot.run(title, sec, cyc, subYr, pStart, due, sl.id);
  }
} catch (err) {
  console.warn('Compliance slots startup backfill skipped:', err);
}

const app = express();
const PORT = Number(process.env.PORT || 3000);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 50 * 1024 * 1024 },
});

app.use(express.json({ limit: '15mb' }));

let snapshotTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleDriveSnapshot(reason: string): void {
  if (snapshotTimer) clearTimeout(snapshotTimer);
  snapshotTimer = setTimeout(() => {
    try {
      createDriveSnapshot(reason);
    } catch (err) {
      console.error('Background snapshot error:', err);
    }
  }, 1500);
}

function normalizeDateYmd(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const dmy = /^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.exec(trimmed);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return trimmed;
}

function getActiveBdFiscalEndYear(refYmd?: string): number {
  const base = refYmd && /^\d{4}-\d{2}-\d{2}$/.test(refYmd) ? refYmd : new Date().toISOString().slice(0, 10);
  const [y, m] = base.split('-').map(Number);
  return m >= 7 ? y + 1 : y;
}

function addMonthsClamped(ymd: string, months: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const maxDay = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  const nd = Math.min(d, maxDay);
  return `${ny}-${String(nm).padStart(2, '0')}-${String(nd).padStart(2, '0')}`;
}

function addDaysServerYmd(ymd: string, days: number): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return '';
  const [y, m, d] = ymd.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return dt.toISOString().slice(0, 10);
}

function getNbrPersonalTaxDueDate(refYmd?: string, monthDay = '11-30'): string {
  const base = refYmd && /^\d{4}-\d{2}-\d{2}$/.test(refYmd) ? refYmd : new Date().toISOString().slice(0, 10);
  const [y] = base.split('-').map(Number);
  const safeMd = /^\d{2}-\d{2}$/.test(monthDay) ? monthDay : '11-30';
  return `${y}-${safeMd}`;
}

function getNextNbrPersonalTaxDueAfterFiling(filedYmd?: string, monthDay = '11-30'): string {
  const base = filedYmd && /^\d{4}-\d{2}-\d{2}$/.test(filedYmd) ? filedYmd : new Date().toISOString().slice(0, 10);
  const [y, m] = base.split('-').map(Number);
  const safeMd = /^\d{2}-\d{2}$/.test(monthDay) ? monthDay : '11-30';
  const nextYear = m >= 7 ? y + 1 : y;
  return `${nextYear}-${safeMd}`;
}

function getNbrCorpTaxDueDate(auditYearEndYmd?: string, refYmd?: string): string {
  const activeFyEnd = getActiveBdFiscalEndYear(refYmd);
  const baseEnd =
    auditYearEndYmd && /^\d{4}-\d{2}-\d{2}$/.test(auditYearEndYmd)
      ? auditYearEndYmd
      : `${activeFyEnd - 1}-06-30`;
  const [y, m] = baseEnd.split('-').map(Number);
  // Income Tax Act 2023: 15th day of the 9th month following the end of the income year
  const totalMonths = y * 12 + (m - 1) + 9;
  const dueY = Math.floor(totalMonths / 12);
  const dueM = (totalMonths % 12) + 1;
  return `${dueY}-${String(dueM).padStart(2, '0')}-15`;
}

function formatDateFileDmy(rawYmd?: string | null): string {
  const clean = normalizeDateYmd(rawYmd) || new Date().toISOString().slice(0, 10);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(clean);
  if (m) return `${m[3]}-${m[2]}-${m[1]}`;
  return sanitizeFolderSegment(clean, 12);
}

function mergeManualOverridesJson(
  existingJson: string | null | undefined,
  fields: Record<string, string | boolean | null | undefined>
): string {
  let map: Record<string, unknown> = {};
  if (existingJson) {
    try {
      const parsed = JSON.parse(existingJson);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        map = { ...parsed };
      }
    } catch {
      map = {};
    }
  }
  const now = new Date().toISOString();
  for (const [k, v] of Object.entries(fields)) {
    if (v !== undefined && v !== null && v !== false && v !== '') {
      map[k] = { overriddenAt: now, value: String(v) };
    }
  }
  return JSON.stringify(map);
}

function computeCompanyStatutoryDeadlines(opts: {
  incorporationDate?: string;
  lastAgmDate?: string;
  scheduleXLastAgmDate?: string;
  auditYearEnd?: string;
  aoaTenureYears?: number;
  formXiiLastUpdated?: string;
}): {
  corpTaxDue: string;
  nextAgmDue: string;
  agmOuterCeiling: string;
  auditReportDue: string;
  scheduleXDue: string;
  rjscAuditFilingDue: string;
  formXiiDue: string;
} {
  const corpTaxDue = getNbrCorpTaxDueDate(opts.auditYearEnd);
  let nextAgmDue = '';
  let agmOuterCeiling = '';
  if (opts.lastAgmDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.lastAgmDate)) {
    nextAgmDue = addMonthsClamped(opts.lastAgmDate, 12);
    const plus15m = addMonthsClamped(opts.lastAgmDate, 15);
    const nextCalDec31 = `${Number(opts.lastAgmDate.slice(0, 4)) + 1}-12-31`;
    agmOuterCeiling = plus15m < nextCalDec31 ? plus15m : nextCalDec31;
  } else if (opts.incorporationDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.incorporationDate)) {
    nextAgmDue = addMonthsClamped(opts.incorporationDate, 18);
    agmOuterCeiling = nextAgmDue;
  }
  const auditReportDue = nextAgmDue ? addDaysServerYmd(nextAgmDue, -21) : '';
  const agmRefForRjsc =
    (opts.scheduleXLastAgmDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.scheduleXLastAgmDate) && opts.scheduleXLastAgmDate) ||
    (opts.lastAgmDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.lastAgmDate) && opts.lastAgmDate) ||
    nextAgmDue;
  // Companies Act 1994 Sec. 36: Schedule X within 21 days of AGM; Sec. 190: Audited Accounts within 30 days of AGM
  const scheduleXDue = agmRefForRjsc ? addDaysServerYmd(agmRefForRjsc, 21) : '';
  const rjscAuditFilingDue =
    opts.lastAgmDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.lastAgmDate)
      ? addDaysServerYmd(opts.lastAgmDate, 30)
      : nextAgmDue
        ? addDaysServerYmd(nextAgmDue, 30)
        : '';
  const tenure = Math.max(1, Number(opts.aoaTenureYears || 3));
  const formBase =
    (opts.formXiiLastUpdated && /^\d{4}-\d{2}-\d{2}$/.test(opts.formXiiLastUpdated) && opts.formXiiLastUpdated) ||
    (opts.incorporationDate && /^\d{4}-\d{2}-\d{2}$/.test(opts.incorporationDate) && opts.incorporationDate) ||
    '';
  const formXiiDue = formBase ? addMonthsClamped(formBase, tenure * 12) : '';
  return {
    corpTaxDue,
    nextAgmDue,
    agmOuterCeiling,
    auditReportDue,
    scheduleXDue,
    rjscAuditFilingDue,
    formXiiDue,
  };
}

function normalizeBankAccountsPayload(
  rawAccounts: unknown,
  rawJson?: string | null,
  fallbackBank?: string | null,
  fallbackAccountNo?: string | null,
  fallbackBranch?: string | null
): {
  list: Array<{ bank_name: string; account_no: string; branch: string; account_type: string; is_primary: boolean }>;
  json: string;
  primaryBank: string;
  primaryAcc: string;
  primaryBranch: string;
} {
  let list: Array<{ bank_name: string; account_no: string; branch: string; account_type: string; is_primary: boolean }> = [];
  if (Array.isArray(rawAccounts)) {
    list = rawAccounts
      .filter((x) => x && (String(x.bank_name || '').trim() || String(x.account_no || '').trim() || String(x.branch || '').trim()))
      .map((x, idx) => ({
        bank_name: String(x.bank_name || '').trim(),
        account_no: String(x.account_no || '').trim(),
        branch: String(x.branch || '').trim(),
        account_type: String(x.account_type || 'Current').trim(),
        is_primary: x.is_primary !== undefined ? Boolean(x.is_primary) : idx === 0,
      }));
  } else if (rawJson && String(rawJson).trim() && String(rawJson).trim() !== '[]') {
    try {
      const parsed = JSON.parse(String(rawJson));
      if (Array.isArray(parsed)) {
        list = parsed
          .filter((x) => x && (String(x.bank_name || '').trim() || String(x.account_no || '').trim() || String(x.branch || '').trim()))
          .map((x, idx) => ({
            bank_name: String(x.bank_name || '').trim(),
            account_no: String(x.account_no || '').trim(),
            branch: String(x.branch || '').trim(),
            account_type: String(x.account_type || 'Current').trim(),
            is_primary: x.is_primary !== undefined ? Boolean(x.is_primary) : idx === 0,
          }));
      }
    } catch {
      list = [];
    }
  } else if (String(fallbackBank || '').trim() || String(fallbackAccountNo || '').trim() || String(fallbackBranch || '').trim()) {
    list = [
      {
        bank_name: String(fallbackBank || '').trim(),
        account_no: String(fallbackAccountNo || '').trim(),
        branch: String(fallbackBranch || '').trim(),
        account_type: 'Current',
        is_primary: true,
      },
    ];
  }
  const primary = list.find((a) => a.is_primary) || list[0];
  return {
    list,
    json: JSON.stringify(list),
    primaryBank: primary?.bank_name || '',
    primaryAcc: primary?.account_no || '',
    primaryBranch: primary?.branch || '',
  };
}

function parseCaseNoYear(
  caseNoRaw: string,
  opts?: { courtLevel?: string; thanaCaseDate?: string; casePrefix?: string }
): { valid: boolean; caseNo: string; year: number; error?: string } {
  const trimmed = (caseNoRaw || '').trim();
  const level = String(opts?.courtLevel || '').trim();
  if (!trimmed && level === 'thana') {
    const dt = normalizeDateYmd(opts?.thanaCaseDate);
    const yr = /^\d{4}-\d{2}-\d{2}$/.test(dt) ? Number(dt.slice(0, 4)) : new Date().getFullYear();
    return { valid: true, caseNo: '', year: yr };
  }
  // Supports "125/2026", "CR 125/2026", "Artha Rin 45/2026", "Dudok GR 12/2026", "Company Matter 14/2026", "Writ 880/26"
  const match = /^([A-Za-z0-9][A-Za-z0-9\s.\-&()]*?)\/(\d{2}|\d{4})$/.exec(trimmed);
  if (match) {
    const yrStr = match[2];
    const yrNum = yrStr.length === 2 ? 2000 + Number(yrStr) : Number(yrStr);
    return { valid: true, caseNo: trimmed, year: yrNum };
  }
  if (level === 'thana') {
    const dt = normalizeDateYmd(opts?.thanaCaseDate);
    const yr = /^\d{4}-\d{2}-\d{2}$/.test(dt) ? Number(dt.slice(0, 4)) : new Date().getFullYear();
    return { valid: true, caseNo: trimmed, year: yr };
  }
  return {
    valid: false,
    caseNo: trimmed,
    year: 0,
    error: 'Case No must follow <prefix/number>/<year> format (e.g., CR 125/2026, Artha Rin 45/2026, 125/2027, or 450/26).',
  };
}

function getEntityFolder(entityType: string, entityId: number): { code: string; docIdentifier: string; relFolder: string } {
  if (entityType === 'project') {
    const proj = db.prepare('SELECT project_code, short_code, title FROM projects WHERE id = ?').get(entityId) as
      | { project_code: string; short_code?: string; title: string }
      | undefined;
    const shortId = proj
      ? sanitizeFolderSegment((proj.short_code || '').trim() || deriveProjectShortCode(proj.title, proj.project_code), 24)
      : `PRJ${entityId}`;
    const label = proj ? `${shortId}_${sanitizeFolderSegment(proj.title, 32)}` : `Project_${entityId}`;
    return {
      code: shortId,
      docIdentifier: shortId,
      relFolder: path.join(WORKSPACE_SUBDIRS.projects, label),
    };
  }
  if (entityType === 'court_case') {
    const cc = db.prepare('SELECT ref_no, case_no, thana_case_no FROM court_cases WHERE id = ?').get(entityId) as
      | { ref_no: string; case_no: string; thana_case_no?: string }
      | undefined;
    const caseReadable = cc ? (cc.case_no || cc.thana_case_no || cc.ref_no) : `Case_${entityId}`;
    const label = cc ? `${sanitizeFolderSegment(cc.ref_no, 16)}_${sanitizeFolderSegment(caseReadable, 28)}` : `Case_${entityId}`;
    return {
      code: cc ? sanitizeFolderSegment(cc.ref_no, 16) : `CASE${entityId}`,
      docIdentifier: sanitizeFolderSegment(caseReadable, 32),
      relFolder: path.join(WORKSPACE_SUBDIRS.courtCases, label),
    };
  }
  if (entityType === 'company') {
    const co = db.prepare('SELECT company_code, company_short_code, name FROM companies WHERE id = ?').get(entityId) as
      | { company_code: string; company_short_code?: string; name: string }
      | undefined;
    const label = co ? `${sanitizeFolderSegment(co.company_code, 16)}_${sanitizeFolderSegment(co.name, 32)}` : `Company_${entityId}`;
    const initials = co
      ? sanitizeFolderSegment((co.company_short_code || '').trim() || deriveCompanyInitials(co.name), 16)
      : `CMP${entityId}`;
    return {
      code: co ? sanitizeFolderSegment(co.company_code, 16) : `COMP${entityId}`,
      docIdentifier: initials,
      relFolder: path.join(WORKSPACE_SUBDIRS.companies, label),
    };
  }
  const fallback = entityType === 'instant' ? 'INST' : 'GEN';
  return {
    code: fallback,
    docIdentifier: fallback,
    relFolder: WORKSPACE_SUBDIRS.instant,
  };
}

function buildBootstrapPayload() {
  const settings = getSettings();
  const holidays = db.prepare('SELECT * FROM holidays ORDER BY holiday_date ASC').all();
  const companies = db.prepare('SELECT * FROM companies ORDER BY name ASC').all();
  const complianceSlots = db.prepare('SELECT * FROM company_compliance_slots ORDER BY company_id ASC, is_core DESC, id ASC').all();
  const complianceFees = db.prepare('SELECT * FROM company_compliance_fees ORDER BY CASE WHEN paid_date != \'\' THEN paid_date ELSE due_date END DESC, id DESC').all();

  const courtCases = db
    .prepare("SELECT * FROM court_cases ORDER BY CASE WHEN next_hearing_date = '' THEN 1 ELSE 0 END, next_hearing_date ASC, id DESC")
    .all();
  const courtCaseParties = db.prepare('SELECT * FROM court_case_parties ORDER BY id ASC').all();
  const courtCaseHearings = db.prepare('SELECT * FROM court_case_hearings ORDER BY hearing_date DESC, id DESC').all();
  const courtCaseTasks = db.prepare('SELECT * FROM court_case_tasks ORDER BY id DESC').all();
  const courtCaseTransfers = db.prepare('SELECT * FROM court_case_transfers ORDER BY transfer_date DESC, id DESC').all();
  const courtCaseHigherRefs = db.prepare('SELECT * FROM court_case_higher_refs ORDER BY id DESC').all();

  const projects = db.prepare("SELECT * FROM projects ORDER BY CASE priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, id DESC").all();
  const projectSites = db.prepare('SELECT * FROM project_sites ORDER BY id ASC').all();
  const projectTasks = db.prepare('SELECT * FROM project_tasks ORDER BY project_id ASC, sequence_order ASC, id ASC').all();
  const projectVisitForms = db
    .prepare('SELECT * FROM project_visit_forms ORDER BY visit_date DESC, id DESC')
    .all();
  const solarBuildings = db
    .prepare('SELECT * FROM solar_buildings ORDER BY site_id ASC, id ASC')
    .all();
  const solarSiteProgress = db
    .prepare('SELECT * FROM solar_site_progress ORDER BY project_id ASC, site_id ASC')
    .all();
  const solarPanels = db
    .prepare('SELECT * FROM solar_panels ORDER BY is_default DESC, brand ASC, watt ASC')
    .all();
  const solarPolicy = getActiveSolarPolicy();
  const solarTaxSro = getActiveSolarTaxSro();
  const taskProgressLogs = db.prepare('SELECT * FROM task_progress_logs ORDER BY log_date DESC, id DESC').all();

  const instantTasks = db.prepare('SELECT * FROM instant_tasks ORDER BY work_date DESC, id DESC').all();
  const instantTaskLogs = db.prepare('SELECT * FROM instant_task_logs ORDER BY log_date DESC, id DESC').all();
  const documents = db.prepare('SELECT * FROM documents ORDER BY id DESC').all();
  const documentSuggestions = db
    .prepare('SELECT * FROM document_suggestions ORDER BY usage_count DESC, label ASC')
    .all();
  const legalSuggestions = db
    .prepare('SELECT * FROM legal_suggestions ORDER BY usage_count DESC, code ASC')
    .all();
  const dayCloseLogs = db.prepare('SELECT * FROM day_close_logs ORDER BY close_date DESC, id DESC LIMIT 30').all();
  const auditLogs = db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 200').all();

  return {
    settings,
    auth: {
      configured: isMasterPasswordConfigured(),
      envManaged: isEnvMasterPasswordConfigured(),
    },
    holidays,
    companies,
    complianceSlots,
    complianceFees,
    courtCases,
    courtCaseParties,
    courtCaseHearings,
    courtCaseTasks,
    courtCaseTransfers,
    courtCaseHigherRefs,
    projects,
    projectSites,
    projectTasks,
    projectVisitForms,
    solarBuildings,
    solarSiteProgress,
    solarPanels,
    solarPolicy,
    solarTaxSro,
    taskProgressLogs,
    instantTasks,
    instantTaskLogs,
    documents,
    documentSuggestions,
    legalSuggestions,
    dayCloseLogs,
    auditLogs,
  };
}

function formatResponsibleLabel(name?: string | null, phone?: string | null, includePhone = true): string {
  const cleanName = (name || '').trim();
  const cleanPhone = (phone || '').trim();
  if (!cleanName) return 'Responsible: Unassigned';
  if (includePhone && cleanPhone) return `Responsible: ${cleanName} (${cleanPhone})`;
  return `Responsible: ${cleanName}`;
}

function normalizeAssistantsPayload(
  rawAssistants: unknown,
  rawJson?: string | null,
  legacyRole?: string | null,
  legacyName?: string | null,
  legacyContact?: string | null
): {
  list: Array<{ role: string; name: string; contact: string }>;
  json: string;
  firstRole: string;
  firstName: string;
  firstContact: string;
} {
  let list: Array<{ role: string; name: string; contact: string }> = [];
  if (Array.isArray(rawAssistants)) {
    list = rawAssistants
      .filter((x) => x && (String(x.name || '').trim() || String(x.contact || '').trim()))
      .map((x) => ({
        role: String(x.role || 'Assistant').trim(),
        name: String(x.name || '').trim(),
        contact: String(x.contact || '').trim(),
      }));
  } else if (rawJson && String(rawJson).trim()) {
    try {
      const parsed = JSON.parse(String(rawJson));
      if (Array.isArray(parsed)) {
        list = parsed
          .filter((x) => x && (String(x.name || '').trim() || String(x.contact || '').trim()))
          .map((x) => ({
            role: String(x.role || 'Assistant').trim(),
            name: String(x.name || '').trim(),
            contact: String(x.contact || '').trim(),
          }));
      }
    } catch {
      list = [];
    }
  } else if (String(legacyName || '').trim() || String(legacyContact || '').trim()) {
    list = [
      {
        role: String(legacyRole || 'Assistant').trim(),
        name: String(legacyName || '').trim(),
        contact: String(legacyContact || '').trim(),
      },
    ];
  }

  return {
    list,
    json: JSON.stringify(list),
    firstRole: list[0]?.role || '',
    firstName: list[0]?.name || '',
    firstContact: list[0]?.contact || '',
  };
}

function formatAdvocateSuffix(
  counselType?: string | null,
  advName?: string | null,
  advPhone?: string | null,
  asstRole?: string | null,
  asstName?: string | null,
  asstPhone?: string | null,
  assistantsJson?: string | null,
  includePhone = true
): string {
  const parts: string[] = [];
  const counselLabel = (counselType || '').trim() === 'Barrister' ? 'Barrister' : 'Advocate';
  const cleanAdv = (advName || '').trim();
  const cleanAdvPhone = (advPhone || '').trim();
  if (cleanAdv) {
    parts.push(`${counselLabel}: ${cleanAdv}${includePhone && cleanAdvPhone ? ` (${cleanAdvPhone})` : ''}`);
  } else if (includePhone && cleanAdvPhone) {
    parts.push(`${counselLabel} Contact: ${cleanAdvPhone}`);
  }

  const support = normalizeAssistantsPayload(null, assistantsJson, asstRole, asstName, asstPhone).list;
  for (const s of support) {
    const roleLabel = s.role || 'Assistant';
    if (s.name) {
      parts.push(`${roleLabel}: ${s.name}${includePhone && s.contact ? ` (${s.contact})` : ''}`);
    } else if (includePhone && s.contact) {
      parts.push(`${roleLabel}: ${s.contact}`);
    }
  }

  return parts.length > 0 ? ` — ${parts.join(' | ')}` : '';
}

function sanitizeLineText(input: string, autoCleanSpelling: boolean): string {
  if (autoCleanSpelling) return cleanReportText(input);
  return (input || '')
    .replace(/\[[^\]]+\]\s*/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizePartiesAndClientSide(
  rawParties: unknown,
  fallbackSide?: string,
  fallbackPartyNames?: string
): {
  parties: Array<{ role: 'badi' | 'bibadi'; party_name: string; contact_number: string; is_our_client: number; notes: string }>;
  representedSide: 'badi' | 'bibadi';
  representedPartyNames: string;
} {
  const list = Array.isArray(rawParties) ? rawParties : [];
  const cleanList = list
    .filter((p) => p && typeof p.party_name === 'string' && p.party_name.trim())
    .map((p) => ({
      role: (p.role === 'bibadi' ? 'bibadi' : 'badi') as 'badi' | 'bibadi',
      party_name: String(p.party_name).trim(),
      contact_number: String(p.contact_number || '').trim(),
      is_our_client: p.is_our_client ? 1 : 0,
      notes: String(p.notes || '').trim(),
    }));

  const hasBadiClient = cleanList.some((p) => p.role === 'badi' && p.is_our_client === 1);
  const hasBibadiClient = cleanList.some((p) => p.role === 'bibadi' && p.is_our_client === 1);

  let chosenSide: 'badi' | 'bibadi' = 'badi';
  if (hasBadiClient && hasBibadiClient) {
    // Only one side can be our client; honor explicit fallbackSide if bibadi, else keep badi
    chosenSide = fallbackSide === 'bibadi' ? 'bibadi' : 'badi';
  } else if (hasBibadiClient) {
    chosenSide = 'bibadi';
  } else if (hasBadiClient) {
    chosenSide = 'badi';
  } else {
    chosenSide = fallbackSide === 'bibadi' ? 'bibadi' : 'badi';
  }

  for (const p of cleanList) {
    if (p.role !== chosenSide) {
      p.is_our_client = 0;
    }
  }

  const checkedNames = cleanList
    .filter((p) => p.role === chosenSide && p.is_our_client === 1)
    .map((p) => p.party_name);

  return {
    parties: cleanList,
    representedSide: chosenSide,
    representedPartyNames:
      checkedNames.length > 0 ? checkedNames.join(', ') : String(fallbackPartyNames || '').trim(),
  };
}

function normalizeLegalSectionsPayload(
  rawSections: unknown,
  rawJson?: string | null
): { list: LegalSectionItem[]; json: string } {
  const customDbSections = db
    .prepare("SELECT act_name, code, title_en, title_bn FROM legal_suggestions WHERE kind = 'law_section'")
    .all() as Array<{ act_name: string; code: string; title_en: string; title_bn: string }>;

  let rawList: LegalSectionItem[] = [];
  if (Array.isArray(rawSections)) {
    rawList = rawSections
      .filter((x) => x && String(x.section || '').trim())
      .map((x) => ({
        act: String(x.act || 'The Penal Code, 1860').trim(),
        section: String(x.section || '').trim(),
        titleEn: x.titleEn ? String(x.titleEn).trim() : '',
        titleBn: x.titleBn ? String(x.titleBn).trim() : '',
      }));
  } else if (rawJson !== undefined && rawJson !== null) {
    rawList = parseLegalSectionsJson(String(rawJson));
  }

  const seen = new Set<string>();
  const resolved: LegalSectionItem[] = [];
  for (const item of rawList) {
    const dedupKey = `${item.act.toLowerCase()}::${item.section.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);
    const enriched = resolveSectionMeanings(item, customDbSections);
    resolved.push({
      act: enriched.act,
      section: enriched.section,
      titleEn: enriched.titleEn,
      titleBn: enriched.titleBn,
    });
  }

  return { list: resolved, json: JSON.stringify(resolved) };
}

function learnCourtCaseFormats(opts: {
  casePrefix?: string;
  courtForum?: string;
  courtNo?: string;
  sections?: LegalSectionItem[];
}): void {
  const prefix = (opts.casePrefix || '').trim();
  const forum = (opts.courtForum || '').trim();
  const courtNo = (opts.courtNo || '').trim();

  if (
    prefix &&
    prefix.toLowerCase() !== 'custom' &&
    prefix.toLowerCase() !== 'numeric' &&
    !LAWFUL_CASE_PREFIXES.some((p) => p.value.toLowerCase() === prefix.toLowerCase())
  ) {
    saveLegalSuggestion({ kind: 'case_prefix', code: prefix, courtForum: forum });
  }

  if (
    forum &&
    forum !== 'magistrate' &&
    !LAWFUL_COURT_FORUMS.some((f) => f.value.toLowerCase() === forum.toLowerCase())
  ) {
    saveLegalSuggestion({ kind: 'court_forum', code: forum, titleEn: forum, titleBn: forum });
  }

  if (courtNo) {
    saveLegalSuggestion({ kind: 'court_no', code: courtNo, courtForum: forum });
  }

  for (const sec of opts.sections || []) {
    const builtIn = BD_STATUTORY_SECTIONS.find(
      (b) => b.section.toLowerCase() === sec.section.toLowerCase() && b.act.toLowerCase() === sec.act.toLowerCase()
    );
    const hasCustomMeaning =
      !builtIn ||
      (Boolean(sec.titleEn) && sec.titleEn !== builtIn.titleEn) ||
      (Boolean(sec.titleBn) && sec.titleBn !== builtIn.titleBn);
    if (hasCustomMeaning) {
      saveLegalSuggestion({
        kind: 'law_section',
        actName: sec.act || 'Custom Law / Act',
        code: sec.section,
        titleEn: sec.titleEn || '',
        titleBn: sec.titleBn || '',
      });
    }
  }
}

function resolveCourtCaseTitle(
  rawCaseName: string,
  shortDetails: string,
  parties: Array<{ role: 'badi' | 'bibadi'; party_name: string }>,
  caseNo: string
): string {
  const explicit = (rawCaseName || '').trim();
  if (explicit) return explicit;
  const firstBadi = parties.find((p) => p.role === 'badi')?.party_name || '';
  const firstBibadi = parties.find((p) => p.role === 'bibadi')?.party_name || '';
  if (firstBadi && firstBibadi) return `${firstBadi} vs. ${firstBibadi}`;
  if (firstBadi) return firstBadi;
  if (firstBibadi) return firstBibadi;
  const firstLine = (shortDetails || '').trim().split(/\r?\n/)[0]?.slice(0, 80) || '';
  return firstLine || `Case ${caseNo}`;
}

function computeDayClosePreview(closeDate: string) {
  const settings = getSettings();
  const holidays = db.prepare('SELECT * FROM holidays ORDER BY holiday_date ASC').all() as unknown as HolidayRecord[];
  const nextWorkingDate = getNextWorkingDay(closeDate, settings.excludeSaturday, holidays, false);
  const showPhones = settings.showContactsInReport;
  const cleanText = (txt: string) => sanitizeLineText(txt, settings.autoCleanSpelling);

  // Today's completed or logged progress items
  const completedProjectTasks = db
    .prepare(
      `SELECT pt.id, pt.title, pt.assigned_to, pt.assigned_contact, p.project_code, p.title as project_title, ps.site_name
       FROM project_tasks pt
       JOIN projects p ON p.id = pt.project_id
       LEFT JOIN project_sites ps ON ps.id = pt.site_id
       WHERE pt.status = 'completed' AND substr(pt.updated_at, 1, 10) = ?`
    )
    .all(closeDate) as Array<{
    id: number;
    title: string;
    assigned_to: string;
    assigned_contact: string;
    project_code: string;
    project_title: string;
    site_name: string | null;
  }>;

  const todayLogs = db
    .prepare(
      `SELECT tpl.id, tpl.note, tpl.outcome, tpl.handover_to, tpl.handover_contact, tpl.followup_feedback,
              pt.title as task_title, pt.assigned_to, pt.assigned_contact,
              p.project_code, p.title as project_title, ps.site_name
       FROM task_progress_logs tpl
       JOIN project_tasks pt ON pt.id = tpl.task_id
       JOIN projects p ON p.id = tpl.project_id
       LEFT JOIN project_sites ps ON ps.id = tpl.site_id
       WHERE tpl.log_date = ?`
    )
    .all(closeDate) as Array<{
    id: number;
    note: string;
    outcome: string;
    handover_to: string;
    handover_contact: string;
    followup_feedback: string;
    task_title: string;
    assigned_to: string;
    assigned_contact: string;
    project_code: string;
    project_title: string;
    site_name: string | null;
  }>;

  const todayHearings = db
    .prepare(
      `SELECT ch.task_update, cc.ref_no, cc.case_no, cc.case_name, cc.short_details,
              cc.counsel_type, cc.assigned_person, cc.assigned_contact,
              cc.assistant_role, cc.assistant_name, cc.assistant_contact, cc.assistants_json
       FROM court_case_hearings ch
       JOIN court_cases cc ON cc.id = ch.case_id
       WHERE ch.hearing_date = ?`
    )
    .all(closeDate) as Array<{
    task_update: string;
    ref_no: string;
    case_no: string;
    case_name: string;
    short_details: string;
    counsel_type: string;
    assigned_person: string;
    assigned_contact: string;
    assistant_role: string;
    assistant_name: string;
    assistant_contact: string;
    assistants_json: string;
  }>;

  const todayCompletedCaseTasks = db
    .prepare(
      `SELECT cct.title, cct.assigned_to, cct.contact_number,
              cc.ref_no, cc.case_no, cc.case_name, cc.represented_party_names
       FROM court_case_tasks cct
       JOIN court_cases cc ON cc.id = cct.case_id
       WHERE cct.status IN ('done', 'collected') AND substr(cct.updated_at, 1, 10) = ?`
    )
    .all(closeDate) as Array<{
    title: string;
    assigned_to: string;
    contact_number: string;
    ref_no: string;
    case_no: string;
    case_name: string;
    represented_party_names: string;
  }>;

  const todayInstantLogs = db
    .prepare(
      `SELECT itl.task_id, itl.findings, itl.next_step, itl.outcome, itl.next_concern_date,
              it.title as task_title, it.linked_type, it.linked_id,
              cc.ref_no as case_ref, cc.case_no, cc.case_name, cc.represented_party_names,
              p.title as project_title
       FROM instant_task_logs itl
       JOIN instant_tasks it ON it.id = itl.task_id
       LEFT JOIN court_cases cc ON it.linked_type = 'court_case' AND cc.id = it.linked_id
       LEFT JOIN projects p ON it.linked_type = 'project' AND p.id = it.linked_id
       WHERE itl.log_date = ?
       ORDER BY itl.id ASC`
    )
    .all(closeDate) as Array<{
    task_id: number;
    findings: string;
    next_step: string;
    outcome: string;
    next_concern_date: string;
    task_title: string;
    linked_type: string;
    linked_id: number | null;
    case_ref: string | null;
    case_no: string | null;
    case_name: string | null;
    represented_party_names: string | null;
    project_title: string | null;
  }>;

  const todayInstantCreated = db
    .prepare(
      `SELECT it.id, it.title, it.status, it.findings, it.next_step, it.carry_forward_date,
              it.linked_type, it.linked_id,
              cc.ref_no as case_ref, cc.case_no, cc.case_name, cc.represented_party_names,
              p.title as project_title
       FROM instant_tasks it
       LEFT JOIN court_cases cc ON it.linked_type = 'court_case' AND cc.id = it.linked_id
       LEFT JOIN projects p ON it.linked_type = 'project' AND p.id = it.linked_id
       WHERE it.work_date = ?
         AND (
           it.linked_case_task_id IS NULL
           OR NOT EXISTS (
             SELECT 1 FROM court_case_tasks cct
             WHERE cct.id = it.linked_case_task_id
               AND cct.status IN ('done', 'collected')
               AND substr(cct.updated_at, 1, 10) = ?
           )
         )`
    )
    .all(closeDate, closeDate) as Array<{
    id: number;
    title: string;
    status: string;
    findings: string;
    next_step: string;
    carry_forward_date: string;
    linked_type: string;
    linked_id: number | null;
    case_ref: string | null;
    case_no: string | null;
    case_name: string | null;
    represented_party_names: string | null;
    project_title: string | null;
  }>;

  const formatInstantPrefix = (row: {
    linked_type?: string | null;
    case_no?: string | null;
    case_ref?: string | null;
    represented_party_names?: string | null;
    case_name?: string | null;
    project_title?: string | null;
  }): string => {
    if (row.linked_type === 'court_case' && (row.case_no || row.case_ref)) {
      const client = (row.represented_party_names || row.case_name || '').trim();
      return `Case ${row.case_no || row.case_ref}${client ? ` (${client})` : ''}: `;
    }
    if (row.linked_type === 'project' && row.project_title) {
      return `${row.project_title}: `;
    }
    return '';
  };

  const todaysLines: string[] = [];
  const partialItems: Array<{ label: string; outcome: string }> = [];
  const completedItems: Array<{ label: string }> = [];

  for (const log of todayLogs) {
    const siteTag = log.site_name ? ` (${log.site_name})` : '';
    const handoverSuffix = log.handover_to
      ? ` — Handed over to: ${log.handover_to}${showPhones && log.handover_contact ? ` (${log.handover_contact})` : ''}`
      : log.assigned_to
        ? ` — ${formatResponsibleLabel(log.assigned_to, log.assigned_contact, showPhones)}`
        : '';
    const line = cleanText(
      `${log.project_title}${siteTag}: ${log.task_title} - ${log.note}${handoverSuffix}${log.outcome === 'partial' ? ' (Partial)' : ''}`
    );
    if (!todaysLines.includes(line)) todaysLines.push(line);
    if (log.outcome === 'completed') completedItems.push({ label: line });
    else partialItems.push({ label: line, outcome: log.outcome });
  }

  for (const t of completedProjectTasks) {
    const siteTag = t.site_name ? ` (${t.site_name})` : '';
    const respSuffix = t.assigned_to ? ` — ${formatResponsibleLabel(t.assigned_to, t.assigned_contact, showPhones)}` : '';
    const line = cleanText(`${t.project_title}${siteTag}: ${t.title} - Completed${respSuffix}`);
    if (!todaysLines.some((x) => x.includes(t.title) && x.includes(t.project_title))) {
      todaysLines.push(line);
      completedItems.push({ label: line });
    }
  }

  for (const h of todayHearings) {
    const labelName = h.case_name || h.short_details || h.case_no;
    const advSuffix = formatAdvocateSuffix(
      h.counsel_type,
      h.assigned_person,
      h.assigned_contact,
      h.assistant_role,
      h.assistant_name,
      h.assistant_contact,
      h.assistants_json,
      showPhones
    );
    const line = cleanText(`Case ${h.case_no} — ${labelName}: ${h.task_update}${advSuffix}`);
    todaysLines.push(line);
    completedItems.push({ label: line });
  }

  for (const ct of todayCompletedCaseTasks) {
    const client = (ct.represented_party_names || ct.case_name || '').trim();
    const resp = ct.assigned_to ? ` — ${formatResponsibleLabel(ct.assigned_to, ct.contact_number, showPhones)}` : '';
    const line = cleanText(
      `Case ${ct.case_no || ct.ref_no}${client ? ` (${client})` : ''}: ${ct.title} - Completed${resp}`
    );
    todaysLines.push(line);
    completedItems.push({ label: line });
  }

  const loggedInstantIds = new Set<number>();
  for (const il of todayInstantLogs) {
    loggedInstantIds.add(il.task_id);
    const prefix = formatInstantPrefix(il);
    if (il.outcome === 'completed') {
      const line = cleanText(
        `${prefix}${il.task_title}${il.findings ? ` — Output: ${il.findings}` : ''} (Completed)`
      );
      todaysLines.push(line);
      completedItems.push({ label: line });
    } else {
      const targetDate = il.next_concern_date || nextWorkingDate;
      const targetDisplay = formatDateDMY(targetDate);
      const nextPart = il.next_step
        ? ` | Next (${targetDisplay}): ${il.next_step}`
        : ` (Carried Forward to ${targetDisplay})`;
      const line = cleanText(
        `${prefix}${il.task_title}${il.findings ? ` — Findings: ${il.findings}` : ''}${nextPart}`
      );
      todaysLines.push(line);
      partialItems.push({ label: line, outcome: 'partial' });
    }
  }

  for (const inst of todayInstantCreated) {
    if (loggedInstantIds.has(inst.id)) continue;
    const prefix = formatInstantPrefix(inst);
    const isDone = inst.status === 'completed';
    const targetDate = inst.carry_forward_date || nextWorkingDate;
    const targetDisplay = formatDateDMY(targetDate);
    const nextPart =
      !isDone && inst.next_step
        ? ` | Next (${targetDisplay}): ${inst.next_step}`
        : isDone
          ? ' (Completed)'
          : ' (In Progress — Carry Forward)';
    const line = cleanText(
      `${prefix}${inst.title}${inst.findings ? ` — Output: ${inst.findings}` : ''}${nextPart}`
    );
    todaysLines.push(line);
    if (isDone) completedItems.push({ label: line });
    else partialItems.push({ label: line, outcome: 'partial' });
  }

  // Tomorrow's Plan (Clean prose, NO bracketed tags, ALWAYS shows active responsible person, ordered High > Medium > Low):
  const priorityRank: Record<Priority, number> = { High: 1, Medium: 2, Low: 3 };
  const activeProjects = db
    .prepare("SELECT * FROM projects WHERE status = 'active' AND lifecycle_stage IN ('upcoming', 'in_progress')")
    .all() as Array<{ id: number; project_code: string; title: string; priority: Priority; has_multiple_sites: number }>;

  activeProjects.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority] || a.id - b.id);

  const latestHandoverStmt = db.prepare(
    `SELECT handover_to, handover_contact FROM task_progress_logs
     WHERE task_id = ? AND handover_to != ''
     ORDER BY log_date DESC, id DESC LIMIT 1`
  );

  const tomorrowPlanItems: Array<{ priority: Priority; text: string }> = [];

  for (const proj of activeProjects) {
    const tasks = db
      .prepare(
        `SELECT pt.*, ps.site_name
         FROM project_tasks pt
         LEFT JOIN project_sites ps ON ps.id = pt.site_id
         WHERE pt.project_id = ? AND pt.status != 'completed'
         ORDER BY CASE WHEN pt.task_scope = 'combined' THEN 0 ELSE 1 END, pt.sequence_order ASC, pt.id ASC`
      )
      .all(proj.id) as Array<{
      id: number;
      site_id: number | null;
      task_scope?: string;
      site_name: string | null;
      title: string;
      status: string;
      assigned_to: string;
      assigned_contact: string;
    }>;

    if (tasks.length === 0) continue;

    const formatTaskTomorrow = (t: (typeof tasks)[number]) => {
      const latestHandover = latestHandoverStmt.get(t.id) as
        | { handover_to: string; handover_contact: string }
        | undefined;
      const respName = (t.assigned_to || '').trim() || (latestHandover?.handover_to || '').trim();
      const respPhone = (t.assigned_to || '').trim()
        ? (t.assigned_contact || '').trim()
        : (latestHandover?.handover_contact || '').trim();
      const siteLabel = t.site_name ? ` (${t.site_name})` : '';
      return cleanText(
        `${proj.title}${siteLabel}: ${t.title} — ${formatResponsibleLabel(respName, respPhone, showPhones)}`
      );
    };

    if (proj.has_multiple_sites) {
      // Immediate next pending task for Combined Work AND individually per active Site
      const seenScopeKey = new Set<string>();
      for (const t of tasks) {
        const key = t.site_id ? `site:${t.site_id}` : 'proj:combined';
        if (seenScopeKey.has(key)) continue;
        seenScopeKey.add(key);
        tomorrowPlanItems.push({
          priority: proj.priority,
          text: formatTaskTomorrow(t),
        });
      }
    } else {
      tomorrowPlanItems.push({
        priority: proj.priority,
        text: formatTaskTomorrow(tasks[0]),
      });
    }
  }

  // Court cases with hearing on nextWorkingDate
  const upcomingHearings = db
    .prepare(
      `SELECT ref_no, case_no, court_no, case_name, represented_party_names, short_details,
              counsel_type, assigned_person, assigned_contact,
              assistant_role, assistant_name, assistant_contact, assistants_json, next_hearing_date
       FROM court_cases
       WHERE status = 'ongoing' AND lifecycle_stage IN ('upcoming', 'in_progress') AND next_hearing_date = ?`
    )
    .all(nextWorkingDate) as Array<{
    ref_no: string;
    case_no: string;
    court_no: string;
    case_name: string;
    represented_party_names: string;
    short_details: string;
    counsel_type: string;
    assigned_person: string;
    assigned_contact: string;
    assistant_role: string;
    assistant_name: string;
    assistant_contact: string;
    assistants_json: string;
    next_hearing_date: string;
  }>;

  for (const hc of upcomingHearings) {
    const clientLabel = (hc.represented_party_names || hc.case_name || hc.short_details || '').trim();
    const advSuffix = formatAdvocateSuffix(
      hc.counsel_type,
      hc.assigned_person,
      hc.assigned_contact,
      hc.assistant_role,
      hc.assistant_name,
      hc.assistant_contact,
      hc.assistants_json,
      showPhones
    );
    tomorrowPlanItems.push({
      priority: 'High',
      text: cleanText(
        `Hearing Case ${hc.case_no} (Court ${hc.court_no})${clientLabel ? ` — Client: ${clientLabel}` : ''} - Attend hearing${advSuffix}`
      ),
    });
  }

  // Open Ongoing Case Tasks due on or before nextWorkingDate (or undated on active ongoing cases), WITH Case No & Client Name
  const openCaseTasks = db
    .prepare(
      `SELECT cct.title, cct.task_type, cct.due_date, cct.assigned_to, cct.contact_number,
              cc.ref_no, cc.case_no, cc.case_name, cc.represented_party_names,
              cc.counsel_type as case_counsel_type,
              cc.assigned_person as case_assigned_person, cc.assigned_contact as case_assigned_contact,
              cc.assistant_role as case_assistant_role, cc.assistant_name as case_assistant_name,
              cc.assistant_contact as case_assistant_contact, cc.assistants_json as case_assistants_json
       FROM court_case_tasks cct
       JOIN court_cases cc ON cc.id = cct.case_id
       WHERE cc.status = 'ongoing'
         AND cc.lifecycle_stage IN ('upcoming', 'in_progress')
         AND cct.status NOT IN ('done', 'collected')
         AND (cct.due_date = '' OR cct.due_date <= ?)
       ORDER BY CASE WHEN cct.due_date = '' THEN 1 ELSE 0 END, cct.due_date ASC, cct.id ASC`
    )
    .all(nextWorkingDate) as Array<{
    title: string;
    task_type: string;
    due_date: string;
    assigned_to: string;
    contact_number: string;
    ref_no: string;
    case_no: string;
    case_name: string;
    represented_party_names: string;
    case_counsel_type: string;
    case_assigned_person: string;
    case_assigned_contact: string;
    case_assistant_role: string;
    case_assistant_name: string;
    case_assistant_contact: string;
    case_assistants_json: string;
  }>;

  for (const ct of openCaseTasks) {
    const clientName = (ct.represented_party_names || ct.case_name || '').trim();
    const taskSuffix = ct.assigned_to?.trim()
      ? ` — ${formatResponsibleLabel(ct.assigned_to, ct.contact_number, showPhones)}`
      : formatAdvocateSuffix(
          ct.case_counsel_type,
          ct.case_assigned_person,
          ct.case_assigned_contact,
          ct.case_assistant_role,
          ct.case_assistant_name,
          ct.case_assistant_contact,
          ct.case_assistants_json,
          showPhones
        );
    const dueTag = ct.due_date ? ` (Due: ${formatDateDMY(ct.due_date)})` : '';
    const typeTag = ct.task_type?.trim() ? `${ct.task_type.trim()}: ` : '';
    tomorrowPlanItems.push({
      priority: 'High',
      text: cleanText(
        `Case ${ct.case_no || ct.ref_no}${clientName ? ` — Client: ${clientName}` : ''}: ${typeTag}${ct.title}${dueTag}${taskSuffix}`
      ),
    });
  }

  // Pending / Carried-over Instant Tasks due on or before nextWorkingDate (including linked Case / Project context)
  const pendingInstant = db
    .prepare(
      `SELECT it.title, it.priority, it.findings, it.next_step, it.carry_forward_date, it.work_date,
              it.linked_type, it.linked_id,
              cc.ref_no as case_ref, cc.case_no, cc.case_name, cc.represented_party_names,
              p.title as project_title
       FROM instant_tasks it
       LEFT JOIN court_cases cc ON it.linked_type = 'court_case' AND cc.id = it.linked_id
       LEFT JOIN projects p ON it.linked_type = 'project' AND p.id = it.linked_id
       WHERE it.status != 'completed'
         AND COALESCE(NULLIF(it.carry_forward_date, ''), it.work_date) <= ?
         AND (
           it.linked_case_task_id IS NULL
           OR NOT EXISTS (
             SELECT 1 FROM court_case_tasks cct
             JOIN court_cases cc2 ON cc2.id = cct.case_id
             WHERE cct.id = it.linked_case_task_id
               AND cc2.status = 'ongoing'
               AND cc2.lifecycle_stage IN ('upcoming', 'in_progress')
               AND cct.status NOT IN ('done', 'collected')
               AND (cct.due_date = '' OR cct.due_date <= ?)
           )
         )
       ORDER BY CASE it.priority WHEN 'High' THEN 1 WHEN 'Medium' THEN 2 ELSE 3 END, it.id ASC`
    )
    .all(nextWorkingDate, nextWorkingDate) as Array<{
    title: string;
    priority: Priority;
    findings: string;
    next_step: string;
    carry_forward_date: string;
    work_date: string;
    linked_type: string;
    linked_id: number | null;
    case_ref: string | null;
    case_no: string | null;
    case_name: string | null;
    represented_party_names: string | null;
    project_title: string | null;
  }>;

  for (const inst of pendingInstant) {
    const prefix = formatInstantPrefix(inst);
    const nextPart = inst.next_step ? ` — Next: ${inst.next_step}` : '';
    const findingsPart = inst.findings ? ` (Last output: ${inst.findings})` : '';
    tomorrowPlanItems.push({
      priority: inst.priority,
      text: cleanText(`${prefix}${inst.title}${nextPart}${findingsPart}`),
    });
  }

  tomorrowPlanItems.sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]);

  const todayFormatted =
    todaysLines.length > 0
      ? todaysLines.map((l, idx) => `${idx + 1}. ${l}`).join('\n')
      : '1. Routine office review and follow-up completed.';

  const tomorrowFormatted =
    tomorrowPlanItems.length > 0
      ? tomorrowPlanItems.map((item, idx) => `${idx + 1}. ${item.text}`).join('\n')
      : '1. Review active projects, hearings, and compliance calendar.';

  const formattedText = [
    `Todays Task (${formatHumanDate(closeDate)})`,
    todayFormatted,
    '',
    `Tomorrows Plan (${formatHumanDate(nextWorkingDate)})`,
    tomorrowFormatted,
  ].join('\n');

  return {
    closeDate,
    nextWorkingDate,
    todaysLines,
    tomorrowPlanLines: tomorrowPlanItems.map((x) => x.text),
    completedItems,
    partialItems,
    formattedText,
  };
}

// ---------- AUTH ROUTES ----------
app.get('/api/auth/status', (_req, res) => {
  res.json({
    configured: isMasterPasswordConfigured(),
    envManaged: isEnvMasterPasswordConfigured(),
  });
});

app.post('/api/auth/setup', (req, res) => {
  const { password } = req.body || {};
  const result = setupInitialMasterPassword(password);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  const session = issueUnlockToken();
  res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/auth/verify', (req, res) => {
  const { password } = req.body || {};
  if (!verifyMasterPassword(password)) {
    res.status(401).json({ error: 'Incorrect master password.' });
    return;
  }
  const session = issueUnlockToken();
  res.json({ ok: true, token: session.token, expiresAt: session.expiresAt });
});

app.post('/api/auth/change', (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  const result = changeMasterPassword(currentPassword, newPassword);
  if (!result.ok) {
    res.status(400).json({ error: result.error });
    return;
  }
  scheduleDriveSnapshot('password_changed');
  res.json({ ok: true });
});

// ---------- BOOTSTRAP & SEARCH ----------
app.get('/api/bootstrap', (_req, res) => {
  res.json(buildBootstrapPayload());
});

app.get('/api/search', (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) {
    res.json({ cases: [], projects: [], companies: [], documents: [], instantTasks: [] });
    return;
  }
  const like = `%${q}%`;
  const cases = db
    .prepare(
      `SELECT DISTINCT cc.* FROM court_cases cc
       LEFT JOIN court_case_parties ccp ON ccp.case_id = cc.id
       WHERE cc.ref_no LIKE ? OR cc.case_no LIKE ? OR cc.court_no LIKE ? OR cc.case_name LIKE ?
          OR cc.thana_name LIKE ? OR cc.thana_case_no LIKE ? OR cc.case_prefix LIKE ? OR cc.court_level LIKE ?
          OR cc.legal_sections_json LIKE ?
          OR cc.short_details LIKE ? OR cc.assigned_person LIKE ? OR cc.assigned_contact LIKE ?
          OR cc.assistant_name LIKE ? OR cc.assistant_contact LIKE ? OR cc.assistants_json LIKE ?
          OR ccp.party_name LIKE ? OR ccp.contact_number LIKE ?
       LIMIT 20`
    )
    .all(like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like, like);

  const projects = db
    .prepare(
      `SELECT * FROM projects
       WHERE project_code LIKE ? OR title LIKE ? OR category LIKE ? OR client_name LIKE ? OR client_contact LIKE ?
       LIMIT 20`
    )
    .all(like, like, like, like, like);

  const companies = db
    .prepare(
      `SELECT * FROM companies
       WHERE company_code LIKE ? OR name LIKE ? OR proprietor_name LIKE ? OR etin LIKE ? OR bin LIKE ? OR trade_license_no LIKE ? OR contact_person LIKE ? OR contact_number LIKE ?
       LIMIT 20`
    )
    .all(like, like, like, like, like, like, like, like);

  const documents = db
    .prepare(
      `SELECT * FROM documents
       WHERE raw_name LIKE ? OR formatted_filename LIKE ? OR doc_category LIKE ?
       LIMIT 20`
    )
    .all(like, like, like);

  const instantTasks = db
    .prepare(
      `SELECT * FROM instant_tasks
       WHERE title LIKE ? OR requested_by LIKE ? OR assigned_to LIKE ? OR contact_number LIKE ?
       LIMIT 20`
    )
    .all(like, like, like, like);

  res.json({ cases, projects, companies, documents, instantTasks });
});

// ---------- SETTINGS, NETWORK & DRIVE SNAPSHOT ----------
app.get('/api/settings', (_req, res) => {
  res.json(getSettings());
});

app.put('/api/settings', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const {
    workspaceDir,
    excludeSaturday,
    confirmPdfOptimization,
    defaultPaperTarget,
    defaultOptimizationMode,
    languageDefault,
    defaultPriority,
    autoTransferOnHandover,
    showContactsInReport,
    showHearingSuggestions,
    autoCleanSpelling,
    nbrPersonalTaxMonthDay,
  } = req.body || {};

  if (typeof workspaceDir === 'string' && workspaceDir.trim()) {
    const verifiedDir = ensureWorkspaceStructure(workspaceDir.trim());
    updateSetting('workspaceDir', verifiedDir);
  }
  if (typeof excludeSaturday === 'boolean') updateSetting('excludeSaturday', String(excludeSaturday));
  if (typeof confirmPdfOptimization === 'boolean') {
    updateSetting('confirmPdfOptimization', String(confirmPdfOptimization));
  }
  if (defaultPaperTarget && ['A4', 'Legal', 'Original'].includes(defaultPaperTarget)) {
    updateSetting('defaultPaperTarget', defaultPaperTarget);
  }
  if (
    defaultOptimizationMode &&
    ['print_safe_crisp', 'balanced_compact', 'high_compression'].includes(defaultOptimizationMode)
  ) {
    updateSetting('defaultOptimizationMode', defaultOptimizationMode);
  }
  if (languageDefault && ['en', 'bn'].includes(languageDefault)) {
    updateSetting('languageDefault', languageDefault);
  }
  if (defaultPriority && ['High', 'Medium', 'Low'].includes(defaultPriority)) {
    updateSetting('defaultPriority', defaultPriority);
  }
  if (typeof autoTransferOnHandover === 'boolean') {
    updateSetting('autoTransferOnHandover', String(autoTransferOnHandover));
  }
  if (typeof showContactsInReport === 'boolean') {
    updateSetting('showContactsInReport', String(showContactsInReport));
  }
  if (typeof showHearingSuggestions === 'boolean') {
    updateSetting('showHearingSuggestions', String(showHearingSuggestions));
  }
  if (typeof autoCleanSpelling === 'boolean') {
    updateSetting('autoCleanSpelling', String(autoCleanSpelling));
  }
  if (typeof nbrPersonalTaxMonthDay === 'string' && /^\d{2}-\d{2}$/.test(nbrPersonalTaxMonthDay.trim())) {
    updateSetting('nbrPersonalTaxMonthDay', nbrPersonalTaxMonthDay.trim());
  }

  logAudit('settings', 'update_settings', 'settings', 'app', 'Updated Smart Settings & Preferences');
  scheduleDriveSnapshot('settings_updated');
  res.json(getSettings());
});

app.get('/api/health', (_req, res) => {
  const settings = getSettings();
  res.json({
    ok: true,
    dataDir: DATA_DIR,
    dbPath: DB_FILE_PATH,
    workspaceDir: settings.workspaceDir,
    lastSnapshotAt: settings.lastSnapshotAt || '',
    autoRestored: getLastAutoRestoreInfo(),
    localDbEmpty: isLocalDatabaseEmpty(),
  });
});

app.post('/api/system/detect-drive-folder', (_req, res) => {
  try {
    res.json(detectGoogleDriveManagementDir());
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Folder detection failed.' });
  }
});

app.post('/api/system/check-folder-backup', (req, res) => {
  try {
    const rawPath = String(req.body?.folderPath || '').trim();
    if (!rawPath) {
      res.status(400).json({ error: 'Folder path is required.' });
      return;
    }
    const resolved = path.resolve(rawPath);
    // Support user pointing at either Office/ or Office/Management/
    const mgmtCandidate =
      path.basename(resolved).toLowerCase() === 'management' ? resolved : path.join(resolved, 'Management');
    const snapDirect = findBestWorkspaceSnapshot(resolved);
    const snapNested = snapDirect ? null : findBestWorkspaceSnapshot(mgmtCandidate);
    const snapPath = snapDirect || snapNested;
    const effectiveDir = snapDirect ? resolved : snapNested ? mgmtCandidate : resolved;

    if (!snapPath) {
      res.json({
        found: false,
        effectiveDir,
        localDbEmpty: isLocalDatabaseEmpty(),
      });
      return;
    }
    const info = inspectSnapshotFile(snapPath);
    res.json({
      found: info.valid,
      effectiveDir,
      localDbEmpty: isLocalDatabaseEmpty(),
      snapshot: info,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Could not inspect folder.' });
  }
});

app.post('/api/system/auto-restore-from-folder', (req, res) => {
  try {
    if (!isLocalDatabaseEmpty()) {
      res.status(403).json({
        error: 'Local database already contains data. Use Settings -> Drive & PDF -> Restore with Master Password.',
      });
      return;
    }
    const rawPath = String(req.body?.folderPath || '').trim();
    if (!rawPath) {
      res.status(400).json({ error: 'Please select your Management backup folder path.' });
      return;
    }
    const resolved = path.resolve(rawPath);
    const mgmtCandidate =
      path.basename(resolved).toLowerCase() === 'management' ? resolved : path.join(resolved, 'Management');
    const snapDirect = findBestWorkspaceSnapshot(resolved);
    const snapNested = snapDirect ? null : findBestWorkspaceSnapshot(mgmtCandidate);
    const snapPath = snapDirect || snapNested;
    const effectiveDir = snapDirect ? resolved : snapNested ? mgmtCandidate : mgmtCandidate;

    if (!snapPath) {
      res.status(404).json({
        error: `No backup snapshot found in ${effectiveDir}\\06_DB_Snapshots\\`,
      });
      return;
    }
    const result = restoreFromSqliteSnapshot(snapPath, {
      includeSettings: true,
      includeAuditLogs: true,
      preserveWorkspaceDir: effectiveDir,
      skipEmergencyBackup: true,
    });
    res.json({ ok: true, workspaceDir: effectiveDir, ...result });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Auto-restore failed.' });
  }
});

app.post('/api/system/shutdown-backup', (_req, res) => {
  try {
    const snap = createDriveSnapshot('app_close');
    res.json({ ok: true, ...snap });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Shutdown backup failed.' });
  }
});

app.get('/api/system/network-info', (_req, res) => {
  res.json({
    port: PORT,
    laptopOnly: true,
    dataDir: DATA_DIR,
    dbPath: DB_FILE_PATH,
    settings: getSettings(),
  });
});

app.post('/api/system/snapshot', (_req, res) => {
  try {
    const snap = createDriveSnapshot('manual');
    logAudit('settings', 'drive_snapshot', 'workspace', 'snapshot', 'Created clean Google Drive SQLite + JSON snapshot', snap);
    res.json({ ok: true, ...snap, settings: getSettings() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Snapshot failed' });
  }
});

app.get('/api/system/snapshots', (_req, res) => {
  try {
    const settings = getSettings();
    const snapshots = listDriveSnapshots(settings.workspaceDir);
    const documentHealth = verifyWorkspaceDocuments();
    const aiConfigured = Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim());
    res.json({
      workspaceDir: settings.workspaceDir,
      snapshots,
      documentHealth,
      aiConfigured,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list snapshots' });
  }
});

app.post('/api/system/restore-snapshot', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  try {
    const { filename, snapshotPath } = req.body || {};
    const settings = getSettings();
    const candidate = snapshotPath
      ? String(snapshotPath).trim()
      : filename
        ? resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.snapshots, String(filename).trim()))
        : '';
    if (!candidate) {
      res.status(400).json({ error: 'Snapshot filename or path is required.' });
      return;
    }
    const result = restoreFromSqliteSnapshot(candidate);
    const docHealth = verifyWorkspaceDocuments();
    logAudit(
      'settings',
      'restore_snapshot',
      'workspace',
      'restore',
      `Restored workspace database from ${path.basename(result.restoredFrom)} (${result.counts.courtCases} cases, ${result.counts.companies} companies, ${result.counts.projects} projects)`
    );
    res.json({ ok: true, ...result, documentHealth: docHealth });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Snapshot restore failed.' });
  }
});

// ---------- GEMINI AI AUTOMATION SUITE (SERVER-SIDE ONLY) ----------
app.post('/api/ai/ocr-extract', upload.single('file'), async (req, res) => {
  try {
    let buffer: Buffer | null = req.file?.buffer || null;
    let mimeType = req.file?.mimetype || '';
    let originalName = req.file?.originalname || '';
    const targetScope = (['court_case', 'company', 'project', 'general'].includes(String(req.body?.target_scope))
      ? String(req.body?.target_scope)
      : 'general') as 'court_case' | 'company' | 'project' | 'general';

    if (!buffer && req.body?.document_id) {
      const doc = db
        .prepare('SELECT formatted_filename, relative_path, mime_type FROM documents WHERE id = ?')
        .get(Number(req.body.document_id)) as
        | { formatted_filename: string; relative_path: string; mime_type: string }
        | undefined;
      if (doc) {
        const fullPath = resolveSafeWorkspacePath(getSettings().workspaceDir, doc.relative_path);
        if (fs.existsSync(fullPath)) {
          buffer = fs.readFileSync(fullPath);
          mimeType = doc.mime_type;
          originalName = doc.formatted_filename;
        }
      }
    }

    if (!buffer) {
      res.status(400).json({ error: 'Upload a PDF/image file or select an existing document for AI OCR.' });
      return;
    }

    const extracted = await extractDocumentMetadataWithAi({ buffer, mimeType, originalName, targetScope });
    res.json({ ok: true, extracted });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI OCR extraction failed.' });
  }
});

app.post('/api/ai/draft', async (req, res) => {
  try {
    const {
      kind = 'custom_legal',
      language = 'en',
      context_text = '',
      instructions = '',
      fields = [],
    } = req.body || {};
    const cleanFields = Array.isArray(fields)
      ? fields
          .filter((f: any) => f && typeof f.label === 'string')
          .map((f: any) => ({
            label: String(f.label).trim(),
            value: String(f.value || '').trim(),
            optional: Boolean(f.optional),
          }))
      : [];
    const result = await draftLegalOrComplianceDocWithAi({
      kind,
      language: ['en', 'bn', 'bilingual'].includes(language) ? language : 'en',
      contextText: String(context_text || ''),
      instructions: String(instructions || ''),
      fields: cleanFields,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI draft generation failed.' });
  }
});

app.post('/api/ai/draft-email', async (req, res) => {
  try {
    const body = req.body || {};
    const mode = ['compose', 'reply', 'polish'].includes(body.mode) ? body.mode : 'compose';
    const language = ['en', 'bn', 'bilingual'].includes(body.language) ? body.language : 'en';
    const tone = ['formal', 'concise', 'friendly'].includes(body.tone) ? body.tone : 'formal';
    const prompt = String(body.prompt || '').trim();
    const currentBody = String(body.currentBody || '').trim();
    if (!prompt && !currentBody && !body.replyTo) {
      res.status(400).json({ error: 'Please write a short instruction or email draft for AI to work on.' });
      return;
    }
    const result = await draftEmailWithAi({
      mode,
      prompt,
      language,
      tone,
      recipientNameOrEmail: body.recipientNameOrEmail ? String(body.recipientNameOrEmail) : undefined,
      currentSubject: body.currentSubject ? String(body.currentSubject) : undefined,
      currentBody: body.currentBody ? String(body.currentBody) : undefined,
      replyTo: body.replyTo && typeof body.replyTo === 'object' ? {
        from: String(body.replyTo.from || ''),
        subject: String(body.replyTo.subject || ''),
        bodyExcerpt: String(body.replyTo.bodyExcerpt || ''),
      } : undefined,
      officeContext: body.officeContext ? String(body.officeContext) : undefined,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI email generation failed.' });
  }
});

app.post('/api/ai/daily-brief', async (req, res) => {
  try {
    const today = normalizeDateYmd(req.body?.date) || new Date().toISOString().slice(0, 10);
    const preview = computeDayClosePreview(today);
    const upcomingCases = db
      .prepare(
        `SELECT ref_no, case_no, thana_case_no, court_no, case_name, next_hearing_date, lifecycle_stage
         FROM court_cases
         WHERE status = 'ongoing' AND next_hearing_date != ''
         ORDER BY next_hearing_date ASC LIMIT 12`
      )
      .all() as any[];
    const companies = db
      .prepare(
        `SELECT company_code, name, company_type, next_agm_due_date, audit_report_due_date, schedule_x_due_date, corp_tax_due_date, trade_license_expiry, personal_tax_due_date
         FROM companies LIMIT 20`
      )
      .all() as any[];
    const pendingProjects = db
      .prepare(
        `SELECT project_code, short_code, title, priority, due_date, lifecycle_stage
         FROM projects WHERE status = 'active' ORDER BY due_date ASC LIMIT 10`
      )
      .all() as any[];

    const contextSummary = [
      `Date: ${formatDateDMY(today)}`,
      `Today's Completed / Partial Summary:\n${preview.formattedText}`,
      `Upcoming Court Hearings:\n${upcomingCases
        .map((c) => `- ${c.case_no || c.thana_case_no || c.ref_no} (${c.court_no || '-'}) | Next: ${formatDateDMY(c.next_hearing_date)} | ${c.case_name}`)
        .join('\n') || 'None'}`,
      `Companies & Deadlines:\n${companies
        .map(
          (co) =>
            `- ${co.name} (${co.company_type}): TL=${formatDateDMY(co.trade_license_expiry) || '-'}, AGM=${formatDateDMY(co.next_agm_due_date) || '-'}, Tax=${formatDateDMY(co.corp_tax_due_date || co.personal_tax_due_date) || '-'}`
        )
        .join('\n') || 'None'}`,
      `Active Projects:\n${pendingProjects
        .map((p) => `- [${p.short_code || p.project_code}] ${p.title} (${p.priority}) Due: ${formatDateDMY(p.due_date) || '-'}`)
        .join('\n') || 'None'}`,
    ].join('\n\n');

    const brief = await generateDailyBriefWithAi(contextSummary);
    res.json({ ok: true, ...brief });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI daily brief failed.' });
  }
});

app.post('/api/ai/polish-report', async (req, res) => {
  try {
    const { raw_text = '', mode = 'whatsapp' } = req.body || {};
    if (!String(raw_text).trim()) {
      res.status(400).json({ error: 'Report text is required.' });
      return;
    }
    const polished = await polishReportWithAi({
      rawText: String(raw_text),
      mode: ['whatsapp', 'executive_email', 'bilingual'].includes(mode) ? mode : 'whatsapp',
    });
    res.json({ ok: true, ...polished });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI report polish failed.' });
  }
});

app.post('/api/ai/explain-law', async (req, res) => {
  try {
    const { act_name = 'Penal Code 1860', section_code = '' } = req.body || {};
    if (!String(section_code).trim()) {
      res.status(400).json({ error: 'Section number is required.' });
      return;
    }
    const explanation = await explainBdLawSectionWithAi({
      actName: String(act_name).trim(),
      sectionCode: String(section_code).trim(),
    });
    res.json({ ok: true, explanation });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI law explanation failed.' });
  }
});

app.post('/api/ai/categorize-project', async (req, res) => {
  try {
    const { title = '', notes = '', client_name = '' } = req.body || {};
    if (!String(title).trim() && !String(notes).trim()) {
      res.status(400).json({ error: 'Project title or notes are required for AI categorization.' });
      return;
    }
    const stats = db
      .prepare(
        `SELECT COALESCE(NULLIF(TRIM(category), ''), 'General Project') AS category, COUNT(*) AS count
         FROM projects GROUP BY category ORDER BY count DESC`
      )
      .all() as Array<{ category: string; count: number }>;

    const result = await categorizeProjectWithAi({
      title: String(title).trim(),
      notes: String(notes).trim(),
      clientName: String(client_name).trim(),
      categoryStats: stats,
    });
    res.json({ ok: true, ...result });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'AI project categorization failed.' });
  }
});

// ---------- COURT CASES ----------
app.post('/api/court-cases', (req, res) => {
  const {
    ref_no,
    case_prefix,
    case_no,
    court_level,
    court_no,
    thana_name,
    thana_case_no,
    thana_case_date,
    case_name,
    short_details,
    represented_side,
    represented_party_names,
    docs_receipt_date,
    entry_date,
    next_hearing_date,
    counsel_type,
    assigned_person,
    assigned_contact,
    assistant_role,
    assistant_name,
    assistant_contact,
    assistants,
    assistants_json,
    legal_sections,
    legal_sections_json,
    company_matter_steps_json,
    company_id,
    status,
    lifecycle_stage,
    closed_reason,
    notes,
    parties,
    initial_hearing_update,
  } = req.body || {};

  const cleanEntryDate = normalizeDateYmd(entry_date);
  const cleanDocsReceipt = normalizeDateYmd(docs_receipt_date);
  const cleanThanaDate = normalizeDateYmd(thana_case_date);
  const cleanThanaName = String(thana_name || '').trim();
  const cleanThanaCaseNo = String(thana_case_no || '').trim();
  const cleanPrefix = String(case_prefix || '').trim();

  const sanitized = sanitizePartiesAndClientSide(parties, represented_side, represented_party_names);

  let stage = ['upcoming', 'in_progress', 'completed', 'closed'].includes(lifecycle_stage)
    ? lifecycle_stage
    : 'in_progress';
  // Entering a Case Filing / Entry Date automatically moves an Upcoming case into In Progress
  if (stage === 'upcoming' && cleanEntryDate) {
    stage = 'in_progress';
  }

  // Upcoming (Documents Receipt stage) does NOT take Case No, Case Type, Court Forum, or Sections yet — only client/party name + receipt date + details
  const resolvedCourtLevel =
    stage === 'upcoming' ? '' : String(court_level || '').trim() || 'cmm';
  const effectivePrefix = stage === 'upcoming' ? '' : cleanPrefix;
  const sectionsNormalized =
    stage === 'upcoming'
      ? { list: [], json: '[]' }
      : normalizeLegalSectionsPayload(legal_sections, legal_sections_json);

  // Build effective case_no with prefix if user entered plain number and selected a prefix
  let rawCaseNo = stage === 'upcoming' ? '' : String(case_no || '').trim();
  if (stage !== 'upcoming') {
    if (!rawCaseNo && resolvedCourtLevel === 'thana' && cleanThanaCaseNo) {
      rawCaseNo = cleanThanaCaseNo;
    } else if (
      rawCaseNo &&
      effectivePrefix &&
      effectivePrefix !== 'Custom' &&
      effectivePrefix !== 'Numeric' &&
      effectivePrefix !== 'Thana FIR' &&
      !rawCaseNo.toLowerCase().startsWith(effectivePrefix.toLowerCase())
    ) {
      rawCaseNo = `${effectivePrefix} ${rawCaseNo}`;
    }
  }

  let parsed: { valid: boolean; caseNo: string; year: number; error?: string };
  if (stage === 'upcoming') {
    if (sanitized.parties.length === 0 && !sanitized.representedPartyNames.trim()) {
      res.status(400).json({ error: 'For Upcoming (Documents Receipt), Our Client / Party Name is required.' });
      return;
    }
    parsed = { valid: true, caseNo: '', year: new Date().getFullYear() };
  } else {
    if (!rawCaseNo && resolvedCourtLevel !== 'thana') {
      res.status(400).json({ error: 'Case No and Court No are required for filed / active cases.' });
      return;
    }
    parsed = parseCaseNoYear(rawCaseNo, {
      courtLevel: resolvedCourtLevel,
      thanaCaseDate: cleanThanaDate,
      casePrefix: effectivePrefix,
    });
    if (!parsed.valid) {
      res.status(400).json({ error: parsed.error });
      return;
    }
  }

  let resolvedCourtNo = stage === 'upcoming' ? '' : String(court_no || '').trim();
  if (stage !== 'upcoming' && !resolvedCourtNo && resolvedCourtLevel === 'thana' && cleanThanaName) {
    resolvedCourtNo = `${cleanThanaName} Thana`;
  }
  if (stage !== 'upcoming' && !resolvedCourtNo) {
    res.status(400).json({ error: 'Court No (or Thana Name for Thana FIR) is required for filed / active cases.' });
    return;
  }

  if (stage === 'in_progress') {
    if (!String(assigned_person || '').trim()) {
      res.status(400).json({
        error: 'For an In Progress case, Advocate or Barrister name must be assigned.',
      });
      return;
    }
    if (sectionsNormalized.list.length === 0) {
      res.status(400).json({
        error: 'For an In Progress case, please add at least one Law / Section (ধারা) under which the case is filed.',
      });
      return;
    }
    if (parsed.year >= 2027 && !cleanEntryDate) {
      res.status(400).json({
        error: `Case year ${parsed.year} (>= 2027): Case Entry / 1st Hearing Date is mandatory.`,
      });
      return;
    }
  }

  const requestedCustomRef = Boolean(ref_no && String(ref_no).trim());
  let overrideMapJson = '{}';
  if (requestedCustomRef) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({ error: 'Master Password is required to manually override auto-generated Case Ref No.' });
      return;
    }
    overrideMapJson = mergeManualOverridesJson('{}', { ref_no: String(ref_no).trim() });
  }

  const finalRef = requestedCustomRef
    ? String(ref_no).trim()
    : generateAutoCode('REF', 'court_cases', 'ref_no');
  const mappedStatus = status || (stage === 'completed' || stage === 'closed' ? 'disposed' : 'ongoing');

  const cleanShortDetails = cleanReportText(String(short_details || '').trim());
  const resolvedCaseName = cleanReportText(
    resolveCourtCaseTitle(String(case_name || ''), cleanShortDetails, sanitized.parties, parsed.caseNo || cleanThanaCaseNo || finalRef)
  );
  const finalCounselType = counsel_type === 'Barrister' ? 'Barrister' : 'Advocate';
  const support = normalizeAssistantsPayload(
    assistants,
    assistants_json,
    assistant_role,
    assistant_name,
    assistant_contact
  );

  const now = new Date().toISOString();
  const finalDocsReceipt = cleanDocsReceipt || (stage === 'upcoming' ? now.slice(0, 10) : '');
  const info = db
    .prepare(
      `INSERT INTO court_cases (
        ref_no, case_prefix, case_no, case_year, court_level, court_no,
        thana_name, thana_case_no, thana_case_date,
        case_name, short_details, represented_side, represented_party_names,
        docs_receipt_date, entry_date, next_hearing_date, counsel_type, assigned_person, assigned_contact,
        assistant_role, assistant_name, assistant_contact, assistants_json, legal_sections_json, company_matter_steps_json,
        company_id, status, lifecycle_stage, closed_reason, notes, manual_overrides_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      finalRef,
      effectivePrefix,
      parsed.caseNo,
      parsed.year,
      resolvedCourtLevel,
      resolvedCourtNo,
      stage === 'upcoming' ? '' : cleanThanaName,
      stage === 'upcoming' ? '' : cleanThanaCaseNo,
      stage === 'upcoming' ? '' : cleanThanaDate,
      resolvedCaseName,
      cleanShortDetails,
      sanitized.representedSide,
      sanitized.representedPartyNames,
      finalDocsReceipt,
      cleanEntryDate,
      normalizeDateYmd(next_hearing_date),
      finalCounselType,
      String(assigned_person || '').trim(),
      String(assigned_contact || '').trim(),
      support.firstRole,
      support.firstName,
      support.firstContact,
      support.json,
      sectionsNormalized.json,
      typeof company_matter_steps_json === 'string' && company_matter_steps_json.trim() ? company_matter_steps_json : '{}',
      company_id ? Number(company_id) : null,
      mappedStatus,
      stage,
      String(closed_reason || '').trim(),
      String(notes || '').trim(),
      overrideMapJson,
      now,
      now
    );

  const caseId = Number(info.lastInsertRowid);
  const insertParty = db.prepare(
    'INSERT INTO court_case_parties (case_id, role, party_name, contact_number, is_our_client, notes) VALUES (?, ?, ?, ?, ?, ?)'
  );

  for (const p of sanitized.parties) {
    insertParty.run(caseId, p.role, p.party_name, p.contact_number, p.is_our_client, p.notes);
  }

  // Self-learn any custom case prefix, court forum, court no, or custom law section
  if (stage !== 'upcoming') {
    learnCourtCaseFormats({
      casePrefix: effectivePrefix,
      courtForum: resolvedCourtLevel,
      courtNo: resolvedCourtNo,
      sections: sectionsNormalized.list,
    });
  }

  // On filing (In Progress), entry_date is the 1st Hearing Date
  if (stage !== 'upcoming' && (cleanEntryDate || (initial_hearing_update && String(initial_hearing_update).trim()))) {
    const hearingNote = initial_hearing_update && String(initial_hearing_update).trim()
      ? cleanReportText(String(initial_hearing_update))
      : 'Case filed — 1st hearing held on entry date';
    db.prepare(
      'INSERT INTO court_case_hearings (case_id, hearing_date, task_update, next_hearing_date, is_backfilled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(
      caseId,
      cleanEntryDate || now.slice(0, 10),
      hearingNote,
      normalizeDateYmd(next_hearing_date),
      0,
      now
    );
  }

  logAudit(
    'court_case',
    'create',
    'court_case',
    caseId,
    `Registered court case ${parsed.caseNo || cleanThanaCaseNo || 'Pending Filing'} (Ref: ${finalRef}, Stage: ${stage})`
  );
  scheduleDriveSnapshot('court_case_created');
  res.status(201).json({ id: caseId, ref_no: finalRef });
});

app.put('/api/court-cases/:id', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }

  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }

  const {
    ref_no,
    case_prefix,
    case_no,
    court_level,
    court_no,
    thana_name,
    thana_case_no,
    thana_case_date,
    case_name,
    short_details,
    represented_side,
    represented_party_names,
    docs_receipt_date,
    entry_date,
    next_hearing_date,
    counsel_type,
    assigned_person,
    assigned_contact,
    assistant_role,
    assistant_name,
    assistant_contact,
    assistants,
    assistants_json,
    legal_sections,
    legal_sections_json,
    company_matter_steps_json,
    company_id,
    status,
    lifecycle_stage,
    closed_reason,
    notes,
    parties,
  } = req.body || {};

  const cleanEntryDate = normalizeDateYmd(entry_date ?? existing.entry_date);
  const cleanDocsReceipt = normalizeDateYmd(docs_receipt_date ?? existing.docs_receipt_date);
  const cleanThanaDate = normalizeDateYmd(thana_case_date ?? existing.thana_case_date);
  const cleanThanaName = String(thana_name ?? existing.thana_name ?? '').trim();
  const cleanThanaCaseNo = String(thana_case_no ?? existing.thana_case_no ?? '').trim();
  const cleanPrefix = String(case_prefix ?? existing.case_prefix ?? '').trim();
  const resolvedCourtLevel = String(court_level ?? existing.court_level ?? '').trim() || (lifecycle_stage === 'upcoming' ? '' : 'cmm');

  let stage = ['upcoming', 'in_progress', 'completed', 'closed'].includes(lifecycle_stage)
    ? lifecycle_stage
    : existing.lifecycle_stage || 'in_progress';
  if (stage === 'upcoming' && cleanEntryDate) {
    stage = 'in_progress';
  }

  const sectionsNormalized =
    legal_sections !== undefined || legal_sections_json !== undefined
      ? normalizeLegalSectionsPayload(legal_sections, legal_sections_json)
      : normalizeLegalSectionsPayload(null, existing.legal_sections_json || '[]');

  let rawCaseNo = String(case_no ?? existing.case_no ?? '').trim();
  if (
    rawCaseNo &&
    cleanPrefix &&
    cleanPrefix !== 'Custom' &&
    cleanPrefix !== 'Numeric' &&
    cleanPrefix !== 'Thana FIR' &&
    !rawCaseNo.toLowerCase().startsWith(cleanPrefix.toLowerCase())
  ) {
    rawCaseNo = `${cleanPrefix} ${rawCaseNo}`;
  }

  let parsed: { valid: boolean; caseNo: string; year: number; error?: string };
  if (stage === 'upcoming' && !rawCaseNo) {
    parsed = { valid: true, caseNo: '', year: new Date().getFullYear() };
  } else {
    parsed = parseCaseNoYear(rawCaseNo, { courtLevel: resolvedCourtLevel, thanaCaseDate: cleanThanaDate, casePrefix: cleanPrefix });
    if (!parsed.valid) {
      res.status(400).json({ error: parsed.error });
      return;
    }
  }

  let resolvedCourtNo = String(court_no ?? existing.court_no ?? '').trim();
  if (!resolvedCourtNo && resolvedCourtLevel === 'thana' && cleanThanaName) {
    resolvedCourtNo = `${cleanThanaName} Thana`;
  }
  if (stage !== 'upcoming' && !resolvedCourtNo) {
    res.status(400).json({ error: 'Court No is required.' });
    return;
  }

  const finalCounselName = String(assigned_person ?? existing.assigned_person ?? '').trim();
  if (stage === 'in_progress') {
    if (!finalCounselName) {
      res.status(400).json({ error: 'For an In Progress case, Advocate or Barrister name must be assigned.' });
      return;
    }
    if (existing.lifecycle_stage === 'upcoming' && sectionsNormalized.list.length === 0) {
      res.status(400).json({ error: 'Please specify at least one Law / Section (ধারা) when moving a case to In Progress.' });
      return;
    }
    if (parsed.year >= 2027 && !cleanEntryDate) {
      res.status(400).json({
        error: `Case year ${parsed.year} (>= 2027): Case Entry / 1st Hearing Date is strictly mandatory.`,
      });
      return;
    }
  }

  let mappedStatus = existing.status || 'ongoing';
  if (stage === 'completed' || stage === 'closed') {
    mappedStatus = 'disposed';
  } else if (status === 'disposed') {
    stage = 'completed';
    mappedStatus = 'disposed';
  } else if (status === 'stayed' || status === 'ongoing') {
    mappedStatus = status;
  } else {
    mappedStatus = 'ongoing';
  }

  const sanitized = Array.isArray(parties)
    ? sanitizePartiesAndClientSide(parties, represented_side || existing.represented_side, represented_party_names)
    : null;
  const cleanShortDetails =
    short_details !== undefined ? cleanReportText(String(short_details || '').trim()) : existing.short_details || '';
  const resolvedCaseName = cleanReportText(
    resolveCourtCaseTitle(
      case_name !== undefined ? String(case_name || '') : existing.case_name || '',
      cleanShortDetails,
      sanitized?.parties || [],
      parsed.caseNo || cleanThanaCaseNo || existing.ref_no
    )
  );
  const finalCounselType =
    counsel_type === 'Barrister' || counsel_type === 'Advocate'
      ? counsel_type
      : existing.counsel_type === 'Barrister'
        ? 'Barrister'
        : 'Advocate';
  const support =
    assistants !== undefined || assistants_json !== undefined || assistant_name !== undefined || assistant_contact !== undefined
      ? normalizeAssistantsPayload(assistants, assistants_json, assistant_role, assistant_name, assistant_contact)
      : normalizeAssistantsPayload(
          null,
          existing.assistants_json,
          existing.assistant_role,
          existing.assistant_name,
          existing.assistant_contact
        );

  const refChanged = Boolean(ref_no && String(ref_no).trim() && String(ref_no).trim() !== existing.ref_no);
  if (refChanged) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({ error: 'Master Password verification is required to override Case Ref No.' });
      return;
    }
  }
  const updatedOverridesJson = refChanged
    ? mergeManualOverridesJson(existing.manual_overrides_json, { ref_no: String(ref_no).trim() })
    : existing.manual_overrides_json || '{}';

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE court_cases SET
      ref_no = COALESCE(?, ref_no), case_prefix = ?, case_no = ?, case_year = ?, court_level = ?, court_no = ?,
      thana_name = ?, thana_case_no = ?, thana_case_date = ?,
      case_name = ?, short_details = ?,
      represented_side = ?, represented_party_names = ?, docs_receipt_date = ?, entry_date = ?, next_hearing_date = ?,
      counsel_type = ?, assigned_person = ?, assigned_contact = ?,
      assistant_role = ?, assistant_name = ?, assistant_contact = ?, assistants_json = ?, legal_sections_json = ?, company_matter_steps_json = ?,
      company_id = ?, status = ?, lifecycle_stage = ?, closed_reason = ?, notes = ?, manual_overrides_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    ref_no ? String(ref_no).trim() : null,
    cleanPrefix,
    parsed.caseNo,
    parsed.year,
    resolvedCourtLevel,
    resolvedCourtNo,
    cleanThanaName,
    cleanThanaCaseNo,
    cleanThanaDate,
    resolvedCaseName,
    cleanShortDetails,
    sanitized ? sanitized.representedSide : represented_side || existing.represented_side || 'badi',
    sanitized ? sanitized.representedPartyNames : String(represented_party_names || existing.represented_party_names || '').trim(),
    cleanDocsReceipt,
    cleanEntryDate,
    normalizeDateYmd(next_hearing_date),
    finalCounselType,
    finalCounselName,
    String(assigned_contact ?? existing.assigned_contact ?? '').trim(),
    support.firstRole,
    support.firstName,
    support.firstContact,
    support.json,
    sectionsNormalized.json,
    typeof company_matter_steps_json === 'string' ? company_matter_steps_json : existing.company_matter_steps_json || '{}',
    company_id ? Number(company_id) : null,
    mappedStatus,
    stage,
    String(closed_reason || '').trim(),
    String(notes || '').trim(),
    updatedOverridesJson,
    now,
    caseId
  );

  if (stage !== 'upcoming') {
    learnCourtCaseFormats({
      casePrefix: cleanPrefix,
      courtForum: resolvedCourtLevel,
      courtNo: resolvedCourtNo,
      sections: sectionsNormalized.list,
    });
  }

  // If transitioned from upcoming -> in_progress via Entry Date, record 1st hearing on entry_date if none exists yet
  if (stage === 'in_progress' && cleanEntryDate && existing.lifecycle_stage === 'upcoming') {
    const hasEntryHearing = db
      .prepare('SELECT id FROM court_case_hearings WHERE case_id = ? AND hearing_date = ?')
      .get(caseId, cleanEntryDate);
    if (!hasEntryHearing) {
      db.prepare(
        'INSERT INTO court_case_hearings (case_id, hearing_date, task_update, next_hearing_date, is_backfilled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      ).run(
        caseId,
        cleanEntryDate,
        'Case filed — 1st hearing held on entry date',
        normalizeDateYmd(next_hearing_date),
        0,
        now
      );
    }
  }

  if (sanitized) {
    db.prepare('DELETE FROM court_case_parties WHERE case_id = ?').run(caseId);
    const insertParty = db.prepare(
      'INSERT INTO court_case_parties (case_id, role, party_name, contact_number, is_our_client, notes) VALUES (?, ?, ?, ?, ?, ?)'
    );
    for (const p of sanitized.parties) {
      insertParty.run(caseId, p.role, p.party_name, p.contact_number, p.is_our_client, p.notes);
    }
  }

  logAudit('court_case', 'update', 'court_case', caseId, `Updated court case ${parsed.caseNo || existing.ref_no} (Stage: ${stage})`);
  scheduleDriveSnapshot('court_case_updated');
  res.json({ ok: true });
});

app.patch('/api/court-cases/:id/file', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const {
    case_prefix,
    case_no,
    court_level,
    court_no,
    thana_name,
    thana_case_no,
    thana_case_date,
    entry_date,
    counsel_type,
    assigned_person,
    assigned_contact,
    assistants,
    assistants_json,
    legal_sections,
    legal_sections_json,
    initial_hearing_update,
  } = req.body || {};

  const resolvedPrefix = String(case_prefix ?? existing.case_prefix ?? '').trim();
  const resolvedLevel = String(court_level ?? existing.court_level ?? '').trim() || 'cmm';
  const cleanThanaName = String(thana_name ?? existing.thana_name ?? '').trim();
  const cleanThanaCaseNo = String(thana_case_no ?? existing.thana_case_no ?? '').trim();
  const cleanThanaDate = normalizeDateYmd(thana_case_date ?? existing.thana_case_date);

  const sectionsNormalized =
    legal_sections !== undefined || legal_sections_json !== undefined
      ? normalizeLegalSectionsPayload(legal_sections, legal_sections_json)
      : normalizeLegalSectionsPayload(null, existing.legal_sections_json || '[]');
  if (sectionsNormalized.list.length === 0) {
    res.status(400).json({ error: 'Please specify at least one Law / Section (ধারা) under which the case is filed.' });
    return;
  }

  let rawCaseNo = String(case_no || existing.case_no || '').trim();
  if (!rawCaseNo && resolvedLevel === 'thana' && cleanThanaCaseNo) {
    rawCaseNo = cleanThanaCaseNo;
  } else if (
    rawCaseNo &&
    resolvedPrefix &&
    resolvedPrefix !== 'Custom' &&
    resolvedPrefix !== 'Numeric' &&
    resolvedPrefix !== 'Thana FIR' &&
    !rawCaseNo.toLowerCase().startsWith(resolvedPrefix.toLowerCase())
  ) {
    rawCaseNo = `${resolvedPrefix} ${rawCaseNo}`;
  }
  const parsed = parseCaseNoYear(rawCaseNo, { courtLevel: resolvedLevel, thanaCaseDate: cleanThanaDate, casePrefix: resolvedPrefix });
  if (!parsed.valid) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  let cleanCourt = String(court_no || existing.court_no || '').trim();
  if (!cleanCourt && resolvedLevel === 'thana' && cleanThanaName) {
    cleanCourt = `${cleanThanaName} Thana`;
  }
  if (!cleanCourt) {
    res.status(400).json({ error: 'Court No (or Thana Name for Thana FIR) is required when filing.' });
    return;
  }
  const cleanEntry = normalizeDateYmd(entry_date);
  if (!cleanEntry) {
    res.status(400).json({ error: 'Case Entry / 1st Hearing Date is required.' });
    return;
  }
  const finalCounselType =
    counsel_type === 'Barrister' || counsel_type === 'Advocate'
      ? counsel_type
      : existing.counsel_type === 'Barrister'
        ? 'Barrister'
        : 'Advocate';
  const finalCounselName = String(assigned_person ?? existing.assigned_person ?? '').trim();
  if (!finalCounselName) {
    res.status(400).json({ error: 'Advocate or Barrister name must be assigned for an In Progress case.' });
    return;
  }
  const support =
    assistants !== undefined || assistants_json !== undefined
      ? normalizeAssistantsPayload(assistants, assistants_json, existing.assistant_role, existing.assistant_name, existing.assistant_contact)
      : normalizeAssistantsPayload(null, existing.assistants_json, existing.assistant_role, existing.assistant_name, existing.assistant_contact);

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE court_cases
     SET case_prefix = ?, case_no = ?, case_year = ?, court_level = ?, court_no = ?,
         thana_name = ?, thana_case_no = ?, thana_case_date = ?, entry_date = ?,
         counsel_type = ?, assigned_person = ?, assigned_contact = ?,
         assistant_role = ?, assistant_name = ?, assistant_contact = ?, assistants_json = ?,
         legal_sections_json = ?, lifecycle_stage = 'in_progress', status = 'ongoing', updated_at = ?
     WHERE id = ?`
  ).run(
    resolvedPrefix,
    parsed.caseNo,
    parsed.year,
    resolvedLevel,
    cleanCourt,
    cleanThanaName,
    cleanThanaCaseNo,
    cleanThanaDate,
    cleanEntry,
    finalCounselType,
    finalCounselName,
    String(assigned_contact ?? existing.assigned_contact ?? '').trim(),
    support.firstRole,
    support.firstName,
    support.firstContact,
    support.json,
    sectionsNormalized.json,
    now,
    caseId
  );

  learnCourtCaseFormats({
    casePrefix: resolvedPrefix,
    courtForum: resolvedLevel,
    courtNo: cleanCourt,
    sections: sectionsNormalized.list,
  });

  const hasEntryHearing = db
    .prepare('SELECT id FROM court_case_hearings WHERE case_id = ? AND hearing_date = ?')
    .get(caseId, cleanEntry);
  if (!hasEntryHearing) {
    const hearingNote = initial_hearing_update && String(initial_hearing_update).trim()
      ? cleanReportText(String(initial_hearing_update))
      : 'Case filed — 1st hearing held on entry date';
    db.prepare(
      'INSERT INTO court_case_hearings (case_id, hearing_date, task_update, next_hearing_date, is_backfilled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(caseId, cleanEntry, hearingNote, existing.next_hearing_date || '', 0, now);
  }

  logAudit(
    'court_case',
    'file_case',
    'court_case',
    caseId,
    `Filed Case ${parsed.caseNo} on ${formatDateDMY(cleanEntry)} (Moved Upcoming -> In Progress, ${finalCounselType}: ${finalCounselName})`
  );
  scheduleDriveSnapshot('court_case_filed');
  res.json({ ok: true });
});

app.post('/api/court-cases/:id/convert-gr', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const {
    gr_case_no,
    keep_thana_number = false,
    court_level,
    court_no,
    transfer_date,
    next_hearing_date,
    notes,
  } = req.body || {};

  const targetLevel = String(court_level || '').trim() || 'cmm';
  const suggestedGr = extractThanaGrSuggestion(existing.thana_case_no || existing.case_no, existing.thana_case_date, existing.case_year);
  let rawGr = keep_thana_number ? suggestedGr : String(gr_case_no || '').trim();
  if (!rawGr) {
    rawGr = suggestedGr;
  }
  if (!rawGr) {
    res.status(400).json({ error: 'GR Case Number (e.g., GR 01/2026) is required.' });
    return;
  }

  let normalizedGr = rawGr.toUpperCase().startsWith('GR') ? rawGr : `GR ${rawGr}`;
  // If user typed plain number like "01" or "GR 01" without year, attach Thana year or case year automatically
  if (!/\/\d{2,4}$/.test(normalizedGr)) {
    const dt = String(existing.thana_case_date || '').trim();
    const fallbackYr = /^\d{4}-\d{2}-\d{2}$/.test(dt) ? Number(dt.slice(0, 4)) : existing.case_year || new Date().getFullYear();
    normalizedGr = `${normalizedGr}/${fallbackYr}`;
  }

  const parsed = parseCaseNoYear(normalizedGr, { courtLevel: targetLevel });
  if (!parsed.valid) {
    res.status(400).json({ error: parsed.error });
    return;
  }
  const cleanCourt = String(court_no || '').trim();
  if (!cleanCourt) {
    res.status(400).json({ error: 'Magistrate / CMM / CJM Court No is required.' });
    return;
  }
  const now = new Date().toISOString();
  const cleanTransferDate = normalizeDateYmd(transfer_date) || now.slice(0, 10);
  const cleanNextHearing = normalizeDateYmd(next_hearing_date ?? existing.next_hearing_date);

  db.prepare(
    `INSERT INTO court_case_transfers (
      case_id, transfer_date, from_court_level, from_court_no, from_case_no,
      to_court_level, to_court_no, to_case_no, reason, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    caseId,
    cleanTransferDate,
    existing.court_level || 'thana',
    existing.court_no || (existing.thana_name ? `${existing.thana_name} Thana` : 'Thana'),
    existing.case_no || existing.thana_case_no || '',
    targetLevel,
    cleanCourt,
    parsed.caseNo,
    keep_thana_number
      ? 'Thana FIR forwarded to Magistrate Court (Same Mamla No with GR Prefix)'
      : 'Thana FIR forwarded to Magistrate Court (GR Conversion)',
    String(notes || '').trim(),
    now
  );

  db.prepare(
    `UPDATE court_cases SET
      case_prefix = 'GR',
      case_no = ?,
      case_year = ?,
      court_level = ?,
      court_no = ?,
      next_hearing_date = COALESCE(NULLIF(?, ''), next_hearing_date),
      lifecycle_stage = CASE WHEN lifecycle_stage = 'upcoming' THEN 'in_progress' ELSE lifecycle_stage END,
      status = 'ongoing',
      updated_at = ?
     WHERE id = ?`
  ).run(parsed.caseNo, parsed.year, targetLevel, cleanCourt, cleanNextHearing, now, caseId);

  learnCourtCaseFormats({ casePrefix: 'GR', courtForum: targetLevel, courtNo: cleanCourt });

  logAudit(
    'court_case',
    'convert_thana_to_gr',
    'court_case',
    caseId,
    `Converted Thana FIR (${existing.thana_case_no || existing.case_no}) -> ${parsed.caseNo} (${cleanCourt})`
  );
  scheduleDriveSnapshot('court_case_gr_converted');
  res.json({ ok: true, case_no: parsed.caseNo });
});

app.post('/api/court-cases/:id/transfer', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { transfer_date, to_court_level, to_court_no, to_case_no, reason, notes } = req.body || {};
  const nextLevel = String(to_court_level || '').trim() || existing.court_level || 'cmm';
  const nextCourtNo = String(to_court_no || '').trim();
  if (!nextCourtNo) {
    res.status(400).json({ error: 'Destination Court No / Bench is required.' });
    return;
  }
  // Intra-CMM/CJM Magistrate court change keeps same case_no unless a new one is specified; cross-court updates case_no if supplied
  const suppliedCaseNo = String(to_case_no || '').trim();
  const nextCaseNo = suppliedCaseNo || existing.case_no;
  const parsed = parseCaseNoYear(nextCaseNo, { courtLevel: nextLevel, thanaCaseDate: existing.thana_case_date });
  if (!parsed.valid) {
    res.status(400).json({ error: parsed.error });
    return;
  }

  const now = new Date().toISOString();
  const cleanDate = normalizeDateYmd(transfer_date) || now.slice(0, 10);
  db.prepare(
    `INSERT INTO court_case_transfers (
      case_id, transfer_date, from_court_level, from_court_no, from_case_no,
      to_court_level, to_court_no, to_case_no, reason, notes, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    caseId,
    cleanDate,
    existing.court_level || 'cmm',
    existing.court_no || '',
    existing.case_no || '',
    nextLevel,
    nextCourtNo,
    parsed.caseNo,
    String(reason || 'Court Order').trim(),
    String(notes || '').trim(),
    now
  );

  db.prepare(
    `UPDATE court_cases SET court_level = ?, court_no = ?, case_no = ?, case_year = ?, updated_at = ? WHERE id = ?`
  ).run(nextLevel, nextCourtNo, parsed.caseNo, parsed.year, now, caseId);

  learnCourtCaseFormats({ courtForum: nextLevel, courtNo: nextCourtNo });

  logAudit(
    'court_case',
    'transfer_court',
    'court_case',
    caseId,
    `Transferred Case ${existing.case_no} (${existing.court_no}) -> ${parsed.caseNo} (${nextCourtNo}) [${reason || 'Court Order'}]`
  );
  scheduleDriveSnapshot('court_case_transferred');
  res.status(201).json({ ok: true });
});

app.patch('/api/court-cases/:id/sections', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no, lifecycle_stage FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { legal_sections, legal_sections_json } = req.body || {};
  const normalized = normalizeLegalSectionsPayload(legal_sections, legal_sections_json);
  if (existing.lifecycle_stage === 'in_progress' && normalized.list.length === 0) {
    res.status(400).json({ error: 'At least one Law / Section (ধারা) is required for an In Progress case.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE court_cases SET legal_sections_json = ?, updated_at = ? WHERE id = ?').run(
    normalized.json,
    now,
    caseId
  );
  learnCourtCaseFormats({ sections: normalized.list });
  logAudit(
    'court_case',
    'update_sections',
    'court_case',
    caseId,
    `Updated applied sections on Case ${existing.case_no || caseId}: ${normalized.list.map((s) => `${s.act} Sec. ${s.section}`).join(', ')}`
  );
  scheduleDriveSnapshot('court_case_sections_updated');
  res.json({ ok: true, sections: normalized.list });
});

// ---------- LEGAL DICTIONARY & SELF-LEARNING MEMORY ----------
app.get('/api/legal-sections', (req, res) => {
  const q = String(req.query.q || '').trim();
  const customRows = db
    .prepare("SELECT act_name, code, title_en, title_bn FROM legal_suggestions WHERE kind = 'law_section' ORDER BY usage_count DESC")
    .all() as Array<{ act_name: string; code: string; title_en: string; title_bn: string }>;
  res.json({ results: searchStatutorySections(q, customRows) });
});

app.post('/api/legal-suggestions', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const { kind, code, title_en, title_bn, act_name, court_forum } = req.body || {};
  if (!['case_prefix', 'court_forum', 'court_no', 'law_section'].includes(String(kind))) {
    res.status(400).json({ error: 'Invalid suggestion kind.' });
    return;
  }
  if (!code || !String(code).trim()) {
    res.status(400).json({ error: 'Code / label is required.' });
    return;
  }
  saveLegalSuggestion({
    kind,
    code: String(code).trim(),
    titleEn: String(title_en || '').trim(),
    titleBn: String(title_bn || '').trim(),
    actName: String(act_name || '').trim(),
    courtForum: String(court_forum || '').trim(),
  });
  logAudit('legal_dictionary', 'upsert', 'legal_suggestion', String(code).trim(), `Saved custom ${kind}: ${String(code).trim()}`);
  scheduleDriveSnapshot('legal_dictionary_updated');
  res.status(201).json({ ok: true });
});

app.patch('/api/legal-suggestions/:id', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM legal_suggestions WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Legal dictionary item not found.' });
    return;
  }
  const { code, title_en, title_bn, act_name, court_forum } = req.body || {};
  const nextCode = code !== undefined ? String(code).trim() : existing.code;
  if (!nextCode) {
    res.status(400).json({ error: 'Code / label cannot be empty.' });
    return;
  }
  const now = new Date().toISOString();
  try {
    db.prepare(
      `UPDATE legal_suggestions
       SET code = ?, title_en = ?, title_bn = ?, act_name = ?, court_forum = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextCode,
      title_en !== undefined ? String(title_en).trim() : existing.title_en,
      title_bn !== undefined ? String(title_bn).trim() : existing.title_bn,
      act_name !== undefined ? String(act_name).trim() : existing.act_name,
      court_forum !== undefined ? String(court_forum).trim() : existing.court_forum,
      now,
      id
    );
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Duplicate entry exists.' });
    return;
  }
  logAudit('legal_dictionary', 'update', 'legal_suggestion', id, `Updated custom ${existing.kind}: ${nextCode}`);
  scheduleDriveSnapshot('legal_dictionary_updated');
  res.json({ ok: true });
});

app.delete('/api/legal-suggestions/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM legal_suggestions WHERE id = ?').get(id) as any;
  if (!existing) {
    res.status(404).json({ error: 'Legal dictionary item not found.' });
    return;
  }
  db.prepare('DELETE FROM legal_suggestions WHERE id = ?').run(id);
  logAudit('legal_dictionary', 'delete', 'legal_suggestion', id, `Deleted custom ${existing.kind}: ${existing.code}`);
  scheduleDriveSnapshot('legal_dictionary_deleted');
  res.json({ ok: true });
});

app.post('/api/court-cases/:id/higher-refs', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { ref_type, higher_court_name, higher_case_no, filed_date, stay_status, stay_expiry_date, notes } = req.body || {};
  if (!higher_court_name || !String(higher_court_name).trim() || !higher_case_no || !String(higher_case_no).trim()) {
    res.status(400).json({ error: 'Higher Court Name and Appeal/Revision/Writ Case No are required.' });
    return;
  }
  const validTypes = ['appeal', 'revision', 'hc_stay_ref', 'transfer_petition', 'writ'];
  const validStay = ['none', 'ad_interim_stay', 'rule_nisi', 'vacated', 'disposed', 'resumed_lower_court'];
  const safeType = validTypes.includes(String(ref_type)) ? String(ref_type) : 'hc_stay_ref';
  const safeStay = validStay.includes(String(stay_status)) ? String(stay_status) : 'none';
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO court_case_higher_refs (
        case_id, ref_type, higher_court_name, higher_case_no, filed_date, stay_status,
        stay_expiry_date, judge_wait_dates, last_wait_date, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, '', ?, ?, ?)`
    )
    .run(
      caseId,
      safeType,
      String(higher_court_name).trim(),
      String(higher_case_no).trim(),
      normalizeDateYmd(filed_date) || now.slice(0, 10),
      safeStay,
      normalizeDateYmd(stay_expiry_date),
      String(notes || '').trim(),
      now,
      now
    );

  if (safeStay === 'ad_interim_stay') {
    db.prepare("UPDATE court_cases SET status = 'stayed', updated_at = ? WHERE id = ?").run(now, caseId);
  }

  logAudit(
    'court_case',
    'add_higher_ref',
    'court_case',
    caseId,
    `Added ${safeType.toUpperCase()} (${higher_case_no} @ ${higher_court_name}) for Case ${existing.case_no}`
  );
  scheduleDriveSnapshot('higher_ref_added');
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.patch('/api/court-cases/:id/higher-refs/:refId', (req, res) => {
  const caseId = Number(req.params.id);
  const refId = Number(req.params.refId);
  const existing = db
    .prepare('SELECT * FROM court_case_higher_refs WHERE id = ? AND case_id = ?')
    .get(refId, caseId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Higher court reference not found.' });
    return;
  }
  const { stay_status, stay_expiry_date, notes, increment_wait, wait_date, mark_resumed } = req.body || {};
  const validStay = ['none', 'ad_interim_stay', 'rule_nisi', 'vacated', 'disposed', 'resumed_lower_court'];
  const now = new Date().toISOString();

  const nextWaitCount = increment_wait ? Number(existing.judge_wait_dates || 0) + 1 : Number(existing.judge_wait_dates || 0);
  const nextLastWait = increment_wait ? normalizeDateYmd(wait_date) || now.slice(0, 10) : existing.last_wait_date;
  let nextStay = existing.stay_status;
  if (mark_resumed) {
    nextStay = 'resumed_lower_court';
  } else if (stay_status && validStay.includes(String(stay_status))) {
    nextStay = String(stay_status);
  }

  db.prepare(
    `UPDATE court_case_higher_refs SET
      stay_status = ?,
      stay_expiry_date = COALESCE(?, stay_expiry_date),
      judge_wait_dates = ?,
      last_wait_date = ?,
      notes = COALESCE(?, notes),
      updated_at = ?
     WHERE id = ?`
  ).run(
    nextStay,
    stay_expiry_date !== undefined ? normalizeDateYmd(stay_expiry_date) : null,
    nextWaitCount,
    nextLastWait,
    notes ?? null,
    now,
    refId
  );

  if (nextStay === 'ad_interim_stay') {
    db.prepare("UPDATE court_cases SET status = 'stayed', updated_at = ? WHERE id = ?").run(now, caseId);
  } else if (['vacated', 'disposed', 'resumed_lower_court'].includes(nextStay)) {
    db.prepare("UPDATE court_cases SET status = 'ongoing', updated_at = ? WHERE id = ? AND status = 'stayed'").run(now, caseId);
  }

  logAudit(
    'court_case',
    'update_higher_ref',
    'court_case_higher_ref',
    refId,
    `Updated ${existing.higher_case_no}: Stay=${nextStay}, Judge Wait Dates=${nextWaitCount}/2`
  );
  scheduleDriveSnapshot('higher_ref_updated');
  res.json({ ok: true, judge_wait_dates: nextWaitCount, stay_status: nextStay });
});

app.delete('/api/court-cases/:id/higher-refs/:refId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const refId = Number(req.params.refId);
  db.prepare('DELETE FROM court_case_higher_refs WHERE id = ?').run(refId);
  logAudit('court_case', 'delete_higher_ref', 'court_case_higher_ref', refId, `Deleted higher court reference #${refId}`);
  scheduleDriveSnapshot('higher_ref_deleted');
  res.json({ ok: true });
});

app.patch('/api/court-cases/:id/company-matter', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no, company_id FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string; company_id: number | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { steps, sync_company_agm } = req.body || {};
  const json = JSON.stringify(steps || {});
  const now = new Date().toISOString();
  db.prepare('UPDATE court_cases SET company_matter_steps_json = ?, updated_at = ? WHERE id = ?').run(json, now, caseId);

  if (sync_company_agm && existing.company_id && steps?.agm_held_date) {
    const heldDate = normalizeDateYmd(steps.agm_held_date);
    if (/^\d{4}-\d{2}-\d{2}$/.test(heldDate)) {
      const compStatutory = computeCompanyStatutoryDeadlines({ lastAgmDate: heldDate });
      db.prepare(
        `UPDATE companies SET
          last_agm_date = ?,
          schedule_x_last_agm_date = ?,
          next_agm_due_date = ?,
          agm_outer_ceiling_date = ?,
          schedule_x_due_date = ?,
          rjsc_audit_filing_due_date = ?,
          audit_report_due_date = ?,
          updated_at = ?
         WHERE id = ?`
      ).run(
        heldDate,
        heldDate,
        compStatutory.nextAgmDue,
        compStatutory.agmOuterCeiling,
        compStatutory.scheduleXDue,
        compStatutory.rjscAuditFilingDue,
        compStatutory.auditReportDue,
        now,
        existing.company_id
      );
      db.prepare(
        `UPDATE company_compliance_slots SET last_updated = ?, due_date = ?, status = 'done'
         WHERE company_id = ? AND slot_key = 'agm_minutes'`
      ).run(heldDate, compStatutory.nextAgmDue, existing.company_id);
      db.prepare(
        `UPDATE company_compliance_slots SET due_date = ?
         WHERE company_id = ? AND slot_key = 'schedule_x'`
      ).run(compStatutory.scheduleXDue, existing.company_id);
    }
  }

  logAudit(
    'court_case',
    'update_company_matter',
    'court_case',
    caseId,
    `Updated High Court Company Matter AGM/RJSC workflow for ${existing.case_no}`
  );
  scheduleDriveSnapshot('company_matter_updated');
  res.json({ ok: true });
});

app.patch('/api/court-cases/:id/ni-act', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no, ref_no FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string; ref_no: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { steps } = req.body || {};
  const json = JSON.stringify(steps || {});
  const now = new Date().toISOString();
  db.prepare('UPDATE court_cases SET ni_act_steps_json = ?, updated_at = ? WHERE id = ?').run(json, now, caseId);
  logAudit(
    'court_case',
    'update_ni_act',
    'court_case',
    caseId,
    `Updated NI Act 1881 Sec. 138 tracker for ${existing.case_no || existing.ref_no}`
  );
  scheduleDriveSnapshot('ni_act_updated');
  res.json({ ok: true });
});

app.patch('/api/court-cases/:id/stage', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no, ref_no, lifecycle_stage, status FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string; ref_no: string; lifecycle_stage: string; status: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const { lifecycle_stage, closed_reason } = req.body || {};
  if (!['upcoming', 'in_progress', 'completed', 'closed'].includes(lifecycle_stage)) {
    res.status(400).json({ error: 'Invalid lifecycle stage.' });
    return;
  }
  const nextStatus = lifecycle_stage === 'completed' || lifecycle_stage === 'closed' ? 'disposed' : 'ongoing';
  const now = new Date().toISOString();
  db.prepare(
    'UPDATE court_cases SET lifecycle_stage = ?, status = ?, closed_reason = COALESCE(?, closed_reason), updated_at = ? WHERE id = ?'
  ).run(
    lifecycle_stage,
    nextStatus,
    closed_reason !== undefined ? String(closed_reason).trim() : null,
    now,
    caseId
  );
  logAudit(
    'court_case',
    'update_stage',
    'court_case',
    caseId,
    `Changed stage of ${existing.case_no || existing.ref_no} -> ${lifecycle_stage} (${nextStatus})`
  );
  scheduleDriveSnapshot('court_case_stage_updated');
  res.json({ ok: true, lifecycle_stage, status: nextStatus });
});

app.patch('/api/court-cases/:id/next-hearing', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const cleanDate = normalizeDateYmd(req.body?.next_hearing_date);
  if (!cleanDate) {
    res.status(400).json({ error: 'Next hearing date is required.' });
    return;
  }
  const now = new Date().toISOString();
  db.prepare('UPDATE court_cases SET next_hearing_date = ?, updated_at = ? WHERE id = ?').run(
    cleanDate,
    now,
    caseId
  );
  const latestHearing = db
    .prepare('SELECT id, next_hearing_date FROM court_case_hearings WHERE case_id = ? ORDER BY hearing_date DESC, id DESC LIMIT 1')
    .get(caseId) as { id: number; next_hearing_date: string } | undefined;
  if (latestHearing && !latestHearing.next_hearing_date) {
    db.prepare('UPDATE court_case_hearings SET next_hearing_date = ? WHERE id = ?').run(cleanDate, latestHearing.id);
  }
  logAudit(
    'court_case',
    'set_next_hearing',
    'court_case',
    caseId,
    `Confirmed next hearing date ${formatDateDMY(cleanDate)} for Case ${existing.case_no}`
  );
  scheduleDriveSnapshot('court_case_next_hearing');
  res.json({ ok: true });
});

app.patch('/api/court-cases/:id/assign', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT id, case_no, lifecycle_stage FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string; lifecycle_stage: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const {
    counsel_type,
    assigned_person,
    assigned_contact,
    assistant_role,
    assistant_name,
    assistant_contact,
    assistants,
    assistants_json,
  } = req.body || {};
  const finalCounselType = counsel_type === 'Barrister' ? 'Barrister' : 'Advocate';
  if (existing.lifecycle_stage === 'in_progress' && !String(assigned_person || '').trim()) {
    res.status(400).json({ error: 'For an In Progress case, Advocate or Barrister name must be assigned.' });
    return;
  }
  const support = normalizeAssistantsPayload(
    assistants,
    assistants_json,
    assistant_role,
    assistant_name,
    assistant_contact
  );
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE court_cases
     SET counsel_type = ?, assigned_person = ?, assigned_contact = ?,
         assistant_role = ?, assistant_name = ?, assistant_contact = ?, assistants_json = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    finalCounselType,
    String(assigned_person || '').trim(),
    String(assigned_contact || '').trim(),
    support.firstRole,
    support.firstName,
    support.firstContact,
    support.json,
    now,
    caseId
  );
  const advText = String(assigned_person || '').trim()
    ? `${finalCounselType}: ${String(assigned_person).trim()}`
    : `${finalCounselType}: Optional while Upcoming`;
  const asstText = support.list.length
    ? ` | ${support.list.map((s) => `${s.role}: ${s.name || s.contact}`).join(', ')}`
    : '';
  logAudit(
    'court_case',
    'update_advocate',
    'court_case',
    caseId,
    `Updated Counsel & Support on Case ${existing.case_no || caseId}: ${advText}${asstText}`
  );
  scheduleDriveSnapshot('court_case_advocate_updated');
  res.json({ ok: true });
});

app.delete('/api/court-cases/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT case_no, ref_no FROM court_cases WHERE id = ?').get(caseId) as
    | { case_no: string; ref_no: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  db.prepare('DELETE FROM court_cases WHERE id = ?').run(caseId);
  logAudit('court_case', 'delete', 'court_case', caseId, `Deleted court case ${existing.case_no} (Ref: ${existing.ref_no})`);
  scheduleDriveSnapshot('court_case_deleted');
  res.json({ ok: true });
});

app.post('/api/court-cases/:id/hearings', (req, res) => {
  const caseId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as
    | { id: number; case_no: string; case_year: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }

  const { hearing_date, task_update, next_hearing_date, is_backfilled } = req.body || {};
  const cleanHearingDate = normalizeDateYmd(hearing_date);
  const cleanNextHearing = normalizeDateYmd(next_hearing_date);
  if (!cleanHearingDate || !task_update || !String(task_update).trim()) {
    res.status(400).json({ error: 'Hearing date and task/action update are required.' });
    return;
  }

  const now = new Date().toISOString();
  db.prepare(
    'INSERT INTO court_case_hearings (case_id, hearing_date, task_update, next_hearing_date, is_backfilled, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(
    caseId,
    cleanHearingDate,
    String(task_update).trim(),
    cleanNextHearing,
    is_backfilled ? 1 : 0,
    now
  );

  // Only update next_hearing_date on the case if this isn't an older backfilled entry
  if (!is_backfilled) {
    db.prepare('UPDATE court_cases SET next_hearing_date = ?, updated_at = ? WHERE id = ?').run(
      cleanNextHearing,
      now,
      caseId
    );
  }

  logAudit(
    'court_case',
    is_backfilled ? 'backfill_hearing' : 'log_hearing',
    'court_case',
    caseId,
    `Recorded hearing (${formatDateDMY(cleanHearingDate)}) for ${existing.case_no}: ${String(task_update).slice(0, 80)}`
  );
  scheduleDriveSnapshot('hearing_logged');
  res.status(201).json({ ok: true });
});

app.post('/api/court-cases/:id/tasks', (req, res) => {
  const caseId = Number(req.params.id);
  const { category, task_type, title, status, due_date, assigned_to, contact_number, notes, also_add_instant } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }
  const validCategories = ['certified_copy', 'witness_notice', 'client_presence', 'court_documents', 'emergent'];
  const safeCat = validCategories.includes(String(category)) ? String(category) : 'emergent';
  const cleanTaskType = String(task_type || '').trim();
  const cleanTitle = String(title).trim();
  const cleanDue = String(due_date || '').trim();
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO court_case_tasks (case_id, category, task_type, title, status, due_date, assigned_to, contact_number, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      caseId,
      safeCat,
      cleanTaskType,
      cleanTitle,
      status || 'pending',
      cleanDue,
      String(assigned_to || '').trim(),
      String(contact_number || '').trim(),
      String(notes || '').trim(),
      now,
      now
    );
  const taskId = Number(info.lastInsertRowid);

  let linkedInstantId: number | null = null;
  if (also_add_instant) {
    const todayStr = now.slice(0, 10);
    const instInfo = db
      .prepare(
        `INSERT INTO instant_tasks (
          title, category, requested_by, contact_number, assigned_to, assigned_contact,
          work_date, priority, status, findings, next_step, carry_forward_date,
          linked_type, linked_id, linked_case_task_id, notes, created_at, updated_at
        ) VALUES (?, 'instant', '', '', ?, ?, ?, 'High', 'pending', '', ?, ?, 'court_case', ?, ?, ?, ?, ?)`
      )
      .run(
        cleanTaskType ? `${cleanTaskType}: ${cleanTitle}` : cleanTitle,
        String(assigned_to || '').trim(),
        String(contact_number || '').trim(),
        todayStr,
        cleanTitle,
        cleanDue,
        caseId,
        taskId,
        String(notes || '').trim(),
        now,
        now
      );
    linkedInstantId = Number(instInfo.lastInsertRowid);
    db.prepare('UPDATE court_case_tasks SET linked_instant_id = ? WHERE id = ?').run(linkedInstantId, taskId);
  }

  logAudit('court_case', 'create_case_task', 'court_case_task', taskId, `Added case task: ${cleanTitle}`);
  scheduleDriveSnapshot('case_task_created');
  res.status(201).json({ id: taskId, linked_instant_id: linkedInstantId });
});

app.post('/api/court-cases/:id/tasks/:taskId/push-instant', (req, res) => {
  const caseId = Number(req.params.id);
  const taskId = Number(req.params.taskId);
  const task = db
    .prepare('SELECT * FROM court_case_tasks WHERE id = ? AND case_id = ?')
    .get(taskId, caseId) as
    | {
        id: number;
        title: string;
        task_type: string;
        due_date: string;
        assigned_to: string;
        contact_number: string;
        notes: string;
        linked_instant_id: number | null;
      }
    | undefined;
  if (!task) {
    res.status(404).json({ error: 'Case task not found.' });
    return;
  }
  if (task.linked_instant_id) {
    const existingInst = db.prepare('SELECT id FROM instant_tasks WHERE id = ?').get(task.linked_instant_id) as
      | { id: number }
      | undefined;
    if (existingInst) {
      res.json({ id: existingInst.id, alreadyLinked: true });
      return;
    }
  }
  const now = new Date().toISOString();
  const todayStr = now.slice(0, 10);
  const fullTitle = task.task_type ? `${task.task_type}: ${task.title}` : task.title;
  const instInfo = db
    .prepare(
      `INSERT INTO instant_tasks (
        title, category, requested_by, contact_number, assigned_to, assigned_contact,
        work_date, priority, status, findings, next_step, carry_forward_date,
        linked_type, linked_id, linked_case_task_id, notes, created_at, updated_at
      ) VALUES (?, 'instant', '', '', ?, ?, ?, 'High', 'pending', '', ?, ?, 'court_case', ?, ?, ?, ?, ?)`
    )
    .run(
      fullTitle,
      task.assigned_to || '',
      task.contact_number || '',
      todayStr,
      task.title,
      task.due_date || '',
      caseId,
      taskId,
      task.notes || '',
      now,
      now
    );
  const instantId = Number(instInfo.lastInsertRowid);
  db.prepare('UPDATE court_case_tasks SET linked_instant_id = ?, updated_at = ? WHERE id = ?').run(instantId, now, taskId);
  logAudit('court_case', 'link_instant_task', 'court_case_task', taskId, `Linked case task "${task.title}" to Instant Task #${instantId}`);
  scheduleDriveSnapshot('case_task_linked_instant');
  res.status(201).json({ id: instantId });
});

app.patch('/api/court-cases/:id/tasks/:taskId', (req, res) => {
  const taskId = Number(req.params.taskId);
  const existing = db.prepare('SELECT * FROM court_case_tasks WHERE id = ?').get(taskId) as
    | { id: number; title: string; status: string; linked_instant_id?: number | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case task not found.' });
    return;
  }

  // Changing title/details or forcing edit requires password; status, deadline & handover updates stay fast
  const { status, title, task_type, due_date, assigned_to, contact_number, notes, isEdit } = req.body || {};
  if (isEdit) {
    const guard = verifyProtectedRequest(req);
    if (!guard.authorized) {
      res.status(401).json({ error: guard.error });
      return;
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE court_case_tasks SET
      status = COALESCE(?, status),
      title = COALESCE(?, title),
      task_type = COALESCE(?, task_type),
      due_date = COALESCE(?, due_date),
      assigned_to = COALESCE(?, assigned_to),
      contact_number = COALESCE(?, contact_number),
      notes = COALESCE(?, notes),
      updated_at = ?
     WHERE id = ?`
  ).run(
    status ?? null,
    title ?? null,
    task_type ?? null,
    due_date ?? null,
    assigned_to ?? null,
    contact_number ?? null,
    notes ?? null,
    now,
    taskId
  );

  // Sync completion with any linked Instant Task
  if ((status === 'done' || status === 'collected') && existing.linked_instant_id) {
    db.prepare("UPDATE instant_tasks SET status = 'completed', carry_forward_date = '', updated_at = ? WHERE id = ?").run(
      now,
      existing.linked_instant_id
    );
  }

  logAudit('court_case', 'update_case_task', 'court_case_task', taskId, `Updated case task "${existing.title}" -> ${status || existing.status}`);
  scheduleDriveSnapshot('case_task_updated');
  res.json({ ok: true });
});

app.delete('/api/court-cases/:id/tasks/:taskId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const taskId = Number(req.params.taskId);
  const existing = db.prepare('SELECT title FROM court_case_tasks WHERE id = ?').get(taskId) as { title: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Case task not found.' });
    return;
  }
  db.prepare('DELETE FROM court_case_tasks WHERE id = ?').run(taskId);
  logAudit('court_case', 'delete_case_task', 'court_case_task', taskId, `Deleted case task "${existing.title}"`);
  scheduleDriveSnapshot('case_task_deleted');
  res.json({ ok: true });
});

// ---------- PROJECTS, SITES, TASKS & PROGRESS LOGS ----------
app.post('/api/projects', (req, res) => {
  const {
    project_code,
    short_code,
    title,
    title_bn,
    category,
    solar_type,
    client_name,
    client_name_bn,
    client_contact,
    company_id,
    priority,
    lifecycle_stage,
    closed_reason,
    due_date,
    has_multiple_sites,
    planned_site_count,
    sites,
    team_roles,
    notes,
    override_auto_code,
  } = req.body || {};

  if (!title || !String(title).trim() || !client_name || !String(client_name).trim()) {
    res.status(400).json({ error: 'Project title and client name are required.' });
    return;
  }

  const customProjectCodeRequested = Boolean(project_code && String(project_code).trim() && override_auto_code);
  if (customProjectCodeRequested) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({ error: 'Master Password is required to customize the auto-generated Project Code.' });
      return;
    }
  }

  const cleanTitle = cleanReportText(String(title).trim());
  const resolvedCode =
    project_code && String(project_code).trim()
      ? String(project_code).trim().toUpperCase()
      : generateAutoCode('PRJ', 'projects', 'project_code');
  const resolvedShortCode =
    short_code && String(short_code).trim()
      ? sanitizeFolderSegment(String(short_code).trim().toUpperCase(), 20)
      : deriveProjectShortCode(cleanTitle, resolvedCode);
  const overridesJson = customProjectCodeRequested
    ? mergeManualOverridesJson('{}', { project_code: resolvedCode })
    : '{}';

  const multi = Boolean(has_multiple_sites);
  const explicitSites =
    multi && Array.isArray(sites)
      ? sites.filter((s) => s?.site_name && String(s.site_name).trim())
      : [];
  const requestedCount = multi ? Math.max(explicitSites.length, Math.max(0, Number(planned_site_count) || 0)) : 0;

  if (multi && requestedCount === 0) {
    res.status(400).json({ error: 'Please enter a site count or add at least one site when Multi-Site is enabled.' });
    return;
  }

  const resolvedStage = ['upcoming', 'in_progress', 'completed', 'closed'].includes(lifecycle_stage)
    ? lifecycle_stage
    : 'upcoming';
  const resolvedStatus =
    resolvedStage === 'completed' ? 'completed' : resolvedStage === 'closed' ? 'on_hold' : 'active';

  const cleanCategory = String(category || 'General Project').trim();
  const cleanSolarType =
    /solar|সোলার|সৌর/i.test(cleanCategory) && ['CAPEX', 'OPEX'].includes(String(solar_type || ''))
      ? String(solar_type)
      : '';

  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO projects (
        project_code, short_code, title, title_bn, category, solar_type, client_name, client_name_bn, client_contact, company_id, priority, due_date,
        has_multiple_sites, site_count, structure_finalized, backfill_locked, status, lifecycle_stage, closed_reason,
        team_roles_json, notes, manual_overrides_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      resolvedCode,
      resolvedShortCode,
      cleanTitle,
      String(title_bn || '').trim(),
      cleanCategory,
      cleanSolarType,
      String(client_name).trim(),
      String(client_name_bn || '').trim(),
      String(client_contact || '').trim(),
      company_id ? Number(company_id) : null,
      ['High', 'Medium', 'Low'].includes(priority) ? priority : 'Medium',
      String(due_date || '').trim(),
      multi ? 1 : 0,
      requestedCount,
      resolvedStatus,
      resolvedStage,
      String(closed_reason || '').trim(),
      JSON.stringify(Array.isArray(team_roles) ? team_roles : []),
      String(notes || '').trim(),
      overridesJson,
      now,
      now
    );

  const projectId = Number(info.lastInsertRowid);
  if (multi && explicitSites.length > 0) {
    const insertSite = db.prepare(
      'INSERT INTO project_sites (project_id, site_code, site_name, location, contact_person, contact_number, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    );
    explicitSites.forEach((explicit, idx) => {
      const defaultCode = `S${String(idx + 1).padStart(2, '0')}`;
      insertSite.run(
        projectId,
        explicit?.site_code ? String(explicit.site_code).trim() : defaultCode,
        String(explicit.site_name).trim(),
        explicit?.location ? String(explicit.location).trim() : '',
        explicit?.contact_person ? String(explicit.contact_person).trim() : '',
        explicit?.contact_number ? String(explicit.contact_number).trim() : '',
        now
      );
    });
  }

  logAudit('project', 'create', 'project', projectId, `Created project ${resolvedCode} [${resolvedShortCode}]: ${cleanTitle} (${priority || 'Medium'})`);
  scheduleDriveSnapshot('project_created');
  res.status(201).json({ id: projectId, project_code: resolvedCode, short_code: resolvedShortCode });
});

app.put('/api/projects/:id', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const {
    project_code,
    short_code,
    title,
    title_bn,
    category,
    solar_type,
    client_name,
    client_name_bn,
    client_contact,
    company_id,
    priority,
    due_date,
    status,
    lifecycle_stage,
    closed_reason,
    structure_finalized,
    backfill_locked,
    team_roles,
    notes,
  } = req.body || {};

  const codeChanged = Boolean(project_code && String(project_code).trim().toUpperCase() !== existing.project_code);
  const shortCodeVal = short_code !== undefined ? sanitizeFolderSegment(String(short_code).trim().toUpperCase(), 20) : null;
  const shortCodeChanged = Boolean(shortCodeVal && shortCodeVal !== (existing.short_code || ''));
  if (codeChanged || shortCodeChanged) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({ error: 'Master Password verification is required to override Project Code or Short Code.' });
      return;
    }
  }
  const nextOverridesJson =
    codeChanged || shortCodeChanged
      ? mergeManualOverridesJson(existing.manual_overrides_json, {
          project_code: codeChanged ? String(project_code).trim().toUpperCase() : undefined,
          short_code: shortCodeChanged ? shortCodeVal : undefined,
        })
      : existing.manual_overrides_json || '{}';

  const resolvedStage =
    lifecycle_stage && ['upcoming', 'in_progress', 'completed', 'closed'].includes(lifecycle_stage)
      ? lifecycle_stage
      : null;
  const derivedStatus = resolvedStage
    ? resolvedStage === 'completed'
      ? 'completed'
      : resolvedStage === 'closed'
        ? 'on_hold'
        : 'active'
    : status ?? null;

  const nextCategory = category !== undefined ? String(category || 'General Project').trim() : existing.category;
  const nextSolarType =
    /solar|সোলার|সৌর/i.test(nextCategory || '')
      ? solar_type !== undefined
        ? ['CAPEX', 'OPEX'].includes(String(solar_type))
          ? String(solar_type)
          : ''
        : existing.solar_type || ''
      : '';

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE projects SET
      project_code = COALESCE(?, project_code),
      short_code = COALESCE(?, short_code),
      title = COALESCE(?, title),
      title_bn = COALESCE(?, title_bn),
      category = COALESCE(?, category),
      solar_type = ?,
      client_name = COALESCE(?, client_name),
      client_name_bn = COALESCE(?, client_name_bn),
      client_contact = COALESCE(?, client_contact),
      company_id = COALESCE(?, company_id),
      priority = COALESCE(?, priority),
      due_date = COALESCE(?, due_date),
      status = COALESCE(?, status),
      lifecycle_stage = COALESCE(?, lifecycle_stage),
      closed_reason = COALESCE(?, closed_reason),
      structure_finalized = COALESCE(?, structure_finalized),
      backfill_locked = COALESCE(?, backfill_locked),
      team_roles_json = COALESCE(?, team_roles_json),
      notes = COALESCE(?, notes),
      manual_overrides_json = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    project_code ? String(project_code).trim().toUpperCase() : null,
    shortCodeVal,
    title ? cleanReportText(String(title).trim()) : null,
    title_bn !== undefined ? String(title_bn).trim() : null,
    nextCategory ?? null,
    nextSolarType,
    client_name ?? null,
    client_name_bn !== undefined ? String(client_name_bn).trim() : null,
    client_contact ?? null,
    company_id !== undefined ? (company_id ? Number(company_id) : null) : null,
    priority ?? null,
    due_date ?? null,
    derivedStatus,
    resolvedStage,
    closed_reason !== undefined ? String(closed_reason).trim() : null,
    typeof structure_finalized === 'boolean' ? (structure_finalized ? 1 : 0) : null,
    typeof backfill_locked === 'boolean' ? (backfill_locked ? 1 : 0) : null,
    Array.isArray(team_roles) ? JSON.stringify(team_roles) : null,
    notes ?? null,
    nextOverridesJson,
    now,
    projectId
  );

  logAudit(
    'project',
    'update',
    'project',
    projectId,
    `Updated project ${existing.project_code} (${priority || 'unchanged'} / ${resolvedStage || status || 'unchanged'})`
  );
  scheduleDriveSnapshot('project_updated');
  res.json({ ok: true });
});

app.delete('/api/projects/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const existing = db.prepare('SELECT project_code, title FROM projects WHERE id = ?').get(projectId) as
    | { project_code: string; title: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  db.prepare('DELETE FROM projects WHERE id = ?').run(projectId);
  logAudit('project', 'delete', 'project', projectId, `Deleted project ${existing.project_code}: ${existing.title}`);
  scheduleDriveSnapshot('project_deleted');
  res.json({ ok: true });
});

function getProjectSiteLockStatus(projectId: number) {
  const proj = db
    .prepare('SELECT id, lifecycle_stage, sites_locked FROM projects WHERE id = ?')
    .get(projectId) as { id: number; lifecycle_stage?: string; sites_locked?: number } | undefined;
  const lifecycleStage = String(proj?.lifecycle_stage || 'in_progress');
  const deskRowCount = Number(
    ((db.prepare('SELECT COUNT(*) as cnt FROM solar_desk_feasibility_rows WHERE project_id = ?').get(projectId) as any)?.cnt) || 0
  );
  const sitesCount = Number(
    ((db.prepare('SELECT COUNT(*) as cnt FROM project_sites WHERE project_id = ?').get(projectId) as any)?.cnt) || 0
  );
  const sitesLocked = Number(proj?.sites_locked || 0) === 1;
  const deskMandatory = lifecycleStage === 'upcoming';
  const requiresPasswordForSiteEdit = deskMandatory || deskRowCount > 0 || sitesLocked;
  const lockReason: 'upcoming_desk_mandatory' | 'desk_linked' | 'site_list_fixed' | 'open' =
    deskMandatory && deskRowCount === 0
      ? 'upcoming_desk_mandatory'
      : deskRowCount > 0
        ? 'desk_linked'
        : sitesLocked
          ? 'site_list_fixed'
          : 'open';
  return {
    lifecycleStage,
    deskRowCount,
    sitesCount,
    sitesLocked,
    deskMandatory,
    requiresPasswordForSiteEdit,
    lockReason,
  };
}

app.post('/api/projects/:id/sites', (req, res) => {
  const projectId = Number(req.params.id);
  const { site_code, site_name, location, division, gps_coords, contact_person, contact_number, contacts, contacts_json, password, site_add_password } = req.body || {};
  const lock = getProjectSiteLockStatus(projectId);
  if (lock.requiresPasswordForSiteEdit) {
    const suppliedPw = String(password || site_add_password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(suppliedPw)) {
      const msg =
        lock.lockReason === 'upcoming_desk_mandatory'
          ? 'Upcoming projects require Desk Feasibility first. Enter Master Password to manually add a site.'
          : lock.lockReason === 'desk_linked'
            ? 'Sites for this project come from Desk Feasibility. Valid Master Password is required to add a manual site name.'
            : 'Site list is fixed after upload. Valid Master Password is required to add a new site.';
      res.status(403).json({ error: msg });
      return;
    }
  }
  const existingCountRow = db
    .prepare('SELECT COUNT(*) as cnt FROM project_sites WHERE project_id = ?')
    .get(projectId) as { cnt: number };
  const nextNumber = (existingCountRow?.cnt || 0) + 1;
  const resolvedName = site_name && String(site_name).trim() ? String(site_name).trim() : `Site ${nextNumber}`;
  const resolvedCode =
    site_code && String(site_code).trim()
      ? String(site_code).trim().toUpperCase()
      : `S${String(nextNumber).padStart(2, '0')}`;

  const rawContactsJson = Array.isArray(contacts)
    ? JSON.stringify(contacts)
    : typeof contacts_json === 'string'
      ? contacts_json
      : '[]';
  const parsedContacts = parseContacts(rawContactsJson, contact_person, contact_number);
  const primaryContactName = String(contact_person || parsedContacts[0]?.name || '').trim();
  const primaryContactNum = String(contact_number || parsedContacts[0]?.mobile || '').trim();

  const now = new Date().toISOString();
  const info = db
    .prepare(
      'INSERT INTO project_sites (project_id, site_code, site_name, location, division, gps_coords, contact_person, contact_number, contacts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      projectId,
      resolvedCode,
      resolvedName,
      String(location || '').trim(),
      String(division || '').trim(),
      String(gps_coords || '').trim(),
      primaryContactName,
      primaryContactNum,
      JSON.stringify(parsedContacts),
      now
    );
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'add_site', 'project', projectId, `Added site ${resolvedCode}: ${resolvedName}`);
  scheduleDriveSnapshot('site_added');
  res.status(201).json({ id: Number(info.lastInsertRowid), site_code: resolvedCode });
});

app.put('/api/projects/:id/sites/:siteId', (req, res) => {
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const existing = db
    .prepare('SELECT id, site_name, contact_person, contact_number, contacts_json FROM project_sites WHERE id = ? AND project_id = ?')
    .get(siteId, projectId) as
    | { id: number; site_name: string; contact_person: string; contact_number: string; contacts_json?: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }
  const { site_code, site_name, location, division, gps_coords, contact_person, contact_number, contacts, contacts_json, panel_config, panel_config_json, site_common_profile, site_common_profile_json, password } = req.body || {};
  if (typeof site_name === 'string' && site_name.trim() && site_name.trim() !== String(existing.site_name || '').trim()) {
    const lock = getProjectSiteLockStatus(projectId);
    if (lock.requiresPasswordForSiteEdit) {
      const suppliedPw = String(password || req.headers['x-master-password'] || '');
      if (!verifyMasterPassword(suppliedPw)) {
        res.status(403).json({ error: 'Site list is locked. Valid Master Password is required to rename a site.' });
        return;
      }
    }
  }
  let nextContactsJson: string | null = null;
  let nextPrimaryName = contact_person ?? null;
  let nextPrimaryNum = contact_number ?? null;
  if (Array.isArray(contacts) || typeof contacts_json === 'string') {
    const rawC = Array.isArray(contacts) ? JSON.stringify(contacts) : String(contacts_json);
    const parsedC = parseContacts(rawC, contact_person ?? existing.contact_person, contact_number ?? existing.contact_number);
    nextContactsJson = JSON.stringify(parsedC);
    if (parsedC[0]) {
      if (nextPrimaryName === null || nextPrimaryName === '') nextPrimaryName = parsedC[0].name;
      if (nextPrimaryNum === null || nextPrimaryNum === '') nextPrimaryNum = parsedC[0].mobile;
    }
  }
  let nextCommonProfileJson: string | null = null;
  if (site_common_profile !== undefined && site_common_profile !== null) {
    nextCommonProfileJson = JSON.stringify(site_common_profile);
    if (Array.isArray(site_common_profile.contacts) && site_common_profile.contacts.length > 0 && !nextContactsJson) {
      const parsedC = parseContacts(JSON.stringify(site_common_profile.contacts), existing.contact_person, existing.contact_number);
      nextContactsJson = JSON.stringify(parsedC);
      if (parsedC[0]) {
        nextPrimaryName = parsedC[0].name || existing.contact_person;
        nextPrimaryNum = parsedC[0].mobile || existing.contact_number;
      }
    }
  } else if (typeof site_common_profile_json === 'string') {
    nextCommonProfileJson = site_common_profile_json;
  }
  let nextPanelConfigJson: string | null = null;
  if (panel_config !== undefined && panel_config !== null) {
    nextPanelConfigJson = JSON.stringify(parsePanelConfig(JSON.stringify(panel_config)));
  } else if (typeof panel_config_json === 'string') {
    nextPanelConfigJson = JSON.stringify(parsePanelConfig(panel_config_json));
  }
  db.prepare(
    `UPDATE project_sites SET
      site_code = COALESCE(?, site_code),
      site_name = COALESCE(?, site_name),
      location = COALESCE(?, location),
      division = COALESCE(?, division),
      gps_coords = COALESCE(?, gps_coords),
      contact_person = COALESCE(?, contact_person),
      contact_number = COALESCE(?, contact_number),
      contacts_json = COALESCE(?, contacts_json),
      panel_config_json = COALESCE(?, panel_config_json),
      site_common_profile_json = COALESCE(?, site_common_profile_json)
     WHERE id = ? AND project_id = ?`
  ).run(
    site_code ? String(site_code).trim().toUpperCase() : null,
    site_name ? String(site_name).trim() : null,
    location ?? null,
    division ?? null,
    gps_coords ?? null,
    nextPrimaryName,
    nextPrimaryNum,
    nextContactsJson,
    nextPanelConfigJson,
    nextCommonProfileJson,
    siteId,
    projectId
  );
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'update_site', 'project_site', siteId, `Updated site ${site_name || existing.site_name}${nextPanelConfigJson ? ' (panel config updated)' : ''}${nextCommonProfileJson ? ' (common/power profile updated)' : ''}`);
  scheduleDriveSnapshot('site_updated');
  res.json({ ok: true });
});

app.delete('/api/projects/:id/sites/:siteId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const existing = db
    .prepare('SELECT site_name FROM project_sites WHERE id = ? AND project_id = ?')
    .get(siteId, projectId) as { site_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }
  db.prepare('DELETE FROM project_sites WHERE id = ? AND project_id = ?').run(siteId, projectId);
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'delete_site', 'project_site', siteId, `Deleted site ${existing.site_name}`);
  scheduleDriveSnapshot('site_deleted');
  res.json({ ok: true });
});

app.post('/api/projects/:id/sites/:siteId/survey-remove', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const reason = String(req.body?.reason || '').trim();
  if (!reason) {
    res.status(400).json({ error: 'Please provide a reason for removing this site from Survey.' });
    return;
  }
  const existing = db
    .prepare('SELECT id, site_name FROM project_sites WHERE id = ? AND project_id = ?')
    .get(siteId, projectId) as { id: number; site_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }
  const nowIso = new Date().toISOString();
  db.prepare(
    'UPDATE project_sites SET survey_removed_at = ?, survey_removed_reason = ? WHERE id = ? AND project_id = ?'
  ).run(nowIso, reason, siteId, projectId);
  logAudit(
    'solar',
    'survey_remove_site',
    'project_site',
    siteId,
    `Removed "${existing.site_name}" from Survey (kept in Initial Study). Reason: ${reason}`
  );
  scheduleDriveSnapshot('site_survey_removed');
  res.json({ ok: true, site_id: siteId, survey_removed_at: nowIso, survey_removed_reason: reason });
});

app.post('/api/projects/:id/sites/:siteId/survey-restore', (req, res) => {
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const existing = db
    .prepare('SELECT id, site_name FROM project_sites WHERE id = ? AND project_id = ?')
    .get(siteId, projectId) as { id: number; site_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }
  db.prepare(
    "UPDATE project_sites SET survey_removed_at = '', survey_removed_reason = '' WHERE id = ? AND project_id = ?"
  ).run(siteId, projectId);
  logAudit(
    'solar',
    'survey_restore_site',
    'project_site',
    siteId,
    `Restored "${existing.site_name}" back into Survey`
  );
  scheduleDriveSnapshot('site_survey_restored');
  res.json({ ok: true, site_id: siteId });
});

app.post('/api/projects/:id/sites/import', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please select an Excel (.xlsx) or CSV (.csv) file.' });
    return;
  }
  const lock = getProjectSiteLockStatus(projectId);
  if (lock.requiresPasswordForSiteEdit) {
    const suppliedPw = String(req.body?.password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(suppliedPw)) {
      const msg =
        lock.lockReason === 'upcoming_desk_mandatory'
          ? 'Upcoming projects require Desk Feasibility first. Master Password is required to import a site list directly.'
          : lock.lockReason === 'desk_linked'
            ? 'Sites for this project come from Desk Feasibility. Master Password is required to import extra sites.'
            : 'Site list is already fixed. Master Password is required to import/modify sites.';
      res.status(403).json({ error: msg });
      return;
    }
  }

  const parsedRows: Array<{ site_code?: string; site_name: string; location: string; contact_person: string; contact_number: string }> = [];
  const lowerName = req.file.originalname.toLowerCase();

  try {
    if (lowerName.endsWith('.csv')) {
      const text = req.file.buffer.toString('utf8');
      const lines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const splitCsvLine = (line: string): string[] => {
        const out: string[] = [];
        let cur = '';
        let inQuotes = false;
        for (let i = 0; i < line.length; i++) {
          const ch = line[i];
          if (ch === '"') {
            inQuotes = !inQuotes;
          } else if (ch === ',' && !inQuotes) {
            out.push(cur.trim());
            cur = '';
          } else {
            cur += ch;
          }
        }
        out.push(cur.trim());
        return out;
      };
      if (lines.length > 0) {
        const firstCols = splitCsvLine(lines[0]).map((c) => c.toLowerCase());
        const hasHeader = firstCols.some((c) => c.includes('site') || c.includes('name') || c.includes('location'));
        const startIdx = hasHeader ? 1 : 0;
        const nameIdx = hasHeader ? Math.max(0, firstCols.findIndex((c) => c.includes('site') && c.includes('name') || c === 'name' || c === 'site')) : 0;
        const codeIdx = hasHeader ? firstCols.findIndex((c) => c.includes('code')) : -1;
        const locIdx = hasHeader ? firstCols.findIndex((c) => c.includes('loc') || c.includes('addr') || c.includes('district')) : 1;
        const contactIdx = hasHeader ? firstCols.findIndex((c) => c.includes('person') || (c.includes('contact') && !c.includes('num') && !c.includes('phone'))) : 2;
        const phoneIdx = hasHeader ? firstCols.findIndex((c) => c.includes('phone') || c.includes('mobile') || c.includes('num')) : 3;

        for (let i = startIdx; i < lines.length; i++) {
          const cols = splitCsvLine(lines[i]);
          const siteName = (cols[nameIdx >= 0 ? nameIdx : 0] || '').trim();
          if (!siteName) continue;
          parsedRows.push({
            site_code: codeIdx >= 0 ? cols[codeIdx] : '',
            site_name: siteName,
            location: locIdx >= 0 ? (cols[locIdx] || '').trim() : '',
            contact_person: contactIdx >= 0 ? (cols[contactIdx] || '').trim() : '',
            contact_number: phoneIdx >= 0 ? (cols[phoneIdx] || '').trim() : '',
          });
        }
      }
    } else {
      const workbook = new ExcelJS.Workbook();
      const arrayBuf = req.file.buffer.buffer.slice(
        req.file.buffer.byteOffset,
        req.file.buffer.byteOffset + req.file.buffer.byteLength
      ) as ArrayBuffer;
      await workbook.xlsx.load(arrayBuf);
      const sheet = workbook.worksheets[0];
      if (!sheet) {
        res.status(400).json({ error: 'The Excel file has no readable worksheet.' });
        return;
      }
      const rowsMatrix: string[][] = [];
      sheet.eachRow((row) => {
        const vals: string[] = [];
        row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
          vals[colNumber - 1] = String(cell.text ?? cell.value ?? '').trim();
        });
        if (vals.some(Boolean)) rowsMatrix.push(vals);
      });
      if (rowsMatrix.length > 0) {
        const firstCols = rowsMatrix[0].map((c) => (c || '').toLowerCase());
        const hasHeader = firstCols.some((c) => c.includes('site') || c.includes('name') || c.includes('location'));
        const startIdx = hasHeader ? 1 : 0;
        const nameIdx = hasHeader ? Math.max(0, firstCols.findIndex((c) => (c.includes('site') && c.includes('name')) || c === 'name' || c === 'site')) : 0;
        const codeIdx = hasHeader ? firstCols.findIndex((c) => c.includes('code')) : -1;
        const locIdx = hasHeader ? firstCols.findIndex((c) => c.includes('loc') || c.includes('addr') || c.includes('district')) : 1;
        const contactIdx = hasHeader ? firstCols.findIndex((c) => c.includes('person') || (c.includes('contact') && !c.includes('num') && !c.includes('phone'))) : 2;
        const phoneIdx = hasHeader ? firstCols.findIndex((c) => c.includes('phone') || c.includes('mobile') || c.includes('num')) : 3;
        const divIdx = hasHeader ? firstCols.findIndex((c) => c.includes('division') || c.includes('region')) : -1;
        const gpsIdx = hasHeader ? firstCols.findIndex((c) => c.includes('gps') || c.includes('coord') || c.includes('lat')) : -1;
        const wattIdx = hasHeader ? firstCols.findIndex((c) => c.includes('watt') || c.includes('panel')) : -1;

        for (let i = startIdx; i < rowsMatrix.length; i++) {
          const cols = rowsMatrix[i];
          const siteName = (cols[nameIdx >= 0 ? nameIdx : 0] || '').trim();
          if (!siteName) continue;
          parsedRows.push({
            site_code: codeIdx >= 0 ? cols[codeIdx] : '',
            site_name: siteName,
            location: locIdx >= 0 ? (cols[locIdx] || '').trim() : '',
            contact_person: contactIdx >= 0 ? (cols[contactIdx] || '').trim() : '',
            contact_number: phoneIdx >= 0 ? (cols[phoneIdx] || '').trim() : '',
            division: divIdx >= 0 ? (cols[divIdx] || '').trim() : '',
            gps_coords: gpsIdx >= 0 ? (cols[gpsIdx] || '').trim() : '',
            panel_watt: wattIdx >= 0 ? Number(String(cols[wattIdx] || '').replace(/[^\d.]/g, '')) || 0 : 0,
          } as any);
        }
      }
    }
  } catch (err) {
    res.status(400).json({ error: `Unable to parse file: ${err instanceof Error ? err.message : 'invalid format'}` });
    return;
  }

  if (parsedRows.length === 0) {
    res.status(400).json({ error: 'No valid site rows found in the uploaded file.' });
    return;
  }

  const existingSiteRows = db
    .prepare('SELECT id, site_name FROM project_sites WHERE project_id = ?')
    .all(projectId) as Array<{ id: number; site_name: string }>;
  const existingNames = new Set(existingSiteRows.map((s) => s.site_name.trim().toLowerCase()));
  let nextIdx = existingSiteRows.length + 1;
  const now = new Date().toISOString();
  const insertSite = db.prepare(
    'INSERT INTO project_sites (project_id, site_code, site_name, location, division, gps_coords, contact_person, contact_number, panel_config_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  );
  let importedCount = 0;
  let skippedDuplicates = 0;
  for (const row of parsedRows as any[]) {
    const cleanName = String(row.site_name || '').trim();
    if (!cleanName) continue;
    if (existingNames.has(cleanName.toLowerCase())) {
      skippedDuplicates++;
      continue;
    }
    const code = row.site_code && row.site_code.trim() ? row.site_code.trim().toUpperCase() : `S${String(nextIdx).padStart(2, '0')}`;
    let panelJson = '{}';
    const w = Number(row.panel_watt || 0);
    if (w >= 200 && w <= 1000) {
      const match = db.prepare('SELECT * FROM solar_panel_catalog WHERE watt = ? LIMIT 1').get(w) as any;
      panelJson = match
        ? JSON.stringify({
            panel_code: match.code,
            panel_brand: match.brand,
            panel_model: match.model,
            panel_label: match.label,
            panel_watt: match.watt,
            panel_length_ft: match.length_ft,
            panel_width_in: match.width_in,
            joint_gap_in: match.joint_gap_in,
          })
        : JSON.stringify({ panel_watt: w, panel_label: `${w}W Panel` });
    }
    insertSite.run(
      projectId,
      code,
      cleanName,
      row.location || '',
      row.division || '',
      row.gps_coords || '',
      row.contact_person || '',
      row.contact_number || '',
      panelJson,
      now
    );
    existingNames.add(cleanName.toLowerCase());
    nextIdx++;
    importedCount++;
  }

  if (importedCount > 0) {
    db.prepare('UPDATE projects SET sites_locked = 1 WHERE id = ?').run(projectId);
  }
  syncSolarProjectMetrics(projectId);

  logAudit('project', 'import_sites', 'project', projectId, `Imported ${importedCount} sites (${skippedDuplicates} duplicate skipped) into ${proj.project_code}${importedCount > 0 ? ' [Site list locked]' : ''}`);
  scheduleDriveSnapshot('sites_imported');
  res.status(201).json({ importedCount, skippedDuplicates, sitesLocked: importedCount > 0 || lock.sitesLocked });
});

app.get('/api/projects/:id/sites/template-xlsx', async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code, title FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string; title: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Office Management';
  const ws = wb.addWorksheet('Sites Import');
  ws.columns = [
    { header: 'Site Code (Optional)', key: 'code', width: 18 },
    { header: 'Site Name *', key: 'name', width: 32 },
    { header: 'Division', key: 'division', width: 18 },
    { header: 'Location / Address', key: 'location', width: 30 },
    { header: 'GPS Coords', key: 'gps', width: 22 },
    { header: 'Contact Person', key: 'contact', width: 24 },
    { header: 'Contact Mobile', key: 'mobile', width: 18 },
    { header: 'Panel Watt (Solar Optional)', key: 'watt', width: 24 },
  ];
  const hdr = ws.getRow(1);
  hdr.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  hdr.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
  ws.addRow(['S01', 'Dhaka Head Office', 'Dhaka', 'Mirpur-10, Dhaka', '23.8069, 90.3687', 'Mr. Rahim', '01700-000001', 650]);
  ws.addRow(['S02', 'Barishal Range Campus', 'Barishal', 'Sadar Road, Barishal', '22.7010, 90.3535', 'Engr. Karim', '01800-000002', 585]);
  ws.addRow(['', 'Khulna Regional Office', 'Khulna', 'Boyra, Khulna', '', '', '', '']);
  const guide = wb.addWorksheet('Instructions');
  guide.columns = [{ header: 'Column', width: 26 }, { header: 'How to Fill', width: 65 }];
  guide.getRow(1).font = { bold: true };
  guide.addRow(['Site Code (Optional)', 'Leave blank to auto-generate S01, S02, S03...']);
  guide.addRow(['Site Name *', 'Required. Duplicate site names in this project are skipped safely.']);
  guide.addRow(['Division', 'e.g., Dhaka, Chattogram, Rajshahi, Khulna, Barishal, Sylhet, Rangpur, Mymensingh.']);
  guide.addRow(['Panel Watt (Solar Optional)', 'Leave blank to inherit Project default panel; enter 585 / 650 / 720 etc. for site-specific panel.']);
  guide.addRow(['After Import', 'Upload each site building survey Excel from the Site card using "Import Excel".']);
  const buf = Buffer.from(await wb.xlsx.writeBuffer());
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${sanitizeFolderSegment(proj.project_code || 'Project')}_Bulk_Sites_Template.xlsx"`);
  res.send(buf);
});

app.post('/api/projects/:id/tasks', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, has_multiple_sites, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; has_multiple_sites: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const { title, description, task_scope, site_mode, site_id, assigned_to, assigned_contact, scheduled_date } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Task title is required.' });
    return;
  }

  const cleanTitle = cleanReportText(String(title).trim());
  const now = new Date().toISOString();
  const insertTask = db.prepare(
    `INSERT INTO project_tasks (project_id, site_id, task_scope, sequence_order, title, description, assigned_to, assigned_contact, scheduled_date, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  );

  const createdIds: number[] = [];
  const wantsAllSites = Boolean(proj.has_multiple_sites) && site_mode === 'ALL_SITES' && task_scope !== 'combined';

  if (wantsAllSites) {
    const sites = db.prepare('SELECT id, site_name FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as Array<{
      id: number;
      site_name: string;
    }>;
    const maxSiteSeqStmt = db.prepare(
      `SELECT COALESCE(MAX(sequence_order), 0) as maxSeq FROM project_tasks WHERE project_id = ? AND site_id = ?`
    );
    for (const s of sites) {
      const seqRow = maxSiteSeqStmt.get(projectId, s.id) as { maxSeq: number };
      const info = insertTask.run(
        projectId,
        s.id,
        'site',
        seqRow.maxSeq + 1,
        cleanTitle,
        String(description || '').trim(),
        String(assigned_to || '').trim(),
        String(assigned_contact || '').trim(),
        String(scheduled_date || '').trim(),
        now,
        now
      );
      createdIds.push(Number(info.lastInsertRowid));
    }
    logAudit(
      'project',
      'create_tasks_all_sites',
      'project',
      projectId,
      `Assigned "${cleanTitle}" individually across ${sites.length} sites in ${proj.project_code}`
    );
  } else {
    const isSiteTask = Boolean(proj.has_multiple_sites) && task_scope !== 'combined' && Boolean(site_id);
    const resolvedSiteId = isSiteTask ? Number(site_id) : null;
    const resolvedScope = isSiteTask ? 'site' : 'combined';
    const maxSeqRow = resolvedScope === 'site' && resolvedSiteId
      ? (db
          .prepare('SELECT COALESCE(MAX(sequence_order), 0) as maxSeq FROM project_tasks WHERE project_id = ? AND site_id = ?')
          .get(projectId, resolvedSiteId) as { maxSeq: number })
      : (db
          .prepare(`SELECT COALESCE(MAX(sequence_order), 0) as maxSeq FROM project_tasks WHERE project_id = ? AND (task_scope = 'combined' OR site_id IS NULL)`)
          .get(projectId) as { maxSeq: number });

    const info = insertTask.run(
      projectId,
      resolvedSiteId,
      resolvedScope,
      maxSeqRow.maxSeq + 1,
      cleanTitle,
      String(description || '').trim(),
      String(assigned_to || '').trim(),
      String(assigned_contact || '').trim(),
      String(scheduled_date || '').trim(),
      now,
      now
    );
    createdIds.push(Number(info.lastInsertRowid));
    logAudit('project', 'create_task', 'project', projectId, `Added sequential ${resolvedScope} task "${cleanTitle}" to ${proj.project_code}`);
  }

  scheduleDriveSnapshot('project_task_created');
  res.status(201).json({ ids: createdIds });
});

app.put('/api/projects/:id/tasks/:taskId', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const taskId = Number(req.params.taskId);
  const existing = db.prepare('SELECT * FROM project_tasks WHERE id = ?').get(taskId) as
    | { id: number; title: string; site_id: number | null; task_scope: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }

  const { title, description, assigned_to, assigned_contact, scheduled_date, status, site_id, task_scope } = req.body || {};
  const nextSiteId = site_id !== undefined ? (site_id ? Number(site_id) : null) : existing.site_id;
  const nextScope = task_scope ?? (nextSiteId ? 'site' : 'combined');
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE project_tasks SET
      title = COALESCE(?, title),
      description = COALESCE(?, description),
      assigned_to = COALESCE(?, assigned_to),
      assigned_contact = COALESCE(?, assigned_contact),
      scheduled_date = COALESCE(?, scheduled_date),
      status = COALESCE(?, status),
      site_id = ?,
      task_scope = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    title ? cleanReportText(String(title).trim()) : null,
    description ?? null,
    assigned_to ?? null,
    assigned_contact ?? null,
    scheduled_date ?? null,
    status ?? null,
    nextSiteId,
    nextScope,
    now,
    taskId
  );

  logAudit('project', 'edit_task', 'project_task', taskId, `Edited task "${existing.title}" -> ${title || existing.title}`);
  scheduleDriveSnapshot('project_task_edited');
  res.json({ ok: true });
});

app.post('/api/projects/:id/tasks/reorder', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const { orderedTaskIds, reason } = req.body || {};
  if (!Array.isArray(orderedTaskIds) || orderedTaskIds.length === 0) {
    res.status(400).json({ error: 'orderedTaskIds array is required.' });
    return;
  }

  const now = new Date().toISOString();
  const stmt = db.prepare('UPDATE project_tasks SET sequence_order = ?, updated_at = ? WHERE id = ? AND project_id = ?');
  orderedTaskIds.forEach((tid: number, idx: number) => {
    stmt.run(idx + 1, now, Number(tid), projectId);
  });

  logAudit(
    'project',
    'sequence_override',
    'project',
    projectId,
    `Password-verified sequence override on project #${projectId}${reason ? `: ${reason}` : ''}`,
    { orderedTaskIds }
  );
  scheduleDriveSnapshot('task_sequence_override');
  res.json({ ok: true });
});

app.patch('/api/projects/:id/tasks/:taskId/assign', (req, res) => {
  const projectId = Number(req.params.id);
  const taskId = Number(req.params.taskId);
  const task = db.prepare('SELECT id, title FROM project_tasks WHERE id = ? AND project_id = ?').get(taskId, projectId) as
    | { id: number; title: string }
    | undefined;
  if (!task) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  const { assigned_to, assigned_contact } = req.body || {};
  const now = new Date().toISOString();
  const nextPerson = String(assigned_to || '').trim();
  const nextContact = String(assigned_contact || '').trim();
  db.prepare('UPDATE project_tasks SET assigned_to = ?, assigned_contact = ?, updated_at = ? WHERE id = ?').run(
    nextPerson,
    nextContact,
    now,
    taskId
  );
  logAudit('project', 'handover_task', 'project_task', taskId, `Handed over "${task.title}" to ${nextPerson || 'Unassigned'}`);
  scheduleDriveSnapshot('task_handover');
  res.json({ ok: true });
});

app.post('/api/projects/:id/tasks/:taskId/progress', (req, res) => {
  const projectId = Number(req.params.id);
  const taskId = Number(req.params.taskId);

  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as
    | { id: number; backfill_locked: number; has_multiple_sites: number }
    | undefined;
  const task = db.prepare('SELECT * FROM project_tasks WHERE id = ? AND project_id = ?').get(taskId, projectId) as
    | {
        id: number;
        site_id: number | null;
        task_scope: string;
        sequence_order: number;
        title: string;
        status: string;
        assigned_to: string;
        assigned_contact: string;
      }
    | undefined;

  if (!project || !task) {
    res.status(404).json({ error: 'Project or task not found.' });
    return;
  }

  const { log_date, note, outcome, handover_to, handover_contact, followup_feedback, password } = req.body || {};
  if (!note || !String(note).trim()) {
    res.status(400).json({ error: 'Progress update note is required.' });
    return;
  }

  const todayYmd = new Date().toISOString().slice(0, 10);
  const chosenDate = String(log_date || todayYmd).trim();

  if (project.backfill_locked && chosenDate < todayYmd) {
    res.status(400).json({ error: 'Historical backfilling is locked for this project. Unlock in Project Settings with Master Password.' });
    return;
  }

  // Enforce independent sequence order: site tasks check same site_id only; combined tasks check combined scope only
  const blockingTask =
    task.task_scope === 'site' && task.site_id
      ? (db
          .prepare(
            `SELECT id, sequence_order, title FROM project_tasks
             WHERE project_id = ? AND site_id = ? AND sequence_order < ? AND status != 'completed'
             ORDER BY sequence_order ASC LIMIT 1`
          )
          .get(projectId, task.site_id, task.sequence_order) as { id: number; sequence_order: number; title: string } | undefined)
      : (db
          .prepare(
            `SELECT id, sequence_order, title FROM project_tasks
             WHERE project_id = ? AND (task_scope = 'combined' OR site_id IS NULL) AND sequence_order < ? AND status != 'completed'
             ORDER BY sequence_order ASC LIMIT 1`
          )
          .get(projectId, task.sequence_order) as { id: number; sequence_order: number; title: string } | undefined);

  if (blockingTask) {
    if (!password || !verifyMasterPassword(password)) {
      res.status(409).json({
        code: 'SEQUENCE_LOCKED',
        error: `Sequence lock active: Complete #${blockingTask.sequence_order} "${blockingTask.title}" first, or verify Master Password to override sequence.`,
      });
      return;
    }
    logAudit(
      'project',
      'sequence_override',
      'project_task',
      taskId,
      `Logged out-of-order progress on "${task.title}" ahead of "${blockingTask.title}"`
    );
  }

  const settings = getSettings();
  const cleanOutcome = ['partial', 'completed', 'blocked'].includes(outcome) ? outcome : 'partial';
  const cleanNote = sanitizeLineText(String(note).trim(), settings.autoCleanSpelling);
  const cleanFeedback = sanitizeLineText(String(followup_feedback || '').trim(), settings.autoCleanSpelling);
  const cleanHandoverTo = String(handover_to || '').trim();
  const cleanHandoverContact = String(handover_contact || '').trim();
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO task_progress_logs (
      task_id, project_id, site_id, log_date, note, outcome, logged_by, handover_to, handover_contact, followup_feedback, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?)`
  ).run(
    taskId,
    projectId,
    task.site_id,
    chosenDate,
    cleanNote,
    cleanOutcome,
    cleanHandoverTo,
    cleanHandoverContact,
    cleanFeedback,
    now
  );

  const nextStatus = cleanOutcome === 'completed' ? 'completed' : 'in_progress';
  let nextAssignedTo = task.assigned_to || '';
  let nextAssignedContact = task.assigned_contact || '';

  // Automatically transfer active task responsibility on handover so Tomorrow's Plan shows the NEW responsible person
  if (cleanHandoverTo && settings.autoTransferOnHandover) {
    const samePerson = nextAssignedTo.toLowerCase() === cleanHandoverTo.toLowerCase();
    nextAssignedTo = cleanHandoverTo;
    nextAssignedContact = cleanHandoverContact || (samePerson ? nextAssignedContact : '');
  }

  db.prepare('UPDATE project_tasks SET status = ?, assigned_to = ?, assigned_contact = ?, updated_at = ? WHERE id = ?').run(
    nextStatus,
    nextAssignedTo,
    nextAssignedContact,
    now,
    taskId
  );

  logAudit(
    'project',
    'log_progress',
    'project_task',
    taskId,
    `${chosenDate} — ${task.title} (${cleanOutcome})${cleanHandoverTo ? ` [Handed over -> ${cleanHandoverTo}]` : ''}: ${cleanNote.slice(0, 80)}`
  );
  scheduleDriveSnapshot('progress_logged');
  res.status(201).json({ ok: true, status: nextStatus, assigned_to: nextAssignedTo, assigned_contact: nextAssignedContact });
});

app.delete('/api/projects/:id/tasks/:taskId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const taskId = Number(req.params.taskId);
  const existing = db.prepare('SELECT title FROM project_tasks WHERE id = ?').get(taskId) as { title: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Task not found.' });
    return;
  }
  db.prepare('DELETE FROM project_tasks WHERE id = ?').run(taskId);
  logAudit('project', 'delete_task', 'project_task', taskId, `Deleted task "${existing.title}"`);
  scheduleDriveSnapshot('project_task_deleted');
  res.json({ ok: true });
});

// ---------- PROJECT WORKFLOW TEMPLATES (1-CLICK BULK INSERT) ----------
const trimVisitText = (v: unknown) => String(v || '').replace(/\s+/g, ' ').trim();
const todayDateStr = () => new Date().toISOString().slice(0, 10);

app.post('/api/projects/:id/tasks/apply-template', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, title FROM projects WHERE id = ?').get(projectId) as
    | { id: number; title: string }
    | undefined;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { tasks, templateLabel, siteId } = req.body || {};
  if (!Array.isArray(tasks) || tasks.length === 0) {
    res.status(400).json({ error: 'Template tasks list is empty.' });
    return;
  }
  const numericSiteId = siteId ? Number(siteId) : null;
  const scope: 'combined' | 'site' = numericSiteId ? 'site' : 'combined';

  const existingRows = numericSiteId
    ? (db.prepare('SELECT title FROM project_tasks WHERE project_id = ? AND site_id = ?').all(projectId, numericSiteId) as Array<{ title: string }>)
    : (db.prepare("SELECT title FROM project_tasks WHERE project_id = ? AND (site_id IS NULL AND task_scope != 'site')").all(projectId) as Array<{ title: string }>);
  const existingTitles = new Set(existingRows.map((r) => r.title.trim().toLowerCase()));

  const maxRow = numericSiteId
    ? (db.prepare('SELECT COALESCE(MAX(sequence_order), 0) AS m FROM project_tasks WHERE project_id = ? AND site_id = ?').get(projectId, numericSiteId) as { m: number })
    : (db.prepare("SELECT COALESCE(MAX(sequence_order), 0) AS m FROM project_tasks WHERE project_id = ? AND (site_id IS NULL AND task_scope != 'site')").get(projectId) as { m: number });
  let nextSeq = Number(maxRow?.m || 0) + 1;

  const now = new Date().toISOString();
  const insertStmt = db.prepare(
    `INSERT INTO project_tasks
      (project_id, site_id, task_scope, sequence_order, title, description, assigned_to, assigned_contact, scheduled_date, status, task_origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, '', '', '', 'pending', 'normal', ?, ?)`
  );

  let inserted = 0;
  let skipped = 0;
  for (const item of tasks) {
    const title = trimVisitText(typeof item === 'string' ? item : item?.title);
    if (!title) continue;
    if (existingTitles.has(title.toLowerCase())) {
      skipped += 1;
      continue;
    }
    insertStmt.run(projectId, numericSiteId, scope, nextSeq++, title, '', now, now);
    existingTitles.add(title.toLowerCase());
    inserted += 1;
  }

  logAudit(
    'project',
    'apply_template',
    'project',
    projectId,
    `Applied workflow template "${trimVisitText(templateLabel || 'Template')}" (${inserted} added, ${skipped} skipped)`
  );
  scheduleDriveSnapshot('project_template_applied');
  res.status(201).json({ ok: true, inserted, skipped });
});

// ---------- PROJECT SITE VISIT & SURVEY FORMS ----------
const ALLOWED_VISIT_FORM_TYPES = new Set([
  'solar_site_visit',
  'compliance_inspection',
  'tax_vat_audit',
  'epc_site_survey',
  'meeting_note',
]);
const ALLOWED_VISIT_STATUS = new Set(['draft', 'completed', 'approved']);

interface SyncVisitFormOptions {
  forceSync?: boolean;
  password?: string;
  forceOverwriteVerified?: boolean;
}

function syncVisitFormToSolarBuildings(
  projectId: number,
  formRow: Record<string, any>,
  options?: SyncVisitFormOptions
): {
  synced: boolean;
  siteId?: number | null;
  siteCreated?: boolean;
  createdCount: number;
  updatedCount: number;
  skippedVerifiedCount: number;
  linkedBuildingIds: number[];
  warning?: string;
} {
  const result = {
    synced: false,
    siteId: (formRow?.site_id ? Number(formRow.site_id) : null) as number | null,
    siteCreated: false,
    createdCount: 0,
    updatedCount: 0,
    skippedVerifiedCount: 0,
    linkedBuildingIds: [] as number[],
    warning: undefined as string | undefined,
  };

  if (!formRow || formRow.form_type !== 'solar_site_visit') return result;

  const proj = db
    .prepare('SELECT id, title, solar_type, solar_assumptions_json FROM projects WHERE id = ?')
    .get(projectId) as { id: number; title: string; solar_type?: string; solar_assumptions_json?: string } | undefined;
  if (!proj) return result;

  let currentSite = result.siteId
    ? (db.prepare('SELECT * FROM project_sites WHERE id = ? AND project_id = ?').get(result.siteId, projectId) as Record<string, any> | undefined)
    : undefined;

  const structured = parseVisitFormStructured(
    String(formRow.data_json || '{}'),
    proj as any,
    currentSite as any
  );

  if (!options?.forceSync && structured.sync_to_solar === false) {
    return result;
  }

  const assumptions = parseSolarAssumptions(proj.solar_assumptions_json);
  const visitSummary = computeMultiBuildingVisitSummary(structured, assumptions);

  // Determine whether there are actionable roof measurements (or already linked records) to sync
  const hasAnyBuildingData = structured.buildings.some((b) => {
    const eff = getEffectiveUsableSqft(b);
    return (
      Boolean(b.linked_building_id) ||
      eff.usableAreaSqft > 0 ||
      Number(b.proposed_kwp_override || 0) > 0 ||
      b.data_status === 'Not suitable' ||
      structured.buildings.length > 1
    );
  });

  if (!hasAnyBuildingData && !options?.forceSync) {
    return result;
  }

  // Resolve target siteId cleanly
  if (!currentSite) {
    const allSites = db
      .prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC')
      .all(projectId) as Array<Record<string, any>>;
    if (allSites.length === 1) {
      currentSite = allSites[0];
      result.siteId = Number(currentSite.id);
      db.prepare('UPDATE project_visit_forms SET site_id = ? WHERE id = ?').run(result.siteId, formRow.id);
    } else if (allSites.length > 1) {
      result.warning =
        'Multiple sites exist in this project. Select the Linked Site on this form to sync its buildings into Feasibility & Excel reports.';
      return result;
    } else {
      const lock = getProjectSiteLockStatus(projectId);
      const pw = String(options?.password || '');
      if (lock.requiresPasswordForSiteEdit && (!pw || !verifyMasterPassword(pw))) {
        result.warning =
          lock.lockReason === 'upcoming_desk_mandatory'
            ? 'Visit form saved. Complete Desk Feasibility (GE) or use Master Password to auto-create the Site in Feasibility reports.'
            : 'Visit form saved. Site list is protected — enter Master Password to auto-create a Site.';
        return result;
      }
      const nowSite = new Date().toISOString();
      const siteName =
        trimVisitText(formRow.location_summary) ||
        trimVisitText(formRow.title).replace(/^Solar Survey\s*[—-]\s*/i, '') ||
        proj.title ||
        'Site 1';
      const insSite = db
        .prepare(
          'INSERT INTO project_sites (project_id, site_code, site_name, location, division, gps_coords, contact_person, contact_number, contacts_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(
          projectId,
          'S01',
          siteName,
          trimVisitText(formRow.location_summary),
          '',
          trimVisitText(structured.common.gps_coords),
          trimVisitText(formRow.contact_person),
          String(formRow.contact_number || '').trim(),
          JSON.stringify(
            formRow.contact_person || formRow.contact_number
              ? [{ name: trimVisitText(formRow.contact_person), designation: 'Site Contact', mobile: String(formRow.contact_number || '').trim() }]
              : []
          ),
          nowSite
        );
      result.siteId = Number(insSite.lastInsertRowid);
      result.siteCreated = true;
      currentSite = db.prepare('SELECT * FROM project_sites WHERE id = ?').get(result.siteId) as Record<string, any>;
      db.prepare('UPDATE project_visit_forms SET site_id = ? WHERE id = ?').run(result.siteId, formRow.id);
    }
  }

  const targetSiteId = Number(currentSite.id);
  const c = structured.common;

  // Merge Site Common Power & Utility profile back onto project_sites
  try {
    let existingProf: Record<string, any> = {};
    try {
      existingProf = JSON.parse(String(currentSite.site_common_profile_json || '{}')) || {};
    } catch {
      existingProf = {};
    }
    const mergedContacts =
      Array.isArray(existingProf.contacts) && existingProf.contacts.length > 0
        ? existingProf.contacts
        : formRow.contact_person || formRow.contact_number
          ? [{ name: trimVisitText(formRow.contact_person), designation: 'Site Contact', mobile: String(formRow.contact_number || '').trim() }]
          : [];
    const mergedProf = {
      ...existingProf,
      default_survey_date: String(formRow.visit_date || existingProf.default_survey_date || ''),
      contacts: mergedContacts,
      utility: c.discom || existingProf.utility || '',
      tariff_category: c.tariff_category || existingProf.tariff_category || '',
      avg_monthly_kwh: c.monthly_kwh || existingProf.avg_monthly_kwh || '',
      merged_sanctioned_load_kw: c.sanctioned_load_kw || existingProf.merged_sanctioned_load_kw || '',
      pf: c.pf || existingProf.pf || '0.95',
      phase: c.connection_voltage.includes('1 Phase') ? '1-phase' : '3-phase',
      earthing: c.earthing_la
        ? c.earthing_la.toLowerCase().includes('need')
          ? 'No'
          : 'Yes'
        : existingProf.earthing || '',
      substations: c.substations.length > 0 ? c.substations : existingProf.substations || [],
      generators: c.generators.length > 0 ? c.generators : existingProf.generators || [],
      net_metering_notes:
        [c.net_metering_status, c.meter_account_no ? `Meter: ${c.meter_account_no}` : '']
          .filter(Boolean)
          .join(' · ') || existingProf.net_metering_notes || '',
    };
    db.prepare(
      `UPDATE project_sites SET
        gps_coords = CASE WHEN ? != '' THEN ? ELSE gps_coords END,
        location = CASE WHEN TRIM(COALESCE(location, '')) = '' AND ? != '' THEN ? ELSE location END,
        contact_person = CASE WHEN TRIM(COALESCE(contact_person, '')) = '' AND ? != '' THEN ? ELSE contact_person END,
        contact_number = CASE WHEN TRIM(COALESCE(contact_number, '')) = '' AND ? != '' THEN ? ELSE contact_number END,
        site_common_profile_json = ?
       WHERE id = ? AND project_id = ?`
    ).run(
      trimVisitText(c.gps_coords),
      trimVisitText(c.gps_coords),
      trimVisitText(formRow.location_summary),
      trimVisitText(formRow.location_summary),
      trimVisitText(formRow.contact_person),
      trimVisitText(formRow.contact_person),
      String(formRow.contact_number || '').trim(),
      String(formRow.contact_number || '').trim(),
      JSON.stringify(mergedProf),
      targetSiteId,
      projectId
    );
  } catch {
    // non-fatal common profile merge
  }

  const now = new Date().toISOString();
  const clusterName = visitSummary.isClusterOpex
    ? `${currentSite.site_code || currentSite.site_name} Cluster`
    : '';

  const siteExistingBuildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? AND site_id = ? ORDER BY id ASC')
    .all(projectId, targetSiteId) as Array<Record<string, any>>;

  structured.buildings.forEach((b, idx) => {
    const effArea = getEffectiveUsableSqft(b);
    if (
      !b.linked_building_id &&
      effArea.usableAreaSqft <= 0 &&
      Number(b.proposed_kwp_override || 0) <= 0 &&
      b.data_status !== 'Not suitable'
    ) {
      return;
    }

    let existingMatch: Record<string, any> | undefined;
    if (b.linked_building_id) {
      existingMatch = db
        .prepare('SELECT * FROM solar_buildings WHERE id = ? AND project_id = ?')
        .get(Number(b.linked_building_id), projectId) as Record<string, any> | undefined;
    }
    if (!existingMatch) {
      const targetName = trimVisitText(b.building_name || `Building ${idx + 1}`).toLowerCase();
      existingMatch = siteExistingBuildings.find(
        (eb) => trimVisitText(eb.building_name).toLowerCase() === targetName
      );
    }

    const assignedSub = c.substations.find((s) => s.id === b.assigned_substation_id) || c.substations[0];
    const assignedGen =
      c.generators.find((g) => b.assigned_generator_ids.includes(g.id)) || c.generators[0];

    let existingBlocks = existingMatch ? parseRoofBlocks(existingMatch.roof_blocks_json) : [];
    const existingAreaSum = calcSumArea(existingBlocks);
    const formNsEwBlocks = Array.isArray(b.ns_ew_blocks)
      ? b.ns_ew_blocks
          .map((blk: any, bIdx: number) => {
            const ns = Number(blk?.ns_ft);
            const ew = Number(blk?.ew_ft);
            if (!Number.isFinite(ns) || !Number.isFinite(ew) || ns <= 0 || ew <= 0) return null;
            return {
              id: `blk_${bIdx + 1}`,
              label: trimVisitText(blk?.label) || `Zone ${bIdx + 1}`,
              ns_ft: Number(ns.toFixed(2)),
              ew_ft: Number(ew.toFixed(2)),
              area_sqft: Number((ns * ew).toFixed(2)),
              manual_override: false,
            };
          })
          .filter(Boolean)
      : [];
    const keepExistingDimensionBlocks =
      formNsEwBlocks.length === 0 &&
      existingBlocks.length > 0 &&
      existingBlocks.some((blk) => Number(blk.ns_ft) > 0 && Number(blk.ew_ft) > 0) &&
      Math.abs(existingAreaSum - effArea.usableAreaSqft) < 1;

    const nextRoofBlocks =
      formNsEwBlocks.length > 0
        ? formNsEwBlocks
        : keepExistingDimensionBlocks
          ? existingBlocks
          : [
              {
                id: 'blk_1',
                label:
                  b.area_input_mode === 'gross'
                    ? `Gross ${effArea.grossAreaSqft} - ${effArea.obstaclePct}% obs`
                    : 'Usable Roof Area',
                ns_ft: null,
                ew_ft: null,
                area_sqft: effArea.usableAreaSqft,
                manual_override: true,
              },
            ];

    const routeM = Number(b.inverter_db_distance_m || 0);
    const remarksParts = [
      b.safety_observations,
      b.roof_orientation ? `Orient: ${b.roof_orientation}` : '',
      b.tilt_deg ? `Tilt: ${b.tilt_deg}°` : '',
      b.shading_level && b.shading_level !== 'None / Clear' ? `Shade: ${b.shading_level}` : '',
      b.proposed_kwp_override ? `Target DC Override: ${b.proposed_kwp_override} kWp` : '',
    ]
      .map((x) => trimVisitText(x))
      .filter(Boolean);

    const payloadBody: Record<string, any> = {
      ...(existingMatch || {}),
      site_id: targetSiteId,
      building_code:
        trimVisitText(b.building_code) ||
        existingMatch?.building_code ||
        `B${String(idx + 1).padStart(2, '0')}`,
      building_name: trimVisitText(b.building_name) || `Building ${idx + 1}`,
      survey_date: String(formRow.visit_date || todayDateStr()),
      contact_person: trimVisitText(formRow.contact_person || currentSite?.contact_person),
      contact_mobile: String(formRow.contact_number || currentSite?.contact_number || '').trim(),
      gps_coords: trimVisitText(c.gps_coords || currentSite?.gps_coords),
      building_height_ft: b.building_height_ft,
      num_floors: b.building_floors,
      roof_type: b.roof_type,
      roof_access: b.roof_access,
      roof_surface: b.roof_surface,
      roof_condition: b.roof_condition,
      waterproofing: b.waterproofing,
      obstacles: b.obstacles,
      obstacles_other: b.obstacles_other,
      roof_blocks: nextRoofBlocks,
      total_usable_area_sqft: effArea.usableAreaSqft,
      data_status: b.data_status,
      electrical: {
        ...(existingMatch ? parseElectricalInfo(existingMatch.electrical_json) : {}),
        utility: c.discom,
        substation_kva: assignedSub?.kva || '',
        voltage_ratio: assignedSub?.voltage_ratio || c.connection_voltage,
        mdb_location: b.inverter_room,
        sanctioned_load_kw: c.sanctioned_load_kw,
        avg_monthly_kwh: c.monthly_kwh,
        tariff_category: c.tariff_category,
        earthing: c.earthing_la
          ? c.earthing_la.toLowerCase().includes('need')
            ? 'No'
            : 'Yes'
          : '',
        phase: c.connection_voltage.includes('1 Phase') ? '1-phase' : '3-phase',
        substation_to_building: routeM > 0 ? `${routeM}m` : '',
        generator_kva: assignedGen?.kva || '',
        ats_available: assignedGen?.ats_available || '',
        pf: c.pf || '0.95',
        existing_mccb_text: b.existing_mccb_text,
        existing_cable_text: b.existing_cable_text,
      },
      new_power_line: {
        needed: routeM > 0,
        approx_length_rm: routeM > 0 ? routeM : null,
        route_description: b.inverter_room || '',
      },
      assigned_substation_id: b.assigned_substation_id || assignedSub?.id || '',
      assigned_generator_ids: b.assigned_generator_ids || [],
      surveyor_name: trimVisitText(formRow.visited_by),
      remarks: remarksParts.join(' | '),
      cluster_group: clusterName || existingMatch?.cluster_group || '',
      manual_opex_override: visitSummary.isClusterOpex ? 1 : Number(existingMatch?.manual_opex_override || 0),
      override_note: visitSummary.isClusterOpex
        ? `Clustered OPEX from Site Visit Form (${visitSummary.totalDcKwp} kWp across ${structured.buildings.length} buildings)`
        : existingMatch?.override_note || '',
      revision_status: existingMatch
        ? existingMatch.revision_status
        : formRow.status === 'approved'
          ? 'Design Verified'
          : 'Survey Draft',
    };

    const d = sanitizeSolarBuildingPayload(payloadBody, proj.solar_assumptions_json);

    if (existingMatch) {
      const isProtectedRev =
        existingMatch.revision_status === 'Design Verified' ||
        existingMatch.revision_status === 'Final As-Built';
      if (isProtectedRev && !options?.forceOverwriteVerified) {
        result.skippedVerifiedCount += 1;
        b.linked_building_id = Number(existingMatch.id);
        result.linkedBuildingIds.push(Number(existingMatch.id));
        return;
      }

      const history = parseRevisionHistory(existingMatch.revision_history_json);
      if (Math.abs(d.total_usable_area_sqft - Number(existingMatch.total_usable_area_sqft || 0)) > 0.01) {
        history.unshift({
          date: now.slice(0, 10),
          status: d.revision_status,
          note: `Synced from Site Visit Form #${formRow.id}`,
          total_area_sqft: d.total_usable_area_sqft,
        });
      }

      db.prepare(
        `UPDATE solar_buildings SET
          site_id = ?, building_code = ?, building_name = ?, survey_date = ?, contact_person = ?, contact_mobile = ?, contacts_json = ?, gps_coords = ?,
          building_height_ft = ?, num_floors = ?, roof_type = ?, roof_access = ?, roof_surface = ?, roof_condition = ?, waterproofing = ?,
          obstacles_json = ?, obstacles_other = ?, photos_json = ?, roof_blocks_json = ?, total_usable_area_sqft = ?, data_status = ?,
          electrical_json = ?, mccb_rows_json = ?, new_power_line_json = ?, sketch_notes = ?, surveyor_name = ?, surveyor_mobile = ?, surveyor_team_json = ?,
          panel_config_json = ?, row_gap_note = ?, signature_note = ?, remarks = ?, revision_status = ?, revision_note = ?, revision_history_json = ?,
          cluster_group = ?, manual_opex_override = ?, override_note = ?, same_design_group = ?, same_design_source_id = ?,
          assigned_substation_id = ?, assigned_generator_ids_json = ?, net_metering_json = ?, updated_at = ?
         WHERE id = ? AND project_id = ?`
      ).run(
        targetSiteId,
        d.building_code || existingMatch.building_code,
        d.building_name,
        d.survey_date,
        d.contact_person,
        d.contact_mobile,
        d.contacts_json,
        d.gps_coords,
        d.building_height_ft,
        d.num_floors,
        d.roof_type,
        d.roof_access,
        d.roof_surface,
        d.roof_condition,
        d.waterproofing,
        d.obstacles_json,
        d.obstacles_other,
        d.photos_json,
        d.roof_blocks_json,
        d.total_usable_area_sqft,
        d.data_status,
        d.electrical_json,
        d.mccb_rows_json,
        d.new_power_line_json,
        d.sketch_notes,
        d.surveyor_name,
        d.surveyor_mobile,
        d.surveyor_team_json,
        d.panel_config_json,
        d.row_gap_note,
        d.signature_note,
        d.remarks,
        d.revision_status,
        `Synced from Visit Form #${formRow.id}`,
        JSON.stringify(history.slice(0, 40)),
        d.cluster_group,
        d.manual_opex_override,
        d.override_note,
        d.same_design_group,
        d.same_design_source_id,
        d.assigned_substation_id || '',
        d.assigned_generator_ids_json || '[]',
        d.net_metering_json,
        now,
        existingMatch.id,
        projectId
      );
      b.linked_building_id = Number(existingMatch.id);
      result.linkedBuildingIds.push(Number(existingMatch.id));
      result.updatedCount += 1;
    } else {
      const bCode =
        d.building_code || `B${String(siteExistingBuildings.length + result.createdCount + 1).padStart(2, '0')}`;
      const initialHistory = JSON.stringify([
        {
          date: now.slice(0, 10),
          status: d.revision_status,
          note: `Created from Site Visit Form #${formRow.id}`,
          total_area_sqft: d.total_usable_area_sqft,
        },
      ]);
      const info = db
        .prepare(
          `INSERT INTO solar_buildings (
            project_id, site_id, building_code, building_name, survey_date, contact_person, contact_mobile, contacts_json, gps_coords,
            building_height_ft, num_floors, roof_type, roof_access, roof_surface, roof_condition, waterproofing,
            obstacles_json, obstacles_other, photos_json, roof_blocks_json, total_usable_area_sqft, data_status,
            electrical_json, mccb_rows_json, new_power_line_json, sketch_notes, surveyor_name, surveyor_mobile, surveyor_team_json,
            panel_config_json, row_gap_note, signature_note, remarks, revision_status, revision_note, revision_history_json,
            cluster_group, manual_opex_override, override_note, net_metering_json, same_design_group, same_design_source_id,
            assigned_substation_id, assigned_generator_ids_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          projectId,
          targetSiteId,
          bCode,
          d.building_name,
          d.survey_date,
          d.contact_person,
          d.contact_mobile,
          d.contacts_json,
          d.gps_coords,
          d.building_height_ft,
          d.num_floors,
          d.roof_type,
          d.roof_access,
          d.roof_surface,
          d.roof_condition,
          d.waterproofing,
          d.obstacles_json,
          d.obstacles_other,
          d.photos_json,
          d.roof_blocks_json,
          d.total_usable_area_sqft,
          d.data_status,
          d.electrical_json,
          d.mccb_rows_json,
          d.new_power_line_json,
          d.sketch_notes,
          d.surveyor_name,
          d.surveyor_mobile,
          d.surveyor_team_json,
          d.panel_config_json,
          d.row_gap_note,
          d.signature_note,
          d.remarks,
          d.revision_status,
          `Synced from Visit Form #${formRow.id}`,
          initialHistory,
          d.cluster_group,
          d.manual_opex_override,
          d.override_note,
          d.net_metering_json,
          d.same_design_group || '',
          d.same_design_source_id,
          d.assigned_substation_id || '',
          d.assigned_generator_ids_json || '[]',
          now,
          now
        );
      const newId = Number(info.lastInsertRowid);
      b.linked_building_id = newId;
      result.linkedBuildingIds.push(newId);
      result.createdCount += 1;
    }
  });

  if (result.createdCount > 0 || result.updatedCount > 0 || result.skippedVerifiedCount > 0) {
    structured.last_synced_at = now;
    structured.linked_building_ids = result.linkedBuildingIds;
    const nextSerialized = serializeVisitFormStructured(structured, assumptions);
    db.prepare('UPDATE project_visit_forms SET data_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(nextSerialized),
      now,
      formRow.id
    );
    result.synced = true;
    syncSolarProjectMetrics(projectId);
  }

  if (result.skippedVerifiedCount > 0) {
    result.warning = `${result.skippedVerifiedCount} Design Verified / As-Built building(s) kept unchanged during auto-sync.`;
  }
  return result;
}

app.post('/api/projects/:id/visit-forms', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, title FROM projects WHERE id = ?').get(projectId) as
    | { id: number; title: string }
    | undefined;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const body = req.body || {};
  const formType = ALLOWED_VISIT_FORM_TYPES.has(body.form_type) ? body.form_type : 'solar_site_visit';
  const status = ALLOWED_VISIT_STATUS.has(body.status) ? body.status : 'draft';
  const siteId = body.site_id ? Number(body.site_id) : null;
  const now = new Date().toISOString();
  const dataJson =
    typeof body.data_json === 'string' ? body.data_json : JSON.stringify(body.data || {});
  const actionsJson =
    typeof body.action_items_json === 'string'
      ? body.action_items_json
      : JSON.stringify(
          Array.isArray(body.action_items)
            ? body.action_items.map((x: unknown) => trimVisitText(x)).filter(Boolean)
            : []
        );

  const info = db
    .prepare(
      `INSERT INTO project_visit_forms
        (project_id, site_id, form_type, title, visit_date, visited_by, contact_person, contact_number, location_summary, status, summary, data_json, action_items_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      projectId,
      siteId,
      formType,
      trimVisitText(body.title),
      String(body.visit_date || todayDateStr()),
      trimVisitText(body.visited_by),
      trimVisitText(body.contact_person),
      String(body.contact_number || '').trim(),
      trimVisitText(body.location_summary),
      status,
      String(body.summary || '').trim(),
      dataJson,
      actionsJson,
      now,
      now
    );

  const createdId = Number(info.lastInsertRowid);
  let created = db.prepare('SELECT * FROM project_visit_forms WHERE id = ?').get(createdId) as Record<string, any>;
  let _syncResult: ReturnType<typeof syncVisitFormToSolarBuildings> | undefined;
  if (formType === 'solar_site_visit' && body.sync_to_solar !== false) {
    _syncResult = syncVisitFormToSolarBuildings(projectId, created, {
      password: String(body.password || req.headers['x-master-password'] || ''),
    });
    created = db.prepare('SELECT * FROM project_visit_forms WHERE id = ?').get(createdId) as Record<string, any>;
  }

  logAudit('project', 'create_visit_form', 'project_visit_form', createdId, `Created ${formType} for "${project.title}"`);
  scheduleDriveSnapshot('visit_form_created');
  res.status(201).json({ ...created, _syncResult });
});

app.put('/api/projects/:id/visit-forms/:formId', (req, res) => {
  const projectId = Number(req.params.id);
  const formId = Number(req.params.formId);
  const existing = db
    .prepare('SELECT * FROM project_visit_forms WHERE id = ? AND project_id = ?')
    .get(formId, projectId) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Visit form not found.' });
    return;
  }
  const body = req.body || {};
  const formType = ALLOWED_VISIT_FORM_TYPES.has(body.form_type) ? body.form_type : String(existing.form_type);
  const status = ALLOWED_VISIT_STATUS.has(body.status) ? body.status : String(existing.status);
  const siteId = body.site_id === null || body.site_id === '' ? null : body.site_id !== undefined ? Number(body.site_id) : (existing.site_id as number | null);
  const now = new Date().toISOString();
  const dataJson =
    typeof body.data_json === 'string'
      ? body.data_json
      : body.data !== undefined
        ? JSON.stringify(body.data || {})
        : String(existing.data_json || '{}');
  const actionsJson =
    typeof body.action_items_json === 'string'
      ? body.action_items_json
      : Array.isArray(body.action_items)
        ? JSON.stringify(body.action_items.map((x: unknown) => trimVisitText(x)).filter(Boolean))
        : String(existing.action_items_json || '[]');

  db.prepare(
    `UPDATE project_visit_forms SET
      site_id = ?, form_type = ?, title = ?, visit_date = ?, visited_by = ?,
      contact_person = ?, contact_number = ?, location_summary = ?, status = ?,
      summary = ?, data_json = ?, action_items_json = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  ).run(
    siteId,
    formType,
    body.title !== undefined ? trimVisitText(body.title) : String(existing.title || ''),
    body.visit_date !== undefined ? String(body.visit_date || '') : String(existing.visit_date || ''),
    body.visited_by !== undefined ? trimVisitText(body.visited_by) : String(existing.visited_by || ''),
    body.contact_person !== undefined ? trimVisitText(body.contact_person) : String(existing.contact_person || ''),
    body.contact_number !== undefined ? String(body.contact_number || '').trim() : String(existing.contact_number || ''),
    body.location_summary !== undefined ? trimVisitText(body.location_summary) : String(existing.location_summary || ''),
    status,
    body.summary !== undefined ? String(body.summary || '').trim() : String(existing.summary || ''),
    dataJson,
    actionsJson,
    now,
    formId,
    projectId
  );

  let updated = db.prepare('SELECT * FROM project_visit_forms WHERE id = ?').get(formId) as Record<string, any>;
  let _syncResult: ReturnType<typeof syncVisitFormToSolarBuildings> | undefined;
  if (formType === 'solar_site_visit' && body.sync_to_solar !== false) {
    _syncResult = syncVisitFormToSolarBuildings(projectId, updated, {
      password: String(body.password || req.headers['x-master-password'] || ''),
    });
    updated = db.prepare('SELECT * FROM project_visit_forms WHERE id = ?').get(formId) as Record<string, any>;
  }

  logAudit('project', 'update_visit_form', 'project_visit_form', formId, `Updated ${formType} form`);
  scheduleDriveSnapshot('visit_form_updated');
  res.json({ ...updated, _syncResult });
});

app.post('/api/projects/:id/visit-forms/:formId/sync-solar', (req, res) => {
  const projectId = Number(req.params.id);
  const formId = Number(req.params.formId);
  const formRow = db
    .prepare('SELECT * FROM project_visit_forms WHERE id = ? AND project_id = ?')
    .get(formId, projectId) as Record<string, any> | undefined;
  if (!formRow) {
    res.status(404).json({ error: 'Visit form not found.' });
    return;
  }
  if (formRow.form_type !== 'solar_site_visit') {
    res.status(400).json({ error: 'Only Solar Survey visit forms can sync into Feasibility & Solar reports.' });
    return;
  }
  const syncResult = syncVisitFormToSolarBuildings(projectId, formRow, {
    forceSync: true,
    password: String(req.body?.password || req.headers['x-master-password'] || ''),
    forceOverwriteVerified: Boolean(req.body?.forceOverwriteVerified),
  });
  const finalForm = db.prepare('SELECT * FROM project_visit_forms WHERE id = ?').get(formId);
  if (syncResult.synced) {
    logAudit(
      'project',
      'sync_visit_form_solar',
      'project_visit_form',
      formId,
      `Synced Visit Form #${formId} to Feasibility (${syncResult.createdCount} created, ${syncResult.updatedCount} updated)`
    );
    scheduleDriveSnapshot('visit_form_solar_synced');
  }
  res.json({ ok: true, form: finalForm, syncResult });
});

app.delete('/api/projects/:id/visit-forms/:formId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const formId = Number(req.params.formId);
  const existing = db
    .prepare('SELECT title, form_type FROM project_visit_forms WHERE id = ? AND project_id = ?')
    .get(formId, projectId) as { title: string; form_type: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Visit form not found.' });
    return;
  }
  db.prepare('DELETE FROM project_visit_forms WHERE id = ? AND project_id = ?').run(formId, projectId);
  logAudit('project', 'delete_visit_form', 'project_visit_form', formId, `Deleted visit form "${existing.title || existing.form_type}"`);
  scheduleDriveSnapshot('visit_form_deleted');
  res.json({ ok: true });
});

app.post('/api/projects/:id/visit-forms/:formId/to-tasks', (req, res) => {
  const projectId = Number(req.params.id);
  const formId = Number(req.params.formId);
  const form = db
    .prepare('SELECT * FROM project_visit_forms WHERE id = ? AND project_id = ?')
    .get(formId, projectId) as { site_id: number | null; action_items_json: string; visited_by: string; contact_number: string } | undefined;
  if (!form) {
    res.status(404).json({ error: 'Visit form not found.' });
    return;
  }
  let items: string[] = [];
  try {
    const parsed = JSON.parse(form.action_items_json || '[]');
    if (Array.isArray(parsed)) items = parsed.map((x) => trimVisitText(x)).filter(Boolean);
  } catch {
    items = [];
  }
  if (items.length === 0) {
    res.status(400).json({ error: 'No action items found on this visit form.' });
    return;
  }
  const numericSiteId = form.site_id ? Number(form.site_id) : null;
  const scope: 'combined' | 'site' = numericSiteId ? 'site' : 'combined';
  const existingRows = numericSiteId
    ? (db.prepare('SELECT title FROM project_tasks WHERE project_id = ? AND site_id = ?').all(projectId, numericSiteId) as Array<{ title: string }>)
    : (db.prepare("SELECT title FROM project_tasks WHERE project_id = ? AND (site_id IS NULL AND task_scope != 'site')").all(projectId) as Array<{ title: string }>);
  const existingTitles = new Set(existingRows.map((r) => r.title.trim().toLowerCase()));
  const maxRow = numericSiteId
    ? (db.prepare('SELECT COALESCE(MAX(sequence_order), 0) AS m FROM project_tasks WHERE project_id = ? AND site_id = ?').get(projectId, numericSiteId) as { m: number })
    : (db.prepare("SELECT COALESCE(MAX(sequence_order), 0) AS m FROM project_tasks WHERE project_id = ? AND (site_id IS NULL AND task_scope != 'site')").get(projectId) as { m: number });
  let nextSeq = Number(maxRow?.m || 0) + 1;
  const now = new Date().toISOString();
  const insertStmt = db.prepare(
    `INSERT INTO project_tasks
      (project_id, site_id, task_scope, sequence_order, title, description, assigned_to, assigned_contact, scheduled_date, status, task_origin, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, '', ?, '', '', 'pending', 'normal', ?, ?)`
  );
  let inserted = 0;
  for (const title of items) {
    if (existingTitles.has(title.toLowerCase())) continue;
    insertStmt.run(projectId, numericSiteId, scope, nextSeq++, title, form.visited_by || '', now, now);
    existingTitles.add(title.toLowerCase());
    inserted += 1;
  }
  logAudit('project', 'visit_form_to_tasks', 'project_visit_form', formId, `Converted ${inserted} visit action item(s) into project tasks`);
  scheduleDriveSnapshot('visit_form_tasks_created');
  res.status(201).json({ ok: true, inserted });
});

// ---------- SOLAR PANEL CATALOG LIBRARY (TIER-1 DATASHEETS + CUSTOM PANELS) ----------
app.get('/api/solar-panels', (_req, res) => {
  const panels = db
    .prepare('SELECT * FROM solar_panels ORDER BY is_default DESC, brand ASC, watt ASC')
    .all();
  res.json({ panels });
});

app.post('/api/solar-panels', (req, res) => {
  const b = req.body || {};
  const brand = String(b.brand || '').trim();
  const model = String(b.model || '').trim();
  const watt = Number(b.watt);
  if (!brand || !model || !Number.isFinite(watt) || watt <= 0) {
    res.status(400).json({ error: 'Brand, model, and positive watt rating are required.' });
    return;
  }
  const hasMm = Number(b.length_mm) > 0 && Number(b.width_mm) > 0;
  const hasImperial = Number(b.length_ft) > 0 && Number(b.width_in) > 0;
  if (!hasMm && !hasImperial) {
    res.status(400).json({ error: 'Provide either panel dimensions in mm (length_mm, width_mm) or ft/in (length_ft, width_in).' });
    return;
  }
  const lengthMm = hasMm ? Number(b.length_mm) : Math.round(Number(b.length_ft) * 304.8);
  const widthMm = hasMm ? Number(b.width_mm) : Math.round(Number(b.width_in) * 25.4);
  const lengthFt = hasImperial ? Number(b.length_ft) : Math.round((lengthMm / 304.8) * 100) / 100;
  const widthIn = hasImperial ? Number(b.width_in) : Math.round((widthMm / 25.4) * 100) / 100;
  const thicknessMm = Number(b.thickness_mm) > 0 ? Number(b.thickness_mm) : 30;
  const jointGapIn = Number.isFinite(Number(b.joint_gap_in)) && Number(b.joint_gap_in) >= 0 ? Number(b.joint_gap_in) : 0.79;
  const effPct = Number.isFinite(Number(b.efficiency_pct)) && Number(b.efficiency_pct) > 0 ? Number(b.efficiency_pct) : null;
  const technology = String(b.technology || 'Custom').trim();
  const label = String(b.label || `${brand} ${model} (${watt}W)`).trim();
  const slug = `${brand}-${model}-${watt}`
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  const code = `${slug || 'CUSTOM'}-${Date.now().toString(36).slice(-4).toUpperCase()}`;
  const now = new Date().toISOString();

  const info = db
    .prepare(
      `INSERT INTO solar_panels (
        code, brand, model, label, technology, watt, length_mm, width_mm, thickness_mm,
        length_ft, width_in, joint_gap_in, efficiency_pct, is_builtin, is_default, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`
    )
    .run(code, brand, model, label, technology, watt, lengthMm, widthMm, thicknessMm, lengthFt, widthIn, jointGapIn, effPct, now);
  const panel = db.prepare('SELECT * FROM solar_panels WHERE id = ?').get(Number(info.lastInsertRowid));
  logAudit('project', 'add_solar_panel', 'solar_panel', Number(info.lastInsertRowid), `Added panel "${label}"`);
  res.status(201).json({ ok: true, panel });
});

app.delete('/api/solar-panels/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT id, label, is_builtin FROM solar_panels WHERE id = ?').get(id) as
    | { id: number; label: string; is_builtin: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Panel not found.' });
    return;
  }
  if (existing.is_builtin === 1) {
    res.status(400).json({ error: 'Built-in datasheet panels cannot be deleted.' });
    return;
  }
  db.prepare('DELETE FROM solar_panels WHERE id = ?').run(id);
  logAudit('project', 'delete_solar_panel', 'solar_panel', id, `Deleted custom panel "${existing.label}"`);
  res.json({ ok: true });
});

// ---------- SOLAR PV ARCHITECT (BUILDINGS, ASSUMPTIONS, PROGRESS & O&M LOGS) ----------
app.put('/api/projects/:id/solar-assumptions', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const body = req.body || {};
  const normalized = parseSolarAssumptions(JSON.stringify(body.assumptions || body));
  const reportRef = typeof body.report_ref === 'string' ? body.report_ref.trim() : null;
  const now = new Date().toISOString();
  if (reportRef !== null) {
    db.prepare('UPDATE projects SET solar_assumptions_json = ?, report_ref = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(normalized),
      reportRef,
      now,
      projectId
    );
  } else {
    db.prepare('UPDATE projects SET solar_assumptions_json = ?, updated_at = ? WHERE id = ?').run(
      JSON.stringify(normalized),
      now,
      projectId
    );
  }
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'update_solar_assumptions', 'project', projectId, `Updated solar assumptions on ${proj.project_code}`);
  scheduleDriveSnapshot('solar_assumptions_updated');
  res.json({ ok: true, assumptions: normalized });
});

function computeRowGapNoteForPayload(
  projectAssumptionsJson: string | null | undefined,
  parsedBlocks: ReturnType<typeof parseRoofBlocks>,
  electricalJson: string,
  panelConfigJson: string
): string {
  const baseAssumptions = parseSolarAssumptions(projectAssumptionsJson);
  const eff = resolveEffectivePanelConfig(baseAssumptions, panelConfigJson);
  const el = parseElectricalInfo(electricalJson);
  const notes: string[] = [];
  for (const blk of parsedBlocks) {
    const r = calcBlockPanels(blk, eff, el.blockage_every_ft, el.blockage_width_ft);
    if (r.optimized && r.optimizationNote) {
      notes.push(`${blk.label}: ${r.optimizationNote}`);
    }
  }
  return notes.join(' | ');
}

function sanitizeSolarBuildingPayload(body: Record<string, any>, projectAssumptionsJson?: string | null) {
  const roofBlocksRaw = Array.isArray(body.roof_blocks)
    ? JSON.stringify(body.roof_blocks)
    : typeof body.roof_blocks_json === 'string'
      ? body.roof_blocks_json
      : '[]';
  const parsedBlocks = parseRoofBlocks(roofBlocksRaw);
  const computedArea = calcSumArea(parsedBlocks);
  const fallbackArea = Number(body.total_usable_area_sqft);
  const totalUsableAreaSqft =
    computedArea > 0 ? computedArea : Number.isFinite(fallbackArea) && fallbackArea >= 0 ? fallbackArea : 0;

  const toJsonStr = (objVal: unknown, jsonVal: unknown, def: string) => {
    if (objVal !== undefined && objVal !== null) return JSON.stringify(objVal);
    if (typeof jsonVal === 'string') return jsonVal;
    return def;
  };
  const toNullableNum = (v: unknown) => {
    if (v === '' || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };

  const contactsRaw = toJsonStr(body.contacts, body.contacts_json, '[]');
  const parsedContacts = parseContacts(contactsRaw, body.contact_person, body.contact_mobile);
  const primaryContactName = trimVisitText(body.contact_person) || parsedContacts[0]?.name || '';
  const primaryContactMobile = trimVisitText(body.contact_mobile) || parsedContacts[0]?.mobile || '';

  const teamRaw = toJsonStr(body.surveyor_team, body.surveyor_team_json, '[]');
  const parsedTeam = parseSurveyorTeam(teamRaw);

  const panelCfgRaw = toJsonStr(body.panel_config, body.panel_config_json, '{}');
  const parsedPanelCfg = parsePanelConfig(panelCfgRaw);
  const panelConfigJson = JSON.stringify(parsedPanelCfg);

  const electricalJson = toJsonStr(body.electrical, body.electrical_json, '{}');
  const rowGapNote = computeRowGapNoteForPayload(
    projectAssumptionsJson,
    parsedBlocks,
    electricalJson,
    panelConfigJson
  );

  return {
    building_code: trimVisitText(body.building_code),
    building_name: trimVisitText(body.building_name) || 'Building',
    survey_date: trimVisitText(body.survey_date) || todayDateStr(),
    contact_person: primaryContactName,
    contact_mobile: primaryContactMobile,
    contacts_json: JSON.stringify(parsedContacts),
    gps_coords: trimVisitText(body.gps_coords),
    building_height_ft: toNullableNum(body.building_height_ft),
    num_floors: toNullableNum(body.num_floors),
    roof_type: ['RCC', 'Tin Shed', 'Concrete + Tin', 'Other'].includes(body.roof_type) ? body.roof_type : 'RCC',
    roof_access: ['Stair', 'Ladder', 'None', 'Other'].includes(body.roof_access) ? body.roof_access : 'Stair',
    roof_surface: ['Flat', 'Sloped'].includes(body.roof_surface) ? body.roof_surface : 'Flat',
    roof_condition: ['Good', 'Average', 'Weak/Leakage'].includes(body.roof_condition) ? body.roof_condition : 'Good',
    waterproofing: ['Yes', 'No', 'Unsure'].includes(body.waterproofing) ? body.waterproofing : 'Unsure',
    obstacles_json: toJsonStr(body.obstacles, body.obstacles_json, '[]'),
    obstacles_other: trimVisitText(body.obstacles_other),
    photos_json: toJsonStr(body.photos, body.photos_json, '[]'),
    roof_blocks_json: JSON.stringify(parsedBlocks),
    total_usable_area_sqft: totalUsableAreaSqft,
    data_status: ['Measured', 'Approx', 'Not suitable'].includes(body.data_status) ? body.data_status : 'Measured',
    electrical_json: electricalJson,
    mccb_rows_json: toJsonStr(body.mccb_rows, body.mccb_rows_json, '[]'),
    new_power_line_json: toJsonStr(body.new_power_line, body.new_power_line_json, '{}'),
    sketch_notes: String(body.sketch_notes ?? '').trim(),
    surveyor_name: trimVisitText(body.surveyor_name),
    surveyor_mobile: trimVisitText(body.surveyor_mobile),
    surveyor_team_json: JSON.stringify(parsedTeam),
    panel_config_json: panelConfigJson,
    row_gap_note: rowGapNote,
    signature_note: trimVisitText(body.signature_note),
    remarks: String(body.remarks ?? '').trim(),
    revision_status: ['Survey Draft', 'Design Verified', 'Final As-Built'].includes(body.revision_status)
      ? body.revision_status
      : 'Survey Draft',
    revision_note: trimVisitText(body.revision_note),
    cluster_group: trimVisitText(body.cluster_group),
    manual_opex_override: body.manual_opex_override === true || Number(body.manual_opex_override) === 1 ? 1 : 0,
    override_note: trimVisitText(body.override_note),
    same_design_group: trimVisitText(body.same_design_group).slice(0, 80),
    same_design_source_id:
      body.same_design_source_id !== undefined && body.same_design_source_id !== null && body.same_design_source_id !== ''
        ? Number(body.same_design_source_id) || null
        : null,
    assigned_substation_id: trimVisitText(body.assigned_substation_id).slice(0, 64),
    assigned_generator_ids_json: toJsonStr(body.assigned_generator_ids, body.assigned_generator_ids_json, '[]'),
    net_metering_json: toJsonStr(body.net_metering, body.net_metering_json, '{}'),
  };
}

// Photo OCR for filled-up Solar Site Survey Form
app.post('/api/projects/:id/solar-buildings/ocr', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId);
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please select or capture a photo/PDF of the filled survey form.' });
    return;
  }
  if (req.file.size > 15 * 1024 * 1024) {
    res.status(400).json({ error: 'File too large (max 15 MB).' });
    return;
  }
  const mime = String(req.file.mimetype || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isPdf = mime === 'application/pdf' || req.file.originalname.toLowerCase().endsWith('.pdf');
  if (!isImage && !isPdf) {
    res.status(400).json({ error: 'Only image (JPG/PNG/WEBP) or PDF files are supported for form OCR.' });
    return;
  }
  try {
    const extracted = await extractSolarSurveyFromImageWithAi({
      base64Data: req.file.buffer.toString('base64'),
      mimeType: isPdf ? 'application/pdf' : mime || 'image/jpeg',
      fileName: req.file.originalname,
    });
    logAudit('project', 'solar_survey_ocr', 'project', projectId, `OCR scanned survey form "${req.file.originalname}" (${extracted.confidence} confidence)`);
    res.json({ ok: true, extracted });
  } catch (err: any) {
    const msg = String(err?.message || 'OCR extraction failed.');
    res.status(502).json({ error: msg });
  }
});

// AI Preliminary 2D Solar Layout Advice (falls back to deterministic engineering rules if no AI key)
app.post('/api/projects/:id/solar/ai-layout-advice', async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db
    .prepare('SELECT id, title FROM projects WHERE id = ?')
    .get(projectId) as { id: number; title: string } | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const body = (req.body || {}) as Record<string, any>;
  const blocks = Array.isArray(body.blocks) ? body.blocks : [];
  const totalPanels = Math.max(0, Number(body.totalPanels) || 0);
  const panelWatt = Math.max(1, Number(body.panelWatt) || 650);
  const totalKwp = Number(body.totalKwp) || Math.round((totalPanels * panelWatt) / 10) / 100;
  const dcAcRatio = Number(body.dcAcRatio) > 0 ? Number(body.dcAcRatio) : 1.2;
  const suggestedAcKw = Number(body.suggestedAcKw) || Math.round(totalKwp / dcAcRatio);
  const roofType = String(body.roofType || 'RCC');
  const presets: Array<{ label: string; watt: number; panels: number; kwp: number }> = Array.isArray(
    body.presetComparisons
  )
    ? body.presetComparisons
    : [];

  const optBlocks = blocks.filter((b: any) => b.optimized);
  const appBlocks = blocks.filter((b: any) => b.requiresApproval);
  const bestPreset = [...presets].sort((a, b) => (Number(b.kwp) || 0) - (Number(a.kwp) || 0))[0];

  const payload = {
    projectTitle: proj.title,
    siteName: String(body.siteName || ''),
    buildingName: String(body.buildingName || 'Building'),
    roofType,
    panelWatt,
    panelLengthFt: Number(body.panelLengthFt) || 8,
    panelWidthIn: Number(body.panelWidthIn) || 46,
    jointGapIn: Number(body.jointGapIn) || 0,
    rowGapFt: Number(body.rowGapFt) || 3,
    maxShrinkIn: Number(body.maxShrinkIn) || 3,
    dcAcRatio,
    totalAreaSqft: Number(body.totalAreaSqft) || 0,
    totalPanels,
    totalKwp,
    suggestedAcKw,
    blocks,
    presetComparisons: presets,
  };

  try {
    const advice = await generateSolarLayoutAdviceWithAi(payload);
    res.json({ ok: true, advice });
  } catch {
    const estPerString = panelWatt >= 650 ? 18 : 20;
    const estStrings = totalPanels > 0 ? Math.max(1, Math.round(totalPanels / estPerString)) : 0;
    const equalGapAdvice =
      optBlocks.length === 0
        ? `All ${blocks.length} roof block(s) keep the standard equal inter-row walkway gap (${Math.round((Number(body.rowGapFt) || 3) * 12)} in) with zero compression needed.`
        : optBlocks
            .map(
              (b: any) =>
                `${b.label}: ${b.optimizedTotalIn} in divided equally across ${b.numGaps} gap(s) = ${b.optimizedPerGapIn} in/gap → ${b.effectiveGapIn} in each (${b.requiresApproval ? 'APPROVAL REQUIRED >2 in' : 'Safe Zone ≤2 in'}).`
            )
            .join(' ');
    const approvalNote =
      appBlocks.length > 0
        ? `${appBlocks.length} block(s) exceed the 2 in safe zone and require written approval before final layout freeze.${roofType.toLowerCase().includes('tin') ? ' Tin-shed structural certification is also required.' : ''}`
        : `No inter-row gap exceeds the 2 in safe zone.${roofType.toLowerCase().includes('tin') ? ' Note: Tin-shed structural certification is required prior to mounting.' : ''}`;

    res.json({
      ok: true,
      advice: {
        summary: `Preliminary 2D layout places ${totalPanels} × ${panelWatt}W modules (${totalKwp.toFixed(2)} kWp DC) across ${blocks.length} roof block(s), facing south in equal-spaced rows.`,
        equalGapAdvice,
        stringingHint:
          estStrings > 0
            ? `Indicative stringing: ~${estStrings} string(s) of ~${estPerString} modules in series (adjust per chosen inverter Voc/MPPT limits).`
            : 'Add valid N-S and E-W dimensions to estimate string counts.',
        inverterSuggestion: `Suggested grid-tied inverter capacity: ~${suggestedAcKw} kW AC at DC:AC ratio ${dcAcRatio.toFixed(2)} (match final AC limit to sanctioned load / utility approval).`,
        panelRecommendation: bestPreset
          ? `Highest DC packing from presets: ${bestPreset.label} (${bestPreset.panels} panels, ${Number(bestPreset.kwp).toFixed(2)} kWp). Compare BOM cost & roof load before locking.`
          : `Using ${panelWatt}W modules (${payload.panelLengthFt} ft × ${payload.panelWidthIn} in).`,
        approvalNote,
        disclaimer:
          'Preliminary 2D auto layout (rule-based fallback — connect Gemini API key for AI review). Final engineering drawings must be done by the Design Team.',
        source: 'local',
      },
    });
  }
});

// Smart Excel / CSV Import — Step 1: Preview & Missing-Data Detection (NO DB writes)
app.post('/api/projects/:id/solar/import-excel/preview', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel (.xlsx) or CSV (.csv) file.' });
    return;
  }
  try {
    const preview = await parseSolarExcelPreview(req.file.buffer, req.file.originalname, projectId);
    res.json(preview);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Could not parse spreadsheet.' });
  }
});

// Bulk Handwritten / Scanned Survey Form OCR (PDF or Images, single or multi-file) -> Unified Preview Wizard
app.post('/api/projects/:id/solar/import-handwritten/preview', upload.array('files', 10), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const files = (req.files || []) as Express.Multer.File[];
  if (!Array.isArray(files) || files.length === 0) {
    res.status(400).json({ error: 'Please upload at least 1 handwritten survey PDF or photo (JPG/PNG/WEBP).' });
    return;
  }
  const targetSiteId = req.body?.targetSiteId ? Number(req.body.targetSiteId) : null;
  const allForms: Array<Record<string, any>> = [];
  const fileNames: string[] = [];

  try {
    for (const file of files) {
      if (file.size > 15 * 1024 * 1024) {
        res.status(400).json({ error: `File "${file.originalname}" is too large (max 15 MB each).` });
        return;
      }
      const mime = String(file.mimetype || '').toLowerCase();
      const isPdf = mime === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf');
      const isImage = mime.startsWith('image/');
      if (!isPdf && !isImage) {
        res.status(400).json({ error: `Unsupported file "${file.originalname}". Upload PDF, JPG, PNG, or WEBP.` });
        return;
      }
      const extractedList = await extractSolarSurveysBatchWithAi({
        base64Data: file.buffer.toString('base64'),
        mimeType: isPdf ? 'application/pdf' : mime || 'image/jpeg',
        fileName: file.originalname,
      });
      fileNames.push(file.originalname);
      for (const item of extractedList) {
        allForms.push(item as unknown as Record<string, any>);
      }
    }

    if (allForms.length === 0) {
      res.status(422).json({
        error: 'No readable Solar Site Survey forms were detected. Try a clearer photo/scan or enter manually.',
      });
      return;
    }

    const label = fileNames.length === 1 ? fileNames[0] : `${fileNames.length} scanned files`;
    const preview = buildSolarOcrPreviewPayload(projectId, allForms, label, targetSiteId);
    logAudit(
      'project',
      'solar_handwritten_ocr_batch',
      'project',
      projectId,
      `OCR extracted ${allForms.length} building survey form(s) from ${label}`
    );
    res.json(preview);
  } catch (err: any) {
    res.status(502).json({ error: err?.message || 'Handwritten form OCR failed.' });
  }
});

// Smart Excel / CSV Import — Step 2: Commit Reviewed Rows, Target Site & Tick-Marks
app.post('/api/projects/:id/solar/import-excel/commit', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as
    | { id: number; project_code: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  try {
    const result = commitSolarExcelRows(projectId, req.body || {});
    syncSolarProjectMetrics(projectId);
    logAudit(
      'user',
      'solar_excel_import_wizard',
      'project',
      projectId,
      `Imported ${result.buildingsCreated} new & ${result.buildingsUpdated} updated building(s) (${result.sitesCreated} new site(s), ${result.updateLaterCount} pending survey item(s))`
    );
    res.json(result);
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to save imported rows.' });
  }
});

// Direct Excel / CSV Import for Solar Sites + Buildings (uses AI-verified preview parser + strict unit validation)
app.post('/api/projects/:id/solar/import-excel', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db
    .prepare('SELECT id, project_code FROM projects WHERE id = ?')
    .get(projectId) as { id: number; project_code: string } | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel (.xlsx) or CSV (.csv) file.' });
    return;
  }
  try {
    const preview = await parseSolarExcelPreview(req.file.buffer, req.file.originalname, projectId);
    const defaultSiteName = String(req.body?.default_site_name || '').trim();
    const result = commitSolarExcelRows(projectId, {
      rows: preview.rows,
      targetMode: defaultSiteName ? 'force_site' : preview.hasSiteColumn ? 'auto_from_excel' : 'force_site',
      forcedSiteName: defaultSiteName || preview.defaultSiteSuggestion,
      upsertMode: 'update_existing',
      fileName: req.file.originalname,
    });
    syncSolarProjectMetrics(projectId);
    logAudit(
      'project',
      'solar_excel_import',
      'project',
      projectId,
      `Imported ${result.buildingsCreated + result.buildingsUpdated} building(s) & created ${result.sitesCreated} site(s) from ${req.file.originalname}`
    );
    scheduleDriveSnapshot('solar_excel_imported');
    res.status(201).json({
      ok: true,
      sitesCreated: result.sitesCreated,
      buildingsImported: result.buildingsCreated + result.buildingsUpdated,
      warnings: (preview.warnings || []).slice(0, 15),
      aiAudit: preview.aiAudit,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Could not import spreadsheet.' });
  }
});

app.post('/api/projects/:id/solar-buildings', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db
    .prepare('SELECT id, solar_assumptions_json FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_assumptions_json?: string } | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const siteId = Number(req.body?.site_id);
  const site = db.prepare('SELECT id FROM project_sites WHERE id = ? AND project_id = ?').get(siteId, projectId);
  if (!site) {
    res.status(400).json({ error: 'Valid site_id is required.' });
    return;
  }
  const d = sanitizeSolarBuildingPayload(req.body || {}, proj.solar_assumptions_json);
  const countRow = db
    .prepare('SELECT COUNT(*) as cnt FROM solar_buildings WHERE site_id = ?')
    .get(siteId) as { cnt: number };
  const bCode = d.building_code || `B${String((countRow?.cnt || 0) + 1).padStart(2, '0')}`;
  const now = new Date().toISOString();
  const initialHistory = JSON.stringify([
    {
      date: now.slice(0, 10),
      status: d.revision_status,
      note: d.revision_note || 'Initial site survey recorded',
      total_area_sqft: d.total_usable_area_sqft,
    },
  ]);

  const info = db
    .prepare(
      `INSERT INTO solar_buildings (
        project_id, site_id, building_code, building_name, survey_date, contact_person, contact_mobile, contacts_json, gps_coords,
        building_height_ft, num_floors, roof_type, roof_access, roof_surface, roof_condition, waterproofing,
        obstacles_json, obstacles_other, photos_json, roof_blocks_json, total_usable_area_sqft, data_status,
        electrical_json, mccb_rows_json, new_power_line_json, sketch_notes, surveyor_name, surveyor_mobile, surveyor_team_json,
        panel_config_json, row_gap_note, signature_note, remarks, revision_status, revision_note, revision_history_json,
        cluster_group, manual_opex_override, override_note, net_metering_json, same_design_group, same_design_source_id,
        assigned_substation_id, assigned_generator_ids_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      projectId,
      siteId,
      bCode,
      d.building_name,
      d.survey_date,
      d.contact_person,
      d.contact_mobile,
      d.contacts_json,
      d.gps_coords,
      d.building_height_ft,
      d.num_floors,
      d.roof_type,
      d.roof_access,
      d.roof_surface,
      d.roof_condition,
      d.waterproofing,
      d.obstacles_json,
      d.obstacles_other,
      d.photos_json,
      d.roof_blocks_json,
      d.total_usable_area_sqft,
      d.data_status,
      d.electrical_json,
      d.mccb_rows_json,
      d.new_power_line_json,
      d.sketch_notes,
      d.surveyor_name,
      d.surveyor_mobile,
      d.surveyor_team_json,
      d.panel_config_json,
      d.row_gap_note,
      d.signature_note,
      d.remarks,
      d.revision_status,
      d.revision_note,
      initialHistory,
      d.cluster_group,
      d.manual_opex_override,
      d.override_note,
      d.net_metering_json,
      d.same_design_group || '',
      d.same_design_source_id,
      d.assigned_substation_id || '',
      d.assigned_generator_ids_json || '[]',
      now,
      now
    );

  // Auto-seed site_common_profile_json from the first saved building if not configured yet
  try {
    const siteRow = db
      .prepare('SELECT site_common_profile_json, contacts_json FROM project_sites WHERE id = ?')
      .get(siteId) as { site_common_profile_json?: string; contacts_json?: string } | undefined;
    const rawProf = String(siteRow?.site_common_profile_json || '').trim();
    if (!rawProf || rawProf === '{}') {
      const elec = JSON.parse(d.electrical_json || '{}');
      const seeded = {
        default_survey_date: d.survey_date,
        contacts: JSON.parse(d.contacts_json || '[]'),
        utility: elec.utility || '',
        tariff_category: elec.tariff_category || '',
        avg_monthly_kwh: elec.avg_monthly_kwh || '',
        merged_sanctioned_load_kw: elec.sanctioned_load_kw || '',
        pf: elec.pf || '',
        phase: elec.phase || '3-phase',
        earthing: elec.earthing || '',
        substations: elec.substation_kva
          ? [{ id: 'sub_1', label: 'Substation 1', kva: String(elec.substation_kva), voltage_ratio: elec.voltage_ratio || '11/0.4 kV', location_note: '' }]
          : [],
        generators: elec.generator_kva
          ? [{ id: 'gen_1', label: 'Generator 1', kva: String(elec.generator_kva), ats_available: elec.ats_available || '', location_note: '' }]
          : [],
        net_metering_notes: '',
      };
      db.prepare('UPDATE project_sites SET site_common_profile_json = ? WHERE id = ?').run(JSON.stringify(seeded), siteId);
    }
  } catch {
    // Non-fatal auto-seed
  }

  syncSolarProjectMetrics(projectId);
  const created = db.prepare('SELECT * FROM solar_buildings WHERE id = ?').get(Number(info.lastInsertRowid));
  logAudit('project', 'add_solar_building', 'solar_building', Number(info.lastInsertRowid), `Added building "${d.building_name}" (${d.total_usable_area_sqft} sq ft)`);
  scheduleDriveSnapshot('solar_building_added');
  res.status(201).json({ ok: true, building: created });
});

app.put('/api/projects/:id/solar-buildings/:buildingId', (req, res) => {
  const projectId = Number(req.params.id);
  const buildingId = Number(req.params.buildingId);
  const proj = db
    .prepare('SELECT id, solar_assumptions_json FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_assumptions_json?: string } | undefined;
  const existing = db
    .prepare('SELECT * FROM solar_buildings WHERE id = ? AND project_id = ?')
    .get(buildingId, projectId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Building record not found.' });
    return;
  }
  const suppliedPw = String(req.body?.password || req.headers['x-master-password'] || '').trim();
  if (!suppliedPw || !verifyMasterPassword(suppliedPw)) {
    res.status(403).json({ error: 'Master Password is required to save edits to an already recorded building survey.' });
    return;
  }
  const merged = { ...existing, ...(req.body || {}) };
  const d = sanitizeSolarBuildingPayload(merged, proj?.solar_assumptions_json);
  const nextSiteId = Number(req.body?.site_id || existing.site_id);
  const now = new Date().toISOString();

  const history = parseRevisionHistory(existing.revision_history_json);
  const revChanged =
    d.revision_status !== existing.revision_status ||
    (d.revision_note && d.revision_note !== existing.revision_note) ||
    Math.abs(d.total_usable_area_sqft - Number(existing.total_usable_area_sqft || 0)) > 0.01;
  if (revChanged) {
    history.unshift({
      date: now.slice(0, 10),
      status: d.revision_status,
      note: d.revision_note || 'Updated survey / design parameters (password verified)',
      total_area_sqft: d.total_usable_area_sqft,
    });
  }

  db.prepare(
    `UPDATE solar_buildings SET
      site_id = ?, building_code = ?, building_name = ?, survey_date = ?, contact_person = ?, contact_mobile = ?, contacts_json = ?, gps_coords = ?,
      building_height_ft = ?, num_floors = ?, roof_type = ?, roof_access = ?, roof_surface = ?, roof_condition = ?, waterproofing = ?,
      obstacles_json = ?, obstacles_other = ?, photos_json = ?, roof_blocks_json = ?, total_usable_area_sqft = ?, data_status = ?,
      electrical_json = ?, mccb_rows_json = ?, new_power_line_json = ?, sketch_notes = ?, surveyor_name = ?, surveyor_mobile = ?, surveyor_team_json = ?,
      panel_config_json = ?, row_gap_note = ?, signature_note = ?, remarks = ?, revision_status = ?, revision_note = ?, revision_history_json = ?,
      cluster_group = ?, manual_opex_override = ?, override_note = ?, same_design_group = ?, same_design_source_id = ?,
      assigned_substation_id = ?, assigned_generator_ids_json = ?, net_metering_json = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  ).run(
    nextSiteId,
    d.building_code || existing.building_code,
    d.building_name,
    d.survey_date,
    d.contact_person,
    d.contact_mobile,
    d.contacts_json,
    d.gps_coords,
    d.building_height_ft,
    d.num_floors,
    d.roof_type,
    d.roof_access,
    d.roof_surface,
    d.roof_condition,
    d.waterproofing,
    d.obstacles_json,
    d.obstacles_other,
    d.photos_json,
    d.roof_blocks_json,
    d.total_usable_area_sqft,
    d.data_status,
    d.electrical_json,
    d.mccb_rows_json,
    d.new_power_line_json,
    d.sketch_notes,
    d.surveyor_name,
    d.surveyor_mobile,
    d.surveyor_team_json,
    d.panel_config_json,
    d.row_gap_note,
    d.signature_note,
    d.remarks,
    d.revision_status,
    d.revision_note,
    JSON.stringify(history.slice(0, 40)),
    d.cluster_group,
    d.manual_opex_override,
    d.override_note,
    d.same_design_group,
    d.same_design_source_id,
    d.assigned_substation_id || '',
    d.assigned_generator_ids_json || '[]',
    d.net_metering_json,
    now,
    buildingId,
    projectId
  );

  // Optional propagation to all twin buildings in the same Same-Design group
  let syncedGroupCount = 0;
  if (req.body?.syncSameDesignGroup === true && d.same_design_group) {
    const info = db
      .prepare(
        `UPDATE solar_buildings SET
          building_height_ft = ?, num_floors = ?, roof_type = ?, roof_access = ?, roof_surface = ?, roof_condition = ?, waterproofing = ?,
          obstacles_json = ?, obstacles_other = ?, roof_blocks_json = ?, total_usable_area_sqft = ?, data_status = ?,
          electrical_json = ?, mccb_rows_json = ?, new_power_line_json = ?, panel_config_json = ?, row_gap_note = ?, updated_at = ?
         WHERE project_id = ? AND site_id = ? AND same_design_group = ? AND id != ?`
      )
      .run(
        d.building_height_ft,
        d.num_floors,
        d.roof_type,
        d.roof_access,
        d.roof_surface,
        d.roof_condition,
        d.waterproofing,
        d.obstacles_json,
        d.obstacles_other,
        d.roof_blocks_json,
        d.total_usable_area_sqft,
        d.data_status,
        d.electrical_json,
        d.mccb_rows_json,
        d.new_power_line_json,
        d.panel_config_json,
        d.row_gap_note,
        now,
        projectId,
        nextSiteId,
        d.same_design_group,
        buildingId
      );
    syncedGroupCount = Number(info.changes || 0);
  }

  syncSolarProjectMetrics(projectId);
  const updated = db.prepare('SELECT * FROM solar_buildings WHERE id = ?').get(buildingId);
  logAudit('project', 'update_solar_building', 'solar_building', buildingId, `Updated building "${d.building_name}" [${d.revision_status}]${syncedGroupCount > 0 ? ` (synced ${syncedGroupCount} same-design twin(s))` : ''}`);
  scheduleDriveSnapshot('solar_building_updated');
  res.json({ ok: true, building: updated, syncedGroupCount });
});

app.post('/api/projects/:id/sites/:siteId/mark-same-design', (req, res) => {
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const sourceBuildingId = Number(req.body?.sourceBuildingId);
  const targetBuildingIds: number[] = Array.isArray(req.body?.targetBuildingIds)
    ? Array.from(new Set(req.body.targetBuildingIds.map((x: unknown) => Number(x)).filter((n: number) => Number.isFinite(n) && n > 0 && n !== sourceBuildingId)))
    : [];
  const rawNames: string[] = Array.isArray(req.body?.newBuildingNames)
    ? req.body.newBuildingNames.map((n: unknown) => String(n || '').trim()).filter(Boolean).slice(0, 30)
    : [];
  const newCopiesCount = Math.min(30, Math.max(0, Math.floor(Number(req.body?.newCopiesCount || 0))));

  const src = db
    .prepare('SELECT * FROM solar_buildings WHERE id = ? AND project_id = ? AND site_id = ?')
    .get(sourceBuildingId, projectId, siteId) as Record<string, any> | undefined;
  if (!src) {
    res.status(404).json({ error: 'Source building not found in this site.' });
    return;
  }
  if (targetBuildingIds.length === 0 && rawNames.length === 0 && newCopiesCount === 0) {
    res.status(400).json({ error: 'Select existing buildings to sync or specify new identical copies to create.' });
    return;
  }

  const groupLabel = String(
    req.body?.groupLabel || src.same_design_group || `Same as ${src.building_name}`
  )
    .trim()
    .slice(0, 80);
  const now = new Date().toISOString();
  let updatedCount = 0;
  let createdCount = 0;

  try {
    db.exec('BEGIN');
    // Tag source building with the group label too
    db.prepare('UPDATE solar_buildings SET same_design_group = ?, same_design_source_id = ?, updated_at = ? WHERE id = ?')
      .run(groupLabel, src.id, now, src.id);

    // 1. Copy technical design & survey data onto selected existing buildings (preserve name, code, gps, contacts)
    if (targetBuildingIds.length > 0) {
      const updStmt = db.prepare(
        `UPDATE solar_buildings SET
          building_height_ft = ?, num_floors = ?, roof_type = ?, roof_access = ?, roof_surface = ?, roof_condition = ?, waterproofing = ?,
          obstacles_json = ?, obstacles_other = ?, roof_blocks_json = ?, total_usable_area_sqft = ?, data_status = ?,
          electrical_json = ?, mccb_rows_json = ?, new_power_line_json = ?, panel_config_json = ?, row_gap_note = ?,
          same_design_group = ?, same_design_source_id = ?, revision_history_json = ?, updated_at = ?
         WHERE id = ? AND project_id = ? AND site_id = ?`
      );
      for (const tid of targetBuildingIds) {
        const tgt = db
          .prepare('SELECT id, revision_history_json, revision_status FROM solar_buildings WHERE id = ? AND project_id = ? AND site_id = ?')
          .get(tid, projectId, siteId) as any;
        if (!tgt) continue;
        const hist = parseRevisionHistory(tgt.revision_history_json);
        hist.unshift({
          date: now.slice(0, 10),
          status: tgt.revision_status || 'Survey Draft',
          note: `Marked Same Design as "${src.building_name}" (group: ${groupLabel})`,
          total_area_sqft: Number(src.total_usable_area_sqft || 0),
        });
        updStmt.run(
          src.building_height_ft,
          src.num_floors,
          src.roof_type,
          src.roof_access,
          src.roof_surface,
          src.roof_condition,
          src.waterproofing,
          src.obstacles_json,
          src.obstacles_other,
          src.roof_blocks_json,
          src.total_usable_area_sqft,
          src.data_status,
          src.electrical_json,
          src.mccb_rows_json,
          src.new_power_line_json,
          src.panel_config_json,
          src.row_gap_note,
          groupLabel,
          src.id,
          JSON.stringify(hist.slice(0, 40)),
          now,
          tid,
          projectId,
          siteId
        );
        updatedCount++;
      }
    }

    // 2. Optionally clone new identical buildings inside the same site
    const cloneNames = rawNames.length > 0
      ? rawNames
      : Array.from({ length: newCopiesCount }, (_, i) => `${src.building_name} (Copy ${i + 2})`);
    if (cloneNames.length > 0) {
      const cntRow = db
        .prepare('SELECT COUNT(*) as cnt FROM solar_buildings WHERE site_id = ?')
        .get(siteId) as { cnt: number };
      let nextNum = Number(cntRow?.cnt || 0) + 1;
      const insStmt = db.prepare(
        `INSERT INTO solar_buildings (
          project_id, site_id, building_code, building_name, survey_date, contact_person, contact_mobile, contacts_json, gps_coords,
          building_height_ft, num_floors, roof_type, roof_access, roof_surface, roof_condition, waterproofing,
          obstacles_json, obstacles_other, photos_json, roof_blocks_json, total_usable_area_sqft, data_status,
          electrical_json, mccb_rows_json, new_power_line_json, sketch_notes, surveyor_name, surveyor_mobile, surveyor_team_json,
          panel_config_json, row_gap_note, signature_note, remarks, revision_status, revision_note, revision_history_json,
          cluster_group, manual_opex_override, override_note, same_design_group, same_design_source_id, net_metering_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      for (const cName of cloneNames) {
        const bCode = `B${String(nextNum++).padStart(2, '0')}`;
        const initHist = JSON.stringify([
          {
            date: now.slice(0, 10),
            status: 'Survey Draft',
            note: `Cloned from "${src.building_name}" (Same Design: ${groupLabel})`,
            total_area_sqft: Number(src.total_usable_area_sqft || 0),
          },
        ]);
        insStmt.run(
          projectId,
          siteId,
          bCode,
          cName,
          src.survey_date || todayDateStr(),
          src.contact_person || '',
          src.contact_mobile || '',
          src.contacts_json || '[]',
          '', // keep GPS blank for new copy to verify
          src.building_height_ft,
          src.num_floors,
          src.roof_type,
          src.roof_access,
          src.roof_surface,
          src.roof_condition,
          src.waterproofing,
          src.obstacles_json,
          src.obstacles_other,
          '[]',
          src.roof_blocks_json,
          src.total_usable_area_sqft,
          src.data_status,
          src.electrical_json,
          src.mccb_rows_json,
          src.new_power_line_json,
          src.sketch_notes || '',
          src.surveyor_name || '',
          src.surveyor_mobile || '',
          src.surveyor_team_json || '[]',
          src.panel_config_json || '{}',
          src.row_gap_note || '',
          '',
          `Same design as ${src.building_name}`,
          src.revision_status || 'Survey Draft',
          `Same Design: ${groupLabel}`,
          initHist,
          src.cluster_group || '',
          src.manual_opex_override || 0,
          src.override_note || '',
          groupLabel,
          src.id,
          src.net_metering_json || '{}',
          now,
          now
        );
        createdCount++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to apply same design.' });
    return;
  }

  syncSolarProjectMetrics(projectId);
  logAudit('project', 'mark_same_design', 'project_site', siteId, `Same Design "${groupLabel}" from "${src.building_name}": ${updatedCount} synced, ${createdCount} cloned`);
  scheduleDriveSnapshot('solar_same_design');
  res.json({ ok: true, groupLabel, updatedCount, createdCount });
});

app.post('/api/projects/:id/sites/:siteId/apply-cluster', (req, res) => {
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const rawIds: unknown[] = Array.isArray(req.body?.buildingIds) ? req.body.buildingIds : [];
  const buildingIds = Array.from(new Set(rawIds.map((x) => Number(x)).filter((x) => Number.isFinite(x) && x > 0)));
  if (buildingIds.length < 2) {
    res.status(400).json({ error: 'Select at least 2 buildings to cluster.' });
    return;
  }
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const site = db.prepare('SELECT * FROM project_sites WHERE id = ? AND project_id = ?').get(siteId, projectId) as any;
  if (!site) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }

  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const progressRows = db
    .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
    .all(projectId) as any[];

  const idSet = new Set(buildingIds);
  const targets = buildings.filter((b) => b.site_id === siteId && idSet.has(Number(b.id)));
  if (targets.length < 2) {
    res.status(400).json({ error: 'Matching site buildings not found for clustering.' });
    return;
  }

  const summary = aggregateSolarProject(sites, buildings, progressRows, project.solar_assumptions_json);
  const targetStats = summary.buildings.filter((b) => b.building.site_id === siteId && idSet.has(Number(b.building.id)));
  const combinedDcKwp = Math.round(targetStats.reduce((sum, b) => sum + b.dcKwp, 0) * 100) / 100;
  const clusterName = String(req.body?.clusterName || `${site.site_code || site.site_name} Cluster`).trim().slice(0, 80);
  const note = String(
    req.body?.note ||
      `Auto-clustered ${targets.length} buildings (combined ${combinedDcKwp.toFixed(2)} kWp DC >= ${summary.assumptions.opex_threshold_kwp} kWp OPEX threshold)`
  )
    .trim()
    .slice(0, 240);
  const now = new Date().toISOString();

  try {
    db.exec('BEGIN');
    const updStmt = db.prepare(
      `UPDATE solar_buildings
       SET manual_opex_override = 1, cluster_group = ?, override_note = ?, revision_history_json = ?, updated_at = ?
       WHERE id = ? AND project_id = ? AND site_id = ?`
    );
    for (const b of targets) {
      const history = parseRevisionHistory(b.revision_history_json);
      history.unshift({
        date: now.slice(0, 10),
        status: b.revision_status || 'Preliminary',
        note: `Clustered into "${clusterName}" — ${note}`,
        total_area_sqft: Number(b.total_usable_area_sqft || 0),
      });
      updStmt.run(clusterName, note, JSON.stringify(history.slice(0, 40)), now, b.id, projectId, siteId);
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback errors
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to apply cluster.' });
    return;
  }

  syncSolarProjectMetrics(projectId);
  logAudit('project', 'apply_solar_cluster', 'project_site', siteId, `Clustered ${targets.length} buildings (${combinedDcKwp} kWp) into "${clusterName}"`);
  scheduleDriveSnapshot('solar_cluster_applied');
  res.json({ ok: true, updatedCount: targets.length, combinedDcKwp, clusterName });
});

app.get('/api/alerts/morning', (_req, res) => {
  try {
    const pendingSolarSurveys = db
      .prepare(
        `SELECT b.id as building_id, b.project_id, b.site_id, b.building_name, b.revision_note,
                p.title as project_title, s.site_name
         FROM solar_buildings b
         JOIN projects p ON p.id = b.project_id
         LEFT JOIN project_sites s ON s.id = b.site_id
         WHERE p.is_archived = 0 AND b.revision_note LIKE '%Pending survey items:%'
         ORDER BY b.updated_at DESC
         LIMIT 25`
      )
      .all() as Array<{
        building_id: number;
        project_id: number;
        site_id: number;
        building_name: string;
        revision_note: string;
        project_title: string;
        site_name: string | null;
      }>;

    const tinShedTotalRow = db
      .prepare(
        `SELECT COUNT(*) as cnt
         FROM solar_buildings b
         JOIN projects p ON p.id = b.project_id
         WHERE p.is_archived = 0 AND b.roof_type IN ('Tin Shed', 'Concrete + Tin')`
      )
      .get() as { cnt: number };

    const tinShedFlags = db
      .prepare(
        `SELECT b.id as building_id, b.project_id, b.site_id, b.building_name, b.roof_type,
                p.title as project_title, s.site_name
         FROM solar_buildings b
         JOIN projects p ON p.id = b.project_id
         LEFT JOIN project_sites s ON s.id = b.site_id
         WHERE p.is_archived = 0 AND b.roof_type IN ('Tin Shed', 'Concrete + Tin')
         ORDER BY b.updated_at DESC
         LIMIT 15`
      )
      .all() as Array<{
        building_id: number;
        project_id: number;
        site_id: number;
        building_name: string;
        roof_type: string;
        project_title: string;
        site_name: string | null;
      }>;

    res.json({
      pendingSolarSurveys,
      tinShedFlags,
      solarProjectsSummary: {
        pendingSurveyCount: pendingSolarSurveys.length,
        tinShedCount: Number(tinShedTotalRow?.cnt || 0),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load morning alerts.' });
  }
});

app.delete('/api/projects/:id/solar-buildings/:buildingId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const buildingId = Number(req.params.buildingId);
  const existing = db
    .prepare('SELECT building_name FROM solar_buildings WHERE id = ? AND project_id = ?')
    .get(buildingId, projectId) as { building_name: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Building record not found.' });
    return;
  }
  db.prepare('DELETE FROM solar_buildings WHERE id = ? AND project_id = ?').run(buildingId, projectId);
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'delete_solar_building', 'solar_building', buildingId, `Deleted building "${existing.building_name}"`);
  scheduleDriveSnapshot('solar_building_deleted');
  res.json({ ok: true });
});

app.post('/api/projects/:id/solar-buildings/bulk-delete', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const projectId = Number(req.params.id);
  const buildingIds = Array.isArray(req.body?.buildingIds)
    ? req.body.buildingIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];
  if (buildingIds.length === 0) {
    res.status(400).json({ error: 'No buildings selected for removal.' });
    return;
  }
  const delStmt = db.prepare('DELETE FROM solar_buildings WHERE id = ? AND project_id = ?');
  let deleted = 0;
  db.exec('BEGIN');
  try {
    for (const id of buildingIds) {
      deleted += Number(delStmt.run(id, projectId).changes);
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  syncSolarProjectMetrics(projectId);
  logAudit('project', 'bulk_delete_solar_buildings', 'project', projectId, `Bulk deleted ${deleted} building(s)`);
  scheduleDriveSnapshot('solar_buildings_bulk_deleted');
  res.json({ ok: true, deleted });
});

app.post('/api/projects/:id/solar-buildings/resolve-duplicate', (req, res) => {
  const projectId = Number(req.params.id);
  const keepId = Number(req.body?.keepId || 0);
  const removeIds = Array.isArray(req.body?.removeIds)
    ? req.body.removeIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0 && n !== keepId)
    : [];
  if (removeIds.length === 0) {
    res.status(400).json({ error: 'Select at least 1 duplicate building to remove or merge.' });
    return;
  }
  const mergeFromIds = Array.isArray(req.body?.mergeFromIds)
    ? req.body.mergeFromIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0 && n !== keepId)
    : [];

  db.exec('BEGIN');
  try {
    if (keepId > 0 && mergeFromIds.length > 0) {
      const keeper = db
        .prepare('SELECT * FROM solar_buildings WHERE id = ? AND project_id = ?')
        .get(keepId, projectId) as Record<string, any> | undefined;
      if (keeper) {
        let gps = String(keeper.gps_coords || '').trim();
        let area = Number(keeper.total_usable_area_sqft || 0);
        let blocksJson = String(keeper.roof_blocks_json || '[]');
        let elec: Record<string, any> = {};
        try {
          elec = JSON.parse(keeper.electrical_json || '{}') || {};
        } catch {
          elec = {};
        }
        const remarkSet = new Set(
          String(keeper.remarks || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean)
        );
        for (const srcId of mergeFromIds) {
          const src = db
            .prepare('SELECT * FROM solar_buildings WHERE id = ? AND project_id = ?')
            .get(srcId, projectId) as Record<string, any> | undefined;
          if (!src) continue;
          if (!gps && src.gps_coords) gps = String(src.gps_coords).trim();
          if (area <= 0 && Number(src.total_usable_area_sqft || 0) > 0) {
            area = Number(src.total_usable_area_sqft || 0);
            blocksJson = String(src.roof_blocks_json || '[]');
          }
          try {
            const srcElec = JSON.parse(src.electrical_json || '{}') || {};
            for (const [k, v] of Object.entries(srcElec)) {
              if (!elec[k] && v) elec[k] = v;
            }
          } catch {
            // ignore
          }
          String(src.remarks || '')
            .split('|')
            .map((x) => x.trim())
            .filter(Boolean)
            .forEach((rm) => remarkSet.add(rm));
        }
        db.prepare(
          `UPDATE solar_buildings
           SET gps_coords = ?, total_usable_area_sqft = ?, roof_blocks_json = ?, electrical_json = ?, remarks = ?, updated_at = ?
           WHERE id = ? AND project_id = ?`
        ).run(
          gps,
          area,
          blocksJson,
          JSON.stringify(elec),
          Array.from(remarkSet).join(' | '),
          new Date().toISOString(),
          keepId,
          projectId
        );
      }
    }

    const delStmt = db.prepare('DELETE FROM solar_buildings WHERE id = ? AND project_id = ?');
    let removed = 0;
    for (const id of removeIds) {
      removed += Number(delStmt.run(id, projectId).changes);
    }
    db.exec('COMMIT');
    syncSolarProjectMetrics(projectId);
    logAudit('project', 'solar_buildings_deduped', 'project', projectId, `Resolved duplicate buildings (removed ${removed})`);
    scheduleDriveSnapshot('solar_buildings_deduped');
    res.json({ ok: true, removed });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resolve duplicate buildings.' });
  }
});

app.put('/api/projects/:id/sites/:siteId/solar-progress', (req, res) => {
  const projectId = Number(req.params.id);
  const siteId = Number(req.params.siteId);
  const site = db
    .prepare('SELECT id, site_name FROM project_sites WHERE id = ? AND project_id = ?')
    .get(siteId, projectId) as { id: number; site_name: string } | undefined;
  if (!site) {
    res.status(404).json({ error: 'Site not found.' });
    return;
  }
  const projRow = db
    .prepare('SELECT solar_type FROM projects WHERE id = ?')
    .get(projectId) as { solar_type?: string } | undefined;
  const body = req.body || {};
  const stagesJson = JSON.stringify(
    parseSolarStages(
      Array.isArray(body.stages) ? JSON.stringify(body.stages) : typeof body.stages_json === 'string' ? body.stages_json : '[]',
      projRow?.solar_type
    )
  );
  const logsJson = Array.isArray(body.maintenance_logs)
    ? JSON.stringify(body.maintenance_logs)
    : typeof body.maintenance_logs_json === 'string'
      ? body.maintenance_logs_json
      : '[]';
  const existingProg = db
    .prepare('SELECT stages_json, capacity_manual_override, verified_ac_kw, ac_override_note FROM solar_site_progress WHERE site_id = ?')
    .get(siteId) as { stages_json?: string; capacity_manual_override?: number; verified_ac_kw?: number | null; ac_override_note?: string } | undefined;

  const prevStages = parseSolarStages(existingProg?.stages_json, projRow?.solar_type);
  const nextStages = parseSolarStages(stagesJson, projRow?.solar_type);
  const nextKeySet = new Set(nextStages.map((st) => st.key));
  const deletedExistingStage = prevStages.some((st) => !nextKeySet.has(st.key));
  if (deletedExistingStage) {
    res.status(400).json({ error: 'Existing project stages cannot be deleted to preserve audit history.' });
    return;
  }
  const stageSig = (arr: Array<{ key: string; label: string }>) =>
    JSON.stringify(arr.map((st) => [st.key, st.label.trim()]));
  const stagesStructureChanged = stageSig(prevStages) !== stageSig(nextStages);

  if (stagesStructureChanged) {
    const suppliedStagePw = String(body.stage_structure_password || body.password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(suppliedStagePw)) {
      res.status(403).json({ error: 'Valid Master Password is required to add, rename, or reorder project stages.' });
      return;
    }
  }

  // Enforce mandatory PPA / Work Order before Execution or COD/Handover can begin
  const executionKeys = new Set(['execution', 'cod']);
  const executionActivated = nextStages.some((st) => {
    if (!executionKeys.has(st.key) && !/execution|cod|handover/i.test(st.label)) return false;
    if (st.status === 'Not Started') return false;
    const prevMatch = prevStages.find((p) => p.key === st.key);
    return !prevMatch || prevMatch.status === 'Not Started';
  });
  if (executionActivated && !hasVerifiedPpaOrWorkOrder(projectId)) {
    const overridePw = String(body.ppa_override_password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(overridePw)) {
      res.status(403).json({
        error: 'PPA or Work Order must be signed & recorded in the Project Pipeline Bar before starting Execution, COD, or Handover (or unlock with Master Password override).',
        requires_ppa_override: true,
      });
      return;
    }
  }

  const manualOverride = body.capacity_manual_override === true || Number(body.capacity_manual_override) === 1 ? 1 : 0;
  const vAc =
    manualOverride === 1 && body.verified_ac_kw !== '' && body.verified_ac_kw !== null && body.verified_ac_kw !== undefined
      ? Number(body.verified_ac_kw)
      : null;
  const acNote = manualOverride === 1 ? String(body.ac_override_note || '').trim().slice(0, 160) : '';

  const prevFlag = existingProg?.capacity_manual_override === 1 ? 1 : 0;
  const prevAc = existingProg?.verified_ac_kw ?? null;
  const prevNote = String(existingProg?.ac_override_note || '').trim();
  const acChanged = manualOverride !== prevFlag || (manualOverride === 1 && (vAc !== prevAc || acNote !== prevNote));

  if (acChanged) {
    const suppliedPw = String(body.ac_override_password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(suppliedPw)) {
      res.status(403).json({ error: 'Valid Master Password is required to change AC Inverter Capacity.' });
      return;
    }
  }

  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO solar_site_progress (project_id, site_id, stages_json, verified_dc_kwp, verified_ac_kw, capacity_manual_override, ac_override_note, maintenance_logs_json, updated_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?)
     ON CONFLICT(site_id) DO UPDATE SET
       stages_json = excluded.stages_json,
       verified_ac_kw = excluded.verified_ac_kw,
       capacity_manual_override = excluded.capacity_manual_override,
       ac_override_note = excluded.ac_override_note,
       maintenance_logs_json = excluded.maintenance_logs_json,
       updated_at = excluded.updated_at`
  ).run(
    projectId,
    siteId,
    stagesJson,
    vAc != null && Number.isFinite(vAc) ? Math.round(vAc) : null,
    manualOverride,
    acNote,
    logsJson,
    now
  );

  syncSolarProjectMetrics(projectId);
  const row = db.prepare('SELECT * FROM solar_site_progress WHERE site_id = ?').get(siteId);
  logAudit(
    'project',
    acChanged ? 'override_ac_capacity' : 'update_solar_progress',
    'project_site',
    siteId,
    acChanged
      ? `Password-verified AC Inverter Capacity updated for ${site.site_name}: ${manualOverride ? `${vAc} kW (${acNote || 'no note'})` : 'Reset to Auto'}`
      : `Updated solar progress & O&M log for ${site.site_name}`
  );
  scheduleDriveSnapshot('solar_progress_updated');
  res.json({ ok: true, progress: row });
});

// ---------- INSTANT TASKS (GENERAL + SMART DIRECT ROUTING TO PROJECTS / COURT CASES) ----------
app.post('/api/instant-tasks', (req, res) => {
  const {
    title,
    category,
    requested_by,
    contact_number,
    assigned_to,
    assigned_contact,
    work_date,
    priority,
    status,
    findings,
    next_step,
    carry_forward_date,
    linked_type,
    linked_id,
    site_id,
    linked_case_task_id,
    notes,
  } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Instant task title is required.' });
    return;
  }
  const resolvedLinkType = ['general', 'court_case', 'project'].includes(String(linked_type))
    ? String(linked_type)
    : 'general';
  const resolvedLinkId = resolvedLinkType === 'general' ? null : Number(linked_id) || null;
  if (resolvedLinkType !== 'general' && !resolvedLinkId) {
    res.status(400).json({
      error: resolvedLinkType === 'court_case' ? 'Select a Court Case to link.' : 'Select a Project to link.',
    });
    return;
  }

  const settings = getSettings();
  const cleanTitle = sanitizeLineText(String(title).trim(), settings.autoCleanSpelling);
  const cleanFindings = sanitizeLineText(String(findings || '').trim(), settings.autoCleanSpelling);
  const cleanNextStep = sanitizeLineText(String(next_step || '').trim(), settings.autoCleanSpelling);
  const cleanNotes = sanitizeLineText(String(notes || '').trim(), settings.autoCleanSpelling);
  const resolvedStatus = ['pending', 'in_progress', 'completed'].includes(status) ? status : 'pending';
  const now = new Date().toISOString();
  const resolvedWorkDate = normalizeDateYmd(work_date) || now.slice(0, 10);
  const targetDate = normalizeDateYmd(carry_forward_date) || resolvedWorkDate;
  const combinedNotes = [cleanFindings, cleanNextStep ? `Next: ${cleanNextStep}` : '', cleanNotes]
    .filter(Boolean)
    .join(' | ');

  // Route directly into court_case_tasks (chronological date, internal task_origin='urgent_order')
  if (resolvedLinkType === 'court_case' && resolvedLinkId) {
    const existsCase = db.prepare('SELECT id, case_no FROM court_cases WHERE id = ?').get(resolvedLinkId) as
      | { id: number; case_no: string }
      | undefined;
    if (!existsCase) {
      res.status(404).json({ error: 'Linked Court Case not found.' });
      return;
    }
    const mappedCaseTaskStatus = resolvedStatus === 'completed' ? 'done' : 'pending';
    const info = db
      .prepare(
        `INSERT INTO court_case_tasks (
          case_id, category, task_type, title, status, due_date, assigned_to, contact_number,
          task_origin, notes, created_at, updated_at
        ) VALUES (?, 'emergent', 'Urgent Task', ?, ?, ?, ?, ?, 'urgent_order', ?, ?, ?)`
      )
      .run(
        resolvedLinkId,
        cleanTitle,
        mappedCaseTaskStatus,
        targetDate,
        String(assigned_to || '').trim(),
        String(contact_number || assigned_contact || '').trim(),
        combinedNotes,
        now,
        now
      );
    const newCaseTaskId = Number(info.lastInsertRowid);
    logAudit(
      'court_case',
      'create_case_task',
      'court_case_task',
      newCaseTaskId,
      `Added urgent task to Case ${existsCase.case_no || resolvedLinkId}: ${cleanTitle}`
    );
    scheduleDriveSnapshot('case_task_created');
    res.status(201).json({ id: newCaseTaskId, routedTo: 'court_case_task', case_id: resolvedLinkId });
    return;
  }

  // Route directly into project_tasks (date-wise chronological sequence order, internal task_origin='urgent_order')
  if (resolvedLinkType === 'project' && resolvedLinkId) {
    const existsProj = db.prepare('SELECT id, project_code, title FROM projects WHERE id = ?').get(resolvedLinkId) as
      | { id: number; project_code: string; title: string }
      | undefined;
    if (!existsProj) {
      res.status(404).json({ error: 'Linked Project not found.' });
      return;
    }
    const numericSiteId = site_id ? Number(site_id) : null;
    if (numericSiteId) {
      const siteOk = db.prepare('SELECT id FROM project_sites WHERE id = ? AND project_id = ?').get(numericSiteId, resolvedLinkId);
      if (!siteOk) {
        res.status(400).json({ error: 'Selected site does not belong to the linked project.' });
        return;
      }
    }
    const scope = numericSiteId ? 'site' : 'combined';
    const existingTasks = numericSiteId
      ? (db
          .prepare(
            `SELECT id, sequence_order, scheduled_date FROM project_tasks
             WHERE project_id = ? AND site_id = ?
             ORDER BY sequence_order ASC, id ASC`
          )
          .all(resolvedLinkId, numericSiteId) as Array<{ id: number; sequence_order: number; scheduled_date: string }>)
      : (db
          .prepare(
            `SELECT id, sequence_order, scheduled_date FROM project_tasks
             WHERE project_id = ? AND task_scope = 'combined' AND site_id IS NULL
             ORDER BY sequence_order ASC, id ASC`
          )
          .all(resolvedLinkId) as Array<{ id: number; sequence_order: number; scheduled_date: string }>);

    // Find chronological insertion index based on scheduled_date <= targetDate
    let insertSeq = existingTasks.length + 1;
    let foundLater = false;
    for (const et of existingTasks) {
      if (et.scheduled_date && et.scheduled_date > targetDate) {
        insertSeq = et.sequence_order;
        foundLater = true;
        break;
      }
    }
    if (foundLater) {
      const shiftStmt = db.prepare('UPDATE project_tasks SET sequence_order = sequence_order + 1 WHERE id = ?');
      for (const et of existingTasks) {
        if (et.sequence_order >= insertSeq) {
          shiftStmt.run(et.id);
        }
      }
    }

    const info = db
      .prepare(
        `INSERT INTO project_tasks (
          project_id, site_id, task_scope, sequence_order, title, description,
          assigned_to, assigned_contact, scheduled_date, status, task_origin, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'urgent_order', ?, ?)`
      )
      .run(
        resolvedLinkId,
        numericSiteId,
        scope,
        insertSeq,
        cleanTitle,
        combinedNotes,
        String(assigned_to || '').trim(),
        String(assigned_contact || contact_number || '').trim(),
        targetDate,
        resolvedStatus,
        now,
        now
      );
    const newTaskId = Number(info.lastInsertRowid);
    if (cleanFindings) {
      db.prepare(
        `INSERT INTO task_progress_logs (
          task_id, project_id, site_id, log_date, note, outcome, logged_by,
          handover_to, handover_contact, followup_feedback, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'Office', '', '', ?, ?)`
      ).run(
        newTaskId,
        resolvedLinkId,
        numericSiteId,
        resolvedWorkDate,
        cleanFindings,
        resolvedStatus === 'completed' ? 'completed' : 'partial',
        cleanNextStep,
        now
      );
    }
    logAudit(
      'project',
      'create_task',
      'project_task',
      newTaskId,
      `Added urgent task to Project ${existsProj.project_code} (Seq #${insertSeq}, Date ${formatDateDMY(targetDate)}): ${cleanTitle}`
    );
    scheduleDriveSnapshot('project_task_created');
    res.status(201).json({ id: newTaskId, routedTo: 'project_task', project_id: resolvedLinkId });
    return;
  }

  // General / standalone Instant Task -> stays in Instant Tasks module
  const info = db
    .prepare(
      `INSERT INTO instant_tasks (
        title, category, requested_by, contact_number, assigned_to, assigned_contact,
        work_date, priority, status, findings, next_step, carry_forward_date,
        linked_type, linked_id, linked_case_task_id, notes, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'general', NULL, ?, ?, ?, ?)`
    )
    .run(
      cleanTitle,
      category || 'instant',
      String(requested_by || '').trim(),
      String(contact_number || '').trim(),
      String(assigned_to || '').trim(),
      String(assigned_contact || '').trim(),
      resolvedWorkDate,
      ['High', 'Medium', 'Low'].includes(priority) ? priority : settings.defaultPriority || 'Medium',
      resolvedStatus,
      cleanFindings,
      cleanNextStep,
      normalizeDateYmd(carry_forward_date),
      linked_case_task_id ? Number(linked_case_task_id) : null,
      cleanNotes,
      now,
      now
    );
  const newId = Number(info.lastInsertRowid);
  if (cleanFindings) {
    db.prepare(
      `INSERT INTO instant_task_logs (task_id, log_date, findings, next_step, outcome, next_concern_date, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      newId,
      resolvedWorkDate,
      cleanFindings,
      cleanNextStep,
      resolvedStatus === 'completed' ? 'completed' : carry_forward_date ? 'carried_forward' : 'in_progress',
      normalizeDateYmd(carry_forward_date),
      now
    );
  }
  logAudit('instant', 'create', 'instant_task', newId, `Created instant task: ${cleanTitle}`);
  scheduleDriveSnapshot('instant_created');
  res.status(201).json({ id: newId, routedTo: 'instant_task' });
});

app.post('/api/instant-tasks/:id/update', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM instant_tasks WHERE id = ?').get(id) as
    | { id: number; title: string; status: string; carry_forward_date: string; linked_case_task_id?: number | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Instant task not found.' });
    return;
  }

  const { log_date, findings, next_step, outcome, next_concern_date } = req.body || {};
  const settings = getSettings();
  const cleanFindings = sanitizeLineText(String(findings || '').trim(), settings.autoCleanSpelling);
  const cleanNextStep = sanitizeLineText(String(next_step || '').trim(), settings.autoCleanSpelling);
  const resolvedOutcome = ['in_progress', 'carried_forward', 'completed'].includes(outcome)
    ? outcome
    : 'carried_forward';
  const todayStr = new Date().toISOString().slice(0, 10);
  const resolvedLogDate = String(log_date || todayStr).trim();

  if (!cleanFindings) {
    res.status(400).json({ error: 'Findings / work output is required.' });
    return;
  }
  if (resolvedOutcome !== 'completed' && !cleanNextStep) {
    res.status(400).json({ error: 'Please specify what should be next since this task is not yet done.' });
    return;
  }

  let resolvedConcernDate = String(next_concern_date || '').trim();
  if (resolvedOutcome !== 'completed' && !resolvedConcernDate) {
    const holidays = db.prepare('SELECT * FROM holidays ORDER BY holiday_date ASC').all() as unknown as HolidayRecord[];
    resolvedConcernDate = getNextWorkingDay(resolvedLogDate, settings.excludeSaturday, holidays, false);
  }
  if (resolvedOutcome === 'completed') {
    resolvedConcernDate = '';
  }

  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO instant_task_logs (task_id, log_date, findings, next_step, outcome, next_concern_date, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).run(id, resolvedLogDate, cleanFindings, cleanNextStep, resolvedOutcome, resolvedConcernDate, now);

  const nextStatus = resolvedOutcome === 'completed' ? 'completed' : 'in_progress';
  db.prepare(
    `UPDATE instant_tasks SET
      status = ?,
      findings = ?,
      next_step = ?,
      carry_forward_date = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(nextStatus, cleanFindings, resolvedOutcome === 'completed' ? '' : cleanNextStep, resolvedConcernDate, now, id);

  if (nextStatus === 'completed' && existing.linked_case_task_id) {
    db.prepare("UPDATE court_case_tasks SET status = 'done', updated_at = ? WHERE id = ?").run(
      now,
      existing.linked_case_task_id
    );
  }

  logAudit(
    'instant',
    'update_findings',
    'instant_task',
    id,
    `${resolvedLogDate} — "${existing.title}" (${resolvedOutcome}${resolvedConcernDate ? ` -> ${resolvedConcernDate}` : ''}): ${cleanFindings.slice(0, 80)}`
  );
  scheduleDriveSnapshot('instant_findings_updated');
  res.status(201).json({ ok: true, status: nextStatus, carry_forward_date: resolvedConcernDate });
});

app.patch('/api/instant-tasks/:id', (req, res) => {
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM instant_tasks WHERE id = ?').get(id) as
    | { id: number; title: string; priority: string; status: string; linked_case_task_id?: number | null }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Instant task not found.' });
    return;
  }
  const {
    status,
    priority,
    title,
    category,
    requested_by,
    contact_number,
    assigned_to,
    assigned_contact,
    work_date,
    findings,
    next_step,
    carry_forward_date,
    linked_type,
    linked_id,
    notes,
    isEdit,
  } = req.body || {};

  // Priority changes, edits, or status resets require password
  if (isEdit || (priority && priority !== existing.priority) || (status && status !== 'completed' && existing.status === 'completed')) {
    const guard = verifyProtectedRequest(req);
    if (!guard.authorized) {
      res.status(401).json({ error: guard.error });
      return;
    }
  }

  let nextLinkedType: string | null = null;
  let nextLinkedId: number | null | undefined = undefined;
  if (linked_type !== undefined) {
    nextLinkedType = ['general', 'court_case', 'project'].includes(String(linked_type)) ? String(linked_type) : 'general';
    nextLinkedId = nextLinkedType === 'general' ? null : Number(linked_id) || null;
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE instant_tasks SET
      title = COALESCE(?, title),
      category = COALESCE(?, category),
      requested_by = COALESCE(?, requested_by),
      contact_number = COALESCE(?, contact_number),
      assigned_to = COALESCE(?, assigned_to),
      assigned_contact = COALESCE(?, assigned_contact),
      work_date = COALESCE(?, work_date),
      priority = COALESCE(?, priority),
      status = COALESCE(?, status),
      findings = COALESCE(?, findings),
      next_step = COALESCE(?, next_step),
      carry_forward_date = COALESCE(?, carry_forward_date),
      linked_type = COALESCE(?, linked_type),
      linked_id = CASE WHEN ? THEN ? ELSE linked_id END,
      notes = COALESCE(?, notes),
      updated_at = ?
     WHERE id = ?`
  ).run(
    title ?? null,
    category ?? null,
    requested_by ?? null,
    contact_number ?? null,
    assigned_to ?? null,
    assigned_contact ?? null,
    work_date ?? null,
    priority ?? null,
    status ?? null,
    findings ?? null,
    next_step ?? null,
    carry_forward_date ?? null,
    nextLinkedType,
    linked_type !== undefined ? 1 : 0,
    nextLinkedId ?? null,
    notes ?? null,
    now,
    id
  );

  if (status === 'completed' && existing.linked_case_task_id) {
    db.prepare("UPDATE court_case_tasks SET status = 'done', updated_at = ? WHERE id = ?").run(
      now,
      existing.linked_case_task_id
    );
  }

  logAudit('instant', 'update', 'instant_task', id, `Updated instant task "${existing.title}" -> ${status || existing.status}`);
  scheduleDriveSnapshot('instant_updated');
  res.json({ ok: true });
});

app.delete('/api/instant-tasks/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const id = Number(req.params.id);
  const existing = db.prepare('SELECT title FROM instant_tasks WHERE id = ?').get(id) as { title: string } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Instant task not found.' });
    return;
  }
  db.prepare('DELETE FROM instant_tasks WHERE id = ?').run(id);
  logAudit('instant', 'delete', 'instant_task', id, `Deleted instant task "${existing.title}"`);
  scheduleDriveSnapshot('instant_deleted');
  res.json({ ok: true });
});

// ---------- COMPANIES & COMPLIANCE ENGINE ----------
app.post('/api/companies', (req, res) => {
  const b = req.body || {};
  if (!b.name || !String(b.name).trim()) {
    res.status(400).json({ error: 'Company name is required.' });
    return;
  }
  const hasManualOverrideInput = Boolean(
    b.override_auto_code ||
      b.override_statutory_dates ||
      (b.company_code && String(b.company_code).trim()) ||
      normalizeDateYmd(b.corp_tax_due_date) ||
      normalizeDateYmd(b.next_agm_due_date) ||
      normalizeDateYmd(b.audit_report_due_date) ||
      normalizeDateYmd(b.form_xii_due_date) ||
      normalizeDateYmd(b.schedule_x_due_date) ||
      normalizeDateYmd(b.rjsc_audit_filing_due_date) ||
      normalizeDateYmd(b.personal_tax_due_date)
  );
  if (hasManualOverrideInput) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({
        error: 'Master Password is required to customize auto-generated Company Code or override Bangladesh statutory dates.',
      });
      return;
    }
  }

  const resolvedCompanyCode =
    b.company_code && String(b.company_code).trim()
      ? String(b.company_code).trim().toUpperCase()
      : generateAutoCode('CMP', 'companies', 'company_code');
  const resolvedShortCode =
    b.company_short_code && String(b.company_short_code).trim()
      ? sanitizeFolderSegment(String(b.company_short_code).trim().toUpperCase(), 16)
      : deriveCompanyInitials(String(b.name).trim());
  const type = b.company_type === 'proprietorship' ? 'proprietorship' : 'limited';
  const now = new Date().toISOString();

  // Standard Bangladesh Govt statutory deadlines (NBR / RJSC / City Corp) computed automatically
  const settings = getSettings();
  const activeFyEnd = getActiveBdFiscalEndYear(now.slice(0, 10));
  const resolvedAuditYearEnd = normalizeDateYmd(b.audit_year_end) || `${activeFyEnd - 1}-06-30`;
  const statutory = computeCompanyStatutoryDeadlines({
    incorporationDate: normalizeDateYmd(b.incorporation_date),
    lastAgmDate: normalizeDateYmd(b.last_agm_date),
    scheduleXLastAgmDate: normalizeDateYmd(b.schedule_x_last_agm_date),
    auditYearEnd: resolvedAuditYearEnd,
    aoaTenureYears: Number(b.aoa_tenure_years || 3),
    formXiiLastUpdated: normalizeDateYmd(b.form_xii_last_updated),
  });
  const defaultCorpTax = normalizeDateYmd(b.corp_tax_due_date) || statutory.corpTaxDue;
  const resolvedNextAgm = normalizeDateYmd(b.next_agm_due_date) || statutory.nextAgmDue;
  const resolvedAgmCeiling = normalizeDateYmd(b.agm_outer_ceiling_date) || statutory.agmOuterCeiling;
  const resolvedAuditDue = normalizeDateYmd(b.audit_report_due_date) || statutory.auditReportDue;
  const resolvedScheduleXDue = normalizeDateYmd(b.schedule_x_due_date) || statutory.scheduleXDue;
  const resolvedRjscAuditDue = normalizeDateYmd(b.rjsc_audit_filing_due_date) || statutory.rjscAuditFilingDue;
  const resolvedFormXiiDue = normalizeDateYmd(b.form_xii_due_date) || statutory.formXiiDue;
  const tradeYear = String(b.trade_license_year || '').replace(/[^\d]/g, '').slice(0, 4);
  const resolvedTradeExp = normalizeDateYmd(b.trade_license_expiry) || (tradeYear.length === 4 ? `${tradeYear}-06-30` : `${activeFyEnd}-06-30`);
  const defaultPersTax =
    normalizeDateYmd(b.personal_tax_due_date) ||
    getNbrPersonalTaxDueDate(now.slice(0, 10), settings.nbrPersonalTaxMonthDay || '11-30');

  const overridesJson = hasManualOverrideInput
    ? mergeManualOverridesJson('{}', {
        company_code: b.company_code ? resolvedCompanyCode : undefined,
        company_short_code: b.company_short_code ? resolvedShortCode : undefined,
        corp_tax_due_date: normalizeDateYmd(b.corp_tax_due_date) || undefined,
        next_agm_due_date: normalizeDateYmd(b.next_agm_due_date) || undefined,
        schedule_x_due_date: normalizeDateYmd(b.schedule_x_due_date) || undefined,
        rjsc_audit_filing_due_date: normalizeDateYmd(b.rjsc_audit_filing_due_date) || undefined,
        personal_tax_due_date: normalizeDateYmd(b.personal_tax_due_date) || undefined,
      })
    : '{}';

  const banks = normalizeBankAccountsPayload(b.bank_accounts, b.bank_accounts_json, b.bank_name, b.bank_account_no, b.bank_branch);

  const info = db
    .prepare(
      `INSERT INTO companies (
        company_code, company_short_code, name, name_bn, company_type, proprietor_name, registration_no, incorporation_date, etin, bin,
        bank_name, bank_account_no, bank_branch, bank_accounts_json, contact_person, contact_number, email, address,
        last_agm_date, next_agm_due_date, agm_outer_ceiling_date, audit_year_end, audit_report_due_date, corp_tax_due_date,
        aoa_tenure_years, form_xii_last_updated, form_xii_due_date, schedule_x_last_agm_date, schedule_x_due_date, rjsc_audit_filing_due_date,
        vat_last_return_month, trade_license_no, trade_license_expiry, personal_tax_due_date, psr_verified_fy, notes, manual_overrides_json,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      resolvedCompanyCode,
      resolvedShortCode,
      String(b.name).trim(),
      String(b.name_bn || '').trim(),
      type,
      String(b.proprietor_name || '').trim(),
      String(b.registration_no || '').trim(),
      normalizeDateYmd(b.incorporation_date),
      String(b.etin || '').trim(),
      String(b.bin || '').trim(),
      banks.primaryBank,
      banks.primaryAcc,
      banks.primaryBranch,
      banks.json,
      String(b.contact_person || '').trim(),
      String(b.contact_number || '').trim(),
      String(b.email || '').trim(),
      String(b.address || '').trim(),
      normalizeDateYmd(b.last_agm_date),
      resolvedNextAgm,
      resolvedAgmCeiling,
      resolvedAuditYearEnd,
      resolvedAuditDue,
      type === 'limited' ? defaultCorpTax : '',
      Number(b.aoa_tenure_years || 3),
      normalizeDateYmd(b.form_xii_last_updated),
      resolvedFormXiiDue,
      normalizeDateYmd(b.schedule_x_last_agm_date),
      resolvedScheduleXDue,
      resolvedRjscAuditDue,
      String(b.vat_last_return_month || '').trim(),
      String(b.trade_license_no || '').trim(),
      resolvedTradeExp,
      type === 'proprietorship' ? defaultPersTax : '',
      String(b.psr_verified_fy || '').trim(),
      String(b.notes || '').trim(),
      overridesJson,
      now,
      now
    );

  const companyId = Number(info.lastInsertRowid);
  const activeFyLabel = `FY ${activeFyEnd - 1}-${String(activeFyEnd).slice(-2)}`;
  const tlStart = `${activeFyEnd - 1}-07-01`;
  const tlDeadline = `${activeFyEnd - 1}-09-30`;

  const insertSlotMeta = db.prepare(
    `INSERT INTO company_compliance_slots
      (company_id, slot_key, title, is_core, status, due_date, section_group, cycle_type, submission_year, period_start_date, workflow_step, created_at)
     VALUES (?, ?, ?, 1, 'pending', ?, ?, ?, ?, ?, 'Not Started', ?)`
  );

  const coreSlotsMeta: Array<[string, string, string, string, string, string, string]> =
    type === 'limited'
      ? [
          ['incorporation_cert', 'Certificate of Incorporation', '', 'rjsc', 'one_time', '', ''],
          ['moa', 'Memorandum of Association (MOA)', '', 'rjsc', 'one_time', '', ''],
          ['aoa', 'Articles of Association (AOA)', '', 'rjsc', 'one_time', '', ''],
          ['form_xii', 'Form XII (Directors / Change Return)', resolvedFormXiiDue, 'rjsc', 'annual_submission', activeFyLabel, ''],
          ['schedule_x', 'RJSC Annual Return (Schedule X — AGM + 21d)', resolvedScheduleXDue, 'rjsc', 'annual_submission', activeFyLabel, ''],
          ['rjsc_accounts', 'RJSC Audited Accounts Filing (AGM + 30d)', resolvedRjscAuditDue, 'rjsc', 'annual_submission', activeFyLabel, ''],
          ['agm_minutes', 'AGM (Annual General Meeting — max 15m)', resolvedNextAgm, 'rjsc', 'annual_submission', activeFyLabel, ''],
          ['audit_report', 'External Financial Audit Report (CA Firm)', resolvedAuditDue, 'audit_finance', 'annual_submission', activeFyLabel, ''],
          ['corp_tax', 'Corporate Income Tax Return (NBR — 15 Jan)', defaultCorpTax, 'income_tax', 'annual_submission', activeFyLabel, `${activeFyEnd - 1}-07-01`],
          ['etin', 'e-TIN Certificate (Auto-linked by TIN)', '', 'income_tax', 'one_time', '', ''],
          ['trade_license', 'Trade License Renewal (City Corp / UP — Jul 1 to Sep 30)', resolvedTradeExp || tlDeadline, 'trade_license', 'fiscal_renewal', activeFyLabel, tlStart],
          ['bin_vat', 'VAT / BIN Return — Mushak 9.1 (Due 15th Monthly)', '', 'vat_bin', 'monthly_return', `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`, ''],
          ['bank_info', 'Bank Accounts & Solvency Info', '', 'audit_finance', 'one_time', '', ''],
        ]
      : [
          ['trade_license', 'Trade License Renewal (City Corp / UP — Jul 1 to Sep 30)', resolvedTradeExp || tlDeadline, 'trade_license', 'fiscal_renewal', activeFyLabel, tlStart],
          ['etin_personal_tax', 'Personal Income Tax Return / PSR (IT-11GA)', defaultPersTax, 'income_tax', 'annual_submission', activeFyLabel, `${activeFyEnd - 1}-07-01`],
          ['etin', 'e-TIN Certificate (Auto-linked by TIN)', '', 'income_tax', 'one_time', '', ''],
          ['bin_vat', 'VAT / BIN Return — Mushak 9.1 (if Registered)', '', 'vat_bin', 'monthly_return', `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`, ''],
          ['bank_info', 'Bank Accounts & Solvency Info', '', 'audit_finance', 'one_time', '', ''],
        ];

  for (const [key, title, due, secGrp, cyc, subYr, pStart] of coreSlotsMeta) {
    insertSlotMeta.run(companyId, key, title, due, secGrp, cyc, subYr, pStart, now);
  }

  logAudit('compliance', 'create_company', 'company', companyId, `Registered ${type} company ${resolvedCompanyCode} [${resolvedShortCode}]: ${b.name}`);
  scheduleDriveSnapshot('company_created');
  res.status(201).json({ id: companyId, company_code: resolvedCompanyCode, company_short_code: resolvedShortCode });
});

app.put('/api/companies/:id', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const companyId = Number(req.params.id);
  const existing = db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }

  const b = req.body || {};
  const now = new Date().toISOString();

  const codeOverride = b.company_code !== undefined && String(b.company_code).trim().toUpperCase() !== existing.company_code;
  const shortOverride =
    b.company_short_code !== undefined &&
    sanitizeFolderSegment(String(b.company_short_code).trim().toUpperCase(), 16) !== (existing.company_short_code || '');
  const statutoryDateOverridden = Boolean(
    b.override_statutory_dates ||
      (b.corp_tax_due_date !== undefined && normalizeDateYmd(b.corp_tax_due_date) !== (existing.corp_tax_due_date || '')) ||
      (b.next_agm_due_date !== undefined && normalizeDateYmd(b.next_agm_due_date) !== (existing.next_agm_due_date || '')) ||
      (b.schedule_x_due_date !== undefined && normalizeDateYmd(b.schedule_x_due_date) !== (existing.schedule_x_due_date || '')) ||
      (b.rjsc_audit_filing_due_date !== undefined && normalizeDateYmd(b.rjsc_audit_filing_due_date) !== (existing.rjsc_audit_filing_due_date || '')) ||
      (b.personal_tax_due_date !== undefined && normalizeDateYmd(b.personal_tax_due_date) !== (existing.personal_tax_due_date || ''))
  );

  if (codeOverride || shortOverride || statutoryDateOverridden) {
    const pwGuard = verifyProtectedRequest(req, { requireFreshPassword: true });
    if (!pwGuard.authorized) {
      res.status(401).json({
        error: 'Master Password is required to customize Company Codes/Initials or override auto-calculated statutory deadlines.',
      });
      return;
    }
  }

  // Recompute statutory baselines when source dates (last_agm_date, incorporation_date, audit_year_end, form_xii_last_updated) change
  const nextIncorp = b.incorporation_date !== undefined ? normalizeDateYmd(b.incorporation_date) : existing.incorporation_date || '';
  const nextLastAgm = b.last_agm_date !== undefined ? normalizeDateYmd(b.last_agm_date) : existing.last_agm_date || '';
  const nextSchedXAgm = b.schedule_x_last_agm_date !== undefined ? normalizeDateYmd(b.schedule_x_last_agm_date) : existing.schedule_x_last_agm_date || '';
  const nextAuditEnd = b.audit_year_end !== undefined ? normalizeDateYmd(b.audit_year_end) : existing.audit_year_end || '';
  const nextTenure = b.aoa_tenure_years ? Number(b.aoa_tenure_years) : existing.aoa_tenure_years || 3;
  const nextFormXiiBase = b.form_xii_last_updated !== undefined ? normalizeDateYmd(b.form_xii_last_updated) : existing.form_xii_last_updated || '';

  const recomputed = computeCompanyStatutoryDeadlines({
    incorporationDate: nextIncorp,
    lastAgmDate: nextLastAgm,
    scheduleXLastAgmDate: nextSchedXAgm,
    auditYearEnd: nextAuditEnd,
    aoaTenureYears: nextTenure,
    formXiiLastUpdated: nextFormXiiBase,
  });

  const hasBanksUpdate = b.bank_accounts !== undefined || b.bank_accounts_json !== undefined || b.bank_name !== undefined || b.bank_account_no !== undefined;
  const banks = hasBanksUpdate
    ? normalizeBankAccountsPayload(
        b.bank_accounts,
        b.bank_accounts_json,
        b.bank_name ?? existing.bank_name,
        b.bank_account_no ?? existing.bank_account_no,
        b.bank_branch ?? existing.bank_branch
      )
    : null;

  const tradeYear = String(b.trade_license_year || '').replace(/[^\d]/g, '').slice(0, 4);
  const nextTradeExp =
    b.trade_license_expiry !== undefined
      ? normalizeDateYmd(b.trade_license_expiry)
      : tradeYear.length === 4
        ? `${tradeYear}-06-30`
        : null;

  const nextOverridesJson =
    codeOverride || shortOverride || statutoryDateOverridden
      ? mergeManualOverridesJson(existing.manual_overrides_json, {
          company_code: codeOverride ? String(b.company_code).trim().toUpperCase() : undefined,
          company_short_code: shortOverride ? sanitizeFolderSegment(String(b.company_short_code).trim().toUpperCase(), 16) : undefined,
          corp_tax_due_date: b.corp_tax_due_date !== undefined ? normalizeDateYmd(b.corp_tax_due_date) : undefined,
          next_agm_due_date: b.next_agm_due_date !== undefined ? normalizeDateYmd(b.next_agm_due_date) : undefined,
          schedule_x_due_date: b.schedule_x_due_date !== undefined ? normalizeDateYmd(b.schedule_x_due_date) : undefined,
          rjsc_audit_filing_due_date: b.rjsc_audit_filing_due_date !== undefined ? normalizeDateYmd(b.rjsc_audit_filing_due_date) : undefined,
          personal_tax_due_date: b.personal_tax_due_date !== undefined ? normalizeDateYmd(b.personal_tax_due_date) : undefined,
        })
      : existing.manual_overrides_json || '{}';

  db.prepare(
    `UPDATE companies SET
      company_code = COALESCE(?, company_code),
      company_short_code = COALESCE(?, company_short_code),
      name = COALESCE(?, name),
      name_bn = COALESCE(?, name_bn),
      proprietor_name = COALESCE(?, proprietor_name),
      registration_no = COALESCE(?, registration_no),
      incorporation_date = COALESCE(?, incorporation_date),
      etin = COALESCE(?, etin),
      bin = COALESCE(?, bin),
      bank_name = COALESCE(?, bank_name),
      bank_account_no = COALESCE(?, bank_account_no),
      bank_branch = COALESCE(?, bank_branch),
      bank_accounts_json = COALESCE(?, bank_accounts_json),
      contact_person = COALESCE(?, contact_person),
      contact_number = COALESCE(?, contact_number),
      email = COALESCE(?, email),
      address = COALESCE(?, address),
      last_agm_date = COALESCE(?, last_agm_date),
      next_agm_due_date = COALESCE(?, next_agm_due_date),
      agm_outer_ceiling_date = ?,
      audit_year_end = COALESCE(?, audit_year_end),
      audit_report_due_date = COALESCE(?, audit_report_due_date),
      corp_tax_due_date = COALESCE(?, corp_tax_due_date),
      aoa_tenure_years = COALESCE(?, aoa_tenure_years),
      form_xii_last_updated = COALESCE(?, form_xii_last_updated),
      form_xii_due_date = COALESCE(?, form_xii_due_date),
      schedule_x_last_agm_date = COALESCE(?, schedule_x_last_agm_date),
      schedule_x_due_date = COALESCE(?, schedule_x_due_date),
      rjsc_audit_filing_due_date = COALESCE(?, rjsc_audit_filing_due_date),
      vat_last_return_month = COALESCE(?, vat_last_return_month),
      trade_license_no = COALESCE(?, trade_license_no),
      trade_license_expiry = COALESCE(?, trade_license_expiry),
      personal_tax_due_date = COALESCE(?, personal_tax_due_date),
      psr_verified_fy = COALESCE(?, psr_verified_fy),
      notes = COALESCE(?, notes),
      manual_overrides_json = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    b.company_code ? String(b.company_code).trim().toUpperCase() : null,
    b.company_short_code ? sanitizeFolderSegment(String(b.company_short_code).trim().toUpperCase(), 16) : null,
    b.name ?? null,
    b.name_bn !== undefined ? String(b.name_bn).trim() : null,
    b.proprietor_name ?? null,
    b.registration_no ?? null,
    b.incorporation_date !== undefined ? nextIncorp : null,
    b.etin ?? null,
    b.bin ?? null,
    banks ? banks.primaryBank : null,
    banks ? banks.primaryAcc : null,
    banks ? banks.primaryBranch : null,
    banks ? banks.json : null,
    b.contact_person ?? null,
    b.contact_number ?? null,
    b.email ?? null,
    b.address ?? null,
    b.last_agm_date !== undefined ? nextLastAgm : null,
    b.next_agm_due_date !== undefined
      ? normalizeDateYmd(b.next_agm_due_date)
      : b.last_agm_date !== undefined || b.incorporation_date !== undefined
        ? recomputed.nextAgmDue
        : null,
    b.agm_outer_ceiling_date !== undefined ? normalizeDateYmd(b.agm_outer_ceiling_date) : recomputed.agmOuterCeiling,
    b.audit_year_end !== undefined ? nextAuditEnd : null,
    b.audit_report_due_date !== undefined
      ? normalizeDateYmd(b.audit_report_due_date)
      : b.last_agm_date !== undefined || b.incorporation_date !== undefined
        ? recomputed.auditReportDue
        : null,
    b.corp_tax_due_date !== undefined
      ? normalizeDateYmd(b.corp_tax_due_date)
      : b.audit_year_end !== undefined
        ? recomputed.corpTaxDue
        : null,
    b.aoa_tenure_years ? Number(b.aoa_tenure_years) : null,
    b.form_xii_last_updated !== undefined ? nextFormXiiBase : null,
    b.form_xii_due_date !== undefined
      ? normalizeDateYmd(b.form_xii_due_date)
      : b.form_xii_last_updated !== undefined || b.aoa_tenure_years !== undefined
        ? recomputed.formXiiDue
        : null,
    b.schedule_x_last_agm_date !== undefined ? nextSchedXAgm : null,
    b.schedule_x_due_date !== undefined
      ? normalizeDateYmd(b.schedule_x_due_date)
      : b.last_agm_date !== undefined || b.schedule_x_last_agm_date !== undefined
        ? recomputed.scheduleXDue
        : null,
    b.rjsc_audit_filing_due_date !== undefined
      ? normalizeDateYmd(b.rjsc_audit_filing_due_date)
      : b.last_agm_date !== undefined
        ? recomputed.rjscAuditFilingDue
        : null,
    b.vat_last_return_month ?? null,
    b.trade_license_no ?? null,
    nextTradeExp,
    b.personal_tax_due_date !== undefined ? normalizeDateYmd(b.personal_tax_due_date) : null,
    b.psr_verified_fy !== undefined ? String(b.psr_verified_fy).trim() : null,
    b.notes ?? null,
    nextOverridesJson,
    now,
    companyId
  );

  logAudit('compliance', 'update_company', 'company', companyId, `Updated compliance profile for ${existing.company_code}: ${existing.name}`);
  scheduleDriveSnapshot('company_updated');
  res.json({ ok: true });
});

app.post('/api/companies/unified-tin-return', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const { etin, personal_tax_due_date, last_filed_date } = req.body || {};
  const normTin = String(etin || '').trim().replace(/[\s\-]/g, '').toUpperCase();
  if (!normTin) {
    res.status(400).json({ error: 'eTIN number is required for unified proprietor tax return update.' });
    return;
  }
  const now = new Date().toISOString();
  const filedYmd = normalizeDateYmd(last_filed_date) || now.slice(0, 10);
  const settings = getSettings();
  // Auto-calculate next NBR Tax Day unless explicitly overridden for a special NBR SRO extension
  const cleanDue =
    normalizeDateYmd(personal_tax_due_date) ||
    getNextNbrPersonalTaxDueAfterFiling(filedYmd, settings.nbrPersonalTaxMonthDay || '11-30');

  const allProps = db
    .prepare("SELECT id, name, etin FROM companies WHERE company_type = 'proprietorship'")
    .all() as Array<{ id: number; name: string; etin: string }>;
  const matched = allProps.filter(
    (c) => String(c.etin || '').trim().replace(/[\s\-]/g, '').toUpperCase() === normTin
  );
  if (matched.length === 0) {
    res.status(404).json({ error: 'No proprietorship businesses found with that eTIN.' });
    return;
  }
  const updCo = db.prepare('UPDATE companies SET personal_tax_due_date = ?, updated_at = ? WHERE id = ?');
  const updSlot = db.prepare(
    `UPDATE company_compliance_slots SET due_date = ?, last_updated = ?, status = 'done'
     WHERE company_id = ? AND slot_key = 'etin_personal_tax'`
  );
  for (const m of matched) {
    updCo.run(cleanDue, now, m.id);
    updSlot.run(cleanDue, filedYmd, m.id);
  }
  logAudit(
    'compliance',
    'unified_tin_return',
    'company',
    matched.map((m) => m.id).join(','),
    `Updated merged Proprietor Tax Return for TIN ${etin} across ${matched.length} firms (${matched.map((m) => m.name).join(', ')}) -> Next NBR due ${formatDateDMY(cleanDue)}`
  );
  scheduleDriveSnapshot('unified_tin_return_updated');
  res.json({ ok: true, updatedCount: matched.length, nextDueDate: cleanDue });
});

app.delete('/api/companies/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const companyId = Number(req.params.id);
  const existing = db.prepare('SELECT company_code, name FROM companies WHERE id = ?').get(companyId) as
    | { company_code: string; name: string }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }
  db.prepare('DELETE FROM companies WHERE id = ?').run(companyId);
  logAudit('compliance', 'delete_company', 'company', companyId, `Deleted company ${existing.company_code}: ${existing.name}`);
  scheduleDriveSnapshot('company_deleted');
  res.json({ ok: true });
});

app.post('/api/companies/:id/slots', (req, res) => {
  const companyId = Number(req.params.id);
  const { title, due_date, reference_note, section_group, cycle_type, submission_year, period_start_date, assigned_name, assigned_role, assigned_mobile } = req.body || {};
  if (!title || !String(title).trim()) {
    res.status(400).json({ error: 'Compliance item title is required.' });
    return;
  }
  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO company_compliance_slots
        (company_id, slot_key, title, is_core, status, due_date, reference_note, section_group, cycle_type, submission_year, period_start_date, assigned_name, assigned_role, assigned_mobile, workflow_step, created_at)
       VALUES (?, ?, ?, 0, 'pending', ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not Started', ?)`
    )
    .run(
      companyId,
      `custom_${Date.now()}`,
      String(title).trim(),
      String(due_date || '').trim(),
      String(reference_note || '').trim(),
      String(section_group || 'other'),
      String(cycle_type || 'annual_submission'),
      String(submission_year || '').trim(),
      String(period_start_date || '').trim(),
      String(assigned_name || '').trim(),
      String(assigned_role || '').trim(),
      String(assigned_mobile || '').trim(),
      now
    );
  logAudit('compliance', 'add_slot', 'company', companyId, `Added compliance item "${title}"`);
  scheduleDriveSnapshot('compliance_slot_added');
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/companies/:id/slots/:slotId', (req, res) => {
  const slotId = Number(req.params.slotId);
  const companyId = Number(req.params.id);
  const existing = db
    .prepare('SELECT * FROM company_compliance_slots WHERE id = ? AND company_id = ?')
    .get(slotId, companyId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Compliance item not found.' });
    return;
  }
  const b = req.body || {};
  const today = new Date().toISOString().slice(0, 10);
  const nextStep = b.workflow_step ?? existing.workflow_step ?? 'Not Started';
  const nextStatus =
    b.status ??
    (nextStep === 'Completed' ? 'done' : nextStep === 'Not Started' ? existing.status : 'in_progress');
  const feedbackText = b.last_feedback !== undefined ? String(b.last_feedback).trim() : String(existing.last_feedback || '');
  const feedbackChanged = b.last_feedback !== undefined && feedbackText !== String(existing.last_feedback || '').trim();
  const stepChanged = b.workflow_step !== undefined && nextStep !== existing.workflow_step;

  let history: any[] = [];
  try {
    const parsed = JSON.parse(existing.history_json || '[]');
    if (Array.isArray(parsed)) history = parsed;
  } catch {
    history = [];
  }
  if (feedbackChanged || stepChanged || b.log_note) {
    history.unshift({
      date: b.feedback_date || today,
      step: nextStep,
      note: String(b.log_note || feedbackText || `Updated to ${nextStep}`).trim(),
      by: String(b.assigned_name ?? existing.assigned_name ?? '').trim(),
    });
  }

  db.prepare(
    `UPDATE company_compliance_slots SET
      status = ?,
      due_date = ?,
      last_updated = ?,
      reference_note = ?,
      section_group = ?,
      cycle_type = ?,
      submission_year = ?,
      period_start_date = ?,
      submitted_date = ?,
      assigned_name = ?,
      assigned_role = ?,
      assigned_mobile = ?,
      last_feedback = ?,
      feedback_date = ?,
      next_followup_date = ?,
      workflow_step = ?,
      history_json = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    nextStatus,
    b.due_date ?? existing.due_date ?? '',
    b.last_updated ?? today,
    b.reference_note ?? existing.reference_note ?? '',
    b.section_group ?? existing.section_group ?? 'other',
    b.cycle_type ?? existing.cycle_type ?? 'annual_submission',
    b.submission_year ?? existing.submission_year ?? '',
    b.period_start_date ?? existing.period_start_date ?? '',
    b.submitted_date ?? (nextStep === 'Completed' && !existing.submitted_date ? today : existing.submitted_date ?? ''),
    b.assigned_name ?? existing.assigned_name ?? '',
    b.assigned_role ?? existing.assigned_role ?? '',
    b.assigned_mobile ?? existing.assigned_mobile ?? '',
    feedbackText,
    feedbackChanged ? (b.feedback_date || today) : (b.feedback_date ?? existing.feedback_date ?? ''),
    b.next_followup_date ?? existing.next_followup_date ?? '',
    nextStep,
    JSON.stringify(history.slice(0, 40)),
    slotId,
    companyId
  );
  logAudit('compliance', 'update_slot', 'compliance_slot', slotId, `Updated "${existing.title}" -> ${nextStep}${feedbackChanged ? ' (+feedback)' : ''}`);
  scheduleDriveSnapshot('compliance_slot_updated');
  res.json({ ok: true });
});

app.post('/api/companies/:id/slots/:slotId/advance-year', (req, res) => {
  const companyId = Number(req.params.id);
  const slotId = Number(req.params.slotId);
  const existing = db
    .prepare('SELECT * FROM company_compliance_slots WHERE id = ? AND company_id = ?')
    .get(slotId, companyId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Compliance item not found.' });
    return;
  }
  const today = new Date().toISOString().slice(0, 10);
  const curYearMatch = String(existing.due_date || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const baseYr = curYearMatch ? Number(curYearMatch[1]) : new Date().getFullYear();
  const isTl = existing.slot_key === 'trade_license' || existing.cycle_type === 'fiscal_renewal';
  const nextStart = isTl ? `${baseYr + 1}-07-01` : (existing.period_start_date ? `${Number(String(existing.period_start_date).slice(0, 4)) + 1}${String(existing.period_start_date).slice(4)}` : '');
  const nextDue = isTl
    ? `${baseYr + 1}-09-30`
    : curYearMatch
      ? `${baseYr + 1}-${curYearMatch[2]}-${curYearMatch[3]}`
      : '';
  const fyEnd = isTl ? baseYr + 2 : baseYr + 1;
  const nextSubYear = `FY ${fyEnd - 1}-${String(fyEnd).slice(-2)}`;

  let history: any[] = [];
  try {
    const parsed = JSON.parse(existing.history_json || '[]');
    if (Array.isArray(parsed)) history = parsed;
  } catch {
    history = [];
  }
  history.unshift({
    date: today,
    step: 'Completed',
    note: `Closed ${existing.submission_year || 'previous cycle'} (submitted ${existing.submitted_date || today}) & rolled over to ${nextSubYear} (last date: ${nextDue})`,
    by: existing.assigned_name || '',
  });

  db.prepare(
    `UPDATE company_compliance_slots SET
       status = 'pending',
       workflow_step = 'Not Started',
       submission_year = ?,
       period_start_date = ?,
       due_date = ?,
       submitted_date = '',
       last_updated = ?,
       last_feedback = '',
       next_followup_date = '',
       history_json = ?
     WHERE id = ? AND company_id = ?`
  ).run(nextSubYear, nextStart, nextDue, today, JSON.stringify(history.slice(0, 40)), slotId, companyId);

  logAudit('compliance', 'advance_slot_year', 'compliance_slot', slotId, `Rolled "${existing.title}" to ${nextSubYear} (due ${nextDue})`);
  scheduleDriveSnapshot('compliance_slot_rolled');
  res.json({ ok: true, submission_year: nextSubYear, period_start_date: nextStart, due_date: nextDue });
});

// TIN Lookup: auto-match proprietor/entity name & link TIN Certificate + Income Tax docs
app.get('/api/compliance/tin-lookup', (req, res) => {
  const rawTin = String(req.query.tin || '').replace(/\D+/g, '');
  if (rawTin.length < 6) {
    res.json({ matches: [], linkedDocs: [] });
    return;
  }
  const allCompanies = db
    .prepare('SELECT id, company_code, name, company_type, proprietor_name, etin, personal_tax_due_date, trade_license_no FROM companies')
    .all() as any[];
  const matches = allCompanies.filter((c) => String(c.etin || '').replace(/\D+/g, '') === rawTin);
  const matchIds = matches.map((m) => Number(m.id));
  const linkedDocs = matchIds.length
    ? (db
        .prepare(
          `SELECT id, entity_id, doc_category, raw_name, formatted_filename, valid_until_year, uploaded_at
           FROM documents
           WHERE entity_type = 'company' AND is_archived = 0 AND entity_id IN (${matchIds.map(() => '?').join(',')})
           AND (LOWER(doc_category) LIKE '%tin%' OR LOWER(doc_category) LIKE '%tax%' OR LOWER(doc_category) LIKE '%psr%' OR LOWER(formatted_filename) LIKE '%tin%' OR LOWER(formatted_filename) LIKE '%tax%' OR LOWER(formatted_filename) LIKE '%psr%')
           ORDER BY uploaded_at DESC`
        )
        .all(...matchIds) as any[])
    : [];
  const suggestedProprietor = matches.find((m) => (m.proprietor_name || '').trim())?.proprietor_name || '';
  res.json({
    tin: rawTin,
    suggestedProprietor,
    matches,
    linkedDocs,
  });
});

// Compliance Document OCR Auto-Detect & Auto-Fill (Trade License, e-TIN, Tax Return/PSR, RJSC, Audit, VAT/BIN)
app.post('/api/compliance/ocr-autofill', upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Please upload a PDF or image file.' });
    return;
  }
  try {
    const aiOut = await extractDocumentMetadataWithAi({
      buffer: req.file.buffer,
      mimeType: req.file.mimetype || '',
      originalName: req.file.originalname || '',
      targetScope: 'company',
    });
    const combined = `${req.file.originalname || ''} ${JSON.stringify(aiOut || {})}`;
    const tinMatch = combined.match(/\b(\d{12})\b/) || String((aiOut as any)?.etin || '').match(/\d{10,12}/);
    const binMatch = combined.match(/\b(\d{9}-\d{4})\b/) || String((aiOut as any)?.bin || '').match(/\d{9,13}/);
    const fyMatch = combined.match(/20\d{2}\s*[-–/]\s*(?:20)?(\d{2})/);
    const detectedTin = tinMatch ? tinMatch[1] || tinMatch[0] : '';

    let detectedType = 'General Document';
    let sectionGroup = 'other';
    if (/trade\s*licen[cs]e|\btl\b|dncc|dscc/i.test(combined)) {
      detectedType = 'Trade License';
      sectionGroup = 'trade_license';
    } else if (/schedule\s*x|form\s*xii|rjsc|incorporat|\bmoa\b|\baoa\b|annual\s*return/i.test(combined)) {
      detectedType = /schedule\s*x/i.test(combined) ? 'Form XII / Schedule X' : /form\s*xii/i.test(combined) ? 'Form XII / Schedule X' : 'RJSC Certified Copy';
      sectionGroup = 'rjsc';
    } else if (/\baudit\b|balance\s*sheet|financial\s*statement|ca\s*firm/i.test(combined)) {
      detectedType = 'Audit Report';
      sectionGroup = 'audit_finance';
    } else if (/\be[-\s]?tin\b|taxpayer.?s\s*identification/i.test(combined) && !/return|acknowledg|psr/i.test(combined)) {
      detectedType = 'TIN Certificate';
      sectionGroup = 'income_tax';
    } else if (/\bpsr\b|income\s*tax|tax\s*return|assessment|it-11ga|acknowledg/i.test(combined)) {
      detectedType = 'Tax Return / Assessment';
      sectionGroup = 'income_tax';
    } else if (/\bvat\b|mushak|\bbin\b|9\.1/i.test(combined)) {
      detectedType = 'Monthly VAT Return';
      sectionGroup = 'vat_bin';
    }

    let suggestedProprietor = '';
    let matchedCompanies: any[] = [];
    if (detectedTin) {
      const cleanTin = detectedTin.replace(/\D+/g, '');
      const all = db
        .prepare('SELECT id, company_code, name, company_type, proprietor_name, etin FROM companies')
        .all() as any[];
      matchedCompanies = all.filter((c) => String(c.etin || '').replace(/\D+/g, '') === cleanTin);
      suggestedProprietor = matchedCompanies.find((m) => (m.proprietor_name || '').trim())?.proprietor_name || '';
    }

    res.json({
      ok: true,
      detectedType,
      sectionGroup,
      tin: detectedTin,
      bin: binMatch ? binMatch[1] || binMatch[0] : '',
      fiscalYear: fyMatch ? fyMatch[0].replace(/\s+/g, '') : '',
      suggestedProprietor,
      matchedCompanies,
      ai: aiOut,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Compliance OCR failed.' });
  }
});

// ---------- COMPLIANCE FEES & EXPENSES ("TAKAR HISAB") ----------
const toNonNegativeNumber = (val: unknown): number => {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : 0;
};

app.post('/api/companies/:id/fees', (req, res) => {
  const companyId = Number(req.params.id);
  const company = db.prepare('SELECT id, company_code, name FROM companies WHERE id = ?').get(companyId) as
    | { id: number; company_code: string; name: string }
    | undefined;
  if (!company) {
    res.status(404).json({ error: 'Company not found.' });
    return;
  }

  const b = req.body || {};
  const title = String(b.title || '').trim();
  if (!title) {
    res.status(400).json({ error: 'Fee title is required.' });
    return;
  }

  const feeType = String(b.fee_type || 'other').trim() || 'other';
  const fiscalYear = String(b.fiscal_year || '').trim();
  const govtFee = toNonNegativeNumber(b.govt_fee_bdt);
  const profFee = toNonNegativeNumber(b.professional_fee_bdt);
  const penaltyFee = toNonNegativeNumber(b.penalty_bdt);
  const totalBdt = Math.round((govtFee + profFee + penaltyFee) * 100) / 100;

  let status: 'paid' | 'partial' | 'unpaid' =
    b.status === 'paid' || b.status === 'partial' || b.status === 'unpaid' ? b.status : 'paid';
  let paidAmount =
    b.paid_amount_bdt !== undefined && b.paid_amount_bdt !== ''
      ? toNonNegativeNumber(b.paid_amount_bdt)
      : status === 'paid'
        ? totalBdt
        : 0;
  if (totalBdt > 0 && paidAmount >= totalBdt) {
    paidAmount = totalBdt;
    status = 'paid';
  } else if (paidAmount > 0 && paidAmount < totalBdt) {
    status = 'partial';
  } else if (paidAmount === 0 && b.status === 'paid' && totalBdt > 0) {
    paidAmount = totalBdt;
  } else if (paidAmount === 0) {
    status = 'unpaid';
  }

  const now = new Date().toISOString();
  const dueDate = normalizeDateYmd(b.due_date);
  const paidDate = normalizeDateYmd(b.paid_date) || (status === 'paid' ? now.slice(0, 10) : '');

  const info = db
    .prepare(
      `INSERT INTO company_compliance_fees (
        company_id, fee_type, title, fiscal_year,
        govt_fee_bdt, professional_fee_bdt, penalty_bdt, total_bdt, paid_amount_bdt,
        status, due_date, paid_date, payment_method, challan_ref, receipt_no, notes,
        created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      companyId,
      feeType,
      title,
      fiscalYear,
      govtFee,
      profFee,
      penaltyFee,
      totalBdt,
      paidAmount,
      status,
      dueDate,
      paidDate,
      String(b.payment_method || '').trim(),
      String(b.challan_ref || '').trim(),
      String(b.receipt_no || '').trim(),
      String(b.notes || '').trim(),
      now,
      now
    );

  const feeId = Number(info.lastInsertRowid);
  logAudit(
    'compliance',
    'add_fee',
    'company',
    companyId,
    `Logged ${company.company_code} fee "${title}" — Total ৳${totalBdt.toLocaleString('en-BD')} (${status})`
  );
  scheduleDriveSnapshot('compliance_fee_added');
  res.status(201).json({ id: feeId, total_bdt: totalBdt, paid_amount_bdt: paidAmount, status });
});

app.put('/api/companies/:id/fees/:feeId', (req, res) => {
  const companyId = Number(req.params.id);
  const feeId = Number(req.params.feeId);
  const existing = db
    .prepare('SELECT * FROM company_compliance_fees WHERE id = ? AND company_id = ?')
    .get(feeId, companyId) as any;
  if (!existing) {
    res.status(404).json({ error: 'Fee entry not found.' });
    return;
  }

  const b = req.body || {};
  const govtFee = b.govt_fee_bdt !== undefined ? toNonNegativeNumber(b.govt_fee_bdt) : Number(existing.govt_fee_bdt || 0);
  const profFee =
    b.professional_fee_bdt !== undefined
      ? toNonNegativeNumber(b.professional_fee_bdt)
      : Number(existing.professional_fee_bdt || 0);
  const penaltyFee =
    b.penalty_bdt !== undefined ? toNonNegativeNumber(b.penalty_bdt) : Number(existing.penalty_bdt || 0);
  const totalBdt = Math.round((govtFee + profFee + penaltyFee) * 100) / 100;

  let status: 'paid' | 'partial' | 'unpaid' =
    b.status === 'paid' || b.status === 'partial' || b.status === 'unpaid' ? b.status : existing.status;
  let paidAmount =
    b.paid_amount_bdt !== undefined
      ? toNonNegativeNumber(b.paid_amount_bdt)
      : b.status === 'paid'
        ? totalBdt
        : b.status === 'unpaid'
          ? 0
          : Number(existing.paid_amount_bdt || 0);

  if (totalBdt > 0 && paidAmount >= totalBdt) {
    paidAmount = totalBdt;
    status = 'paid';
  } else if (paidAmount > 0 && paidAmount < totalBdt) {
    status = 'partial';
  } else if (paidAmount === 0 && b.status === 'paid' && totalBdt > 0) {
    paidAmount = totalBdt;
    status = 'paid';
  } else if (paidAmount === 0) {
    status = 'unpaid';
  }

  const now = new Date().toISOString();
  const nextPaidDate =
    b.paid_date !== undefined
      ? normalizeDateYmd(b.paid_date)
      : status === 'paid' && !existing.paid_date
        ? now.slice(0, 10)
        : existing.paid_date || '';

  db.prepare(
    `UPDATE company_compliance_fees SET
      fee_type = COALESCE(?, fee_type),
      title = COALESCE(?, title),
      fiscal_year = COALESCE(?, fiscal_year),
      govt_fee_bdt = ?,
      professional_fee_bdt = ?,
      penalty_bdt = ?,
      total_bdt = ?,
      paid_amount_bdt = ?,
      status = ?,
      due_date = COALESCE(?, due_date),
      paid_date = ?,
      payment_method = COALESCE(?, payment_method),
      challan_ref = COALESCE(?, challan_ref),
      receipt_no = COALESCE(?, receipt_no),
      notes = COALESCE(?, notes),
      updated_at = ?
     WHERE id = ? AND company_id = ?`
  ).run(
    b.fee_type !== undefined ? String(b.fee_type).trim() : null,
    b.title !== undefined && String(b.title).trim() ? String(b.title).trim() : null,
    b.fiscal_year !== undefined ? String(b.fiscal_year).trim() : null,
    govtFee,
    profFee,
    penaltyFee,
    totalBdt,
    paidAmount,
    status,
    b.due_date !== undefined ? normalizeDateYmd(b.due_date) : null,
    nextPaidDate,
    b.payment_method !== undefined ? String(b.payment_method).trim() : null,
    b.challan_ref !== undefined ? String(b.challan_ref).trim() : null,
    b.receipt_no !== undefined ? String(b.receipt_no).trim() : null,
    b.notes !== undefined ? String(b.notes).trim() : null,
    now,
    feeId,
    companyId
  );

  logAudit(
    'compliance',
    'update_fee',
    'company_compliance_fee',
    feeId,
    `Updated fee "${b.title || existing.title}" — Total ৳${totalBdt.toLocaleString('en-BD')} (${status})`
  );
  scheduleDriveSnapshot('compliance_fee_updated');
  res.json({ ok: true, total_bdt: totalBdt, paid_amount_bdt: paidAmount, status });
});

app.delete('/api/companies/:id/fees/:feeId', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const companyId = Number(req.params.id);
  const feeId = Number(req.params.feeId);
  const existing = db
    .prepare('SELECT title, total_bdt FROM company_compliance_fees WHERE id = ? AND company_id = ?')
    .get(feeId, companyId) as { title: string; total_bdt: number } | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Fee entry not found.' });
    return;
  }
  db.prepare('DELETE FROM company_compliance_fees WHERE id = ? AND company_id = ?').run(feeId, companyId);
  logAudit(
    'compliance',
    'delete_fee',
    'company_compliance_fee',
    feeId,
    `Deleted fee "${existing.title}" (৳${Number(existing.total_bdt || 0).toLocaleString('en-BD')})`
  );
  scheduleDriveSnapshot('compliance_fee_deleted');
  res.json({ ok: true });
});

// ---------- HOLIDAYS & DAY CLOSE ----------
app.post('/api/holidays', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const { holiday_date, title, title_bn, type } = req.body || {};
  if (!holiday_date || !title) {
    res.status(400).json({ error: 'Holiday date and title are required.' });
    return;
  }
  const now = new Date().toISOString();
  const info = db
    .prepare('INSERT INTO holidays (holiday_date, title, title_bn, type, created_at) VALUES (?, ?, ?, ?, ?)')
    .run(String(holiday_date).trim(), String(title).trim(), String(title_bn || '').trim(), type || 'custom', now);
  logAudit('day_close', 'add_holiday', 'holiday', Number(info.lastInsertRowid), `Added holiday ${holiday_date}: ${title}`);
  scheduleDriveSnapshot('holiday_added');
  res.status(201).json({ id: Number(info.lastInsertRowid) });
});

app.put('/api/holidays/:id', (req, res) => {
  const guard = verifyProtectedRequest(req);
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const id = Number(req.params.id);
  const { holiday_date, title, title_bn } = req.body || {};
  db.prepare('UPDATE holidays SET holiday_date = COALESCE(?, holiday_date), title = COALESCE(?, title), title_bn = COALESCE(?, title_bn) WHERE id = ?').run(
    holiday_date ?? null,
    title ?? null,
    title_bn ?? null,
    id
  );
  logAudit('day_close', 'edit_holiday', 'holiday', id, `Updated holiday #${id} (${holiday_date}: ${title})`);
  scheduleDriveSnapshot('holiday_updated');
  res.json({ ok: true });
});

app.delete('/api/holidays/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const id = Number(req.params.id);
  db.prepare('DELETE FROM holidays WHERE id = ?').run(id);
  logAudit('day_close', 'delete_holiday', 'holiday', id, `Deleted holiday #${id}`);
  scheduleDriveSnapshot('holiday_deleted');
  res.json({ ok: true });
});

app.get('/api/day-close/preview', (req, res) => {
  const closeDate = String(req.query.date || new Date().toISOString().slice(0, 10));
  res.json(computeDayClosePreview(closeDate));
});

app.post('/api/day-close/submit', (req, res) => {
  const { closeDate, customFormattedText, imageBase64 } = req.body || {};
  const targetDate = String(closeDate || new Date().toISOString().slice(0, 10));
  const preview = computeDayClosePreview(targetDate);
  const finalText = typeof customFormattedText === 'string' && customFormattedText.trim() ? customFormattedText.trim() : preview.formattedText;

  const settings = getSettings();
  let savedImageName = '';
  const textFileName = `Daily_Report_${targetDate}.txt`;
  const textPath = resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.dailyReports, textFileName));
  atomicWriteFile(textPath, finalText);

  if (typeof imageBase64 === 'string' && imageBase64.startsWith('data:image/png;base64,')) {
    savedImageName = `Daily_Report_${targetDate}.png`;
    const imgBuf = Buffer.from(imageBase64.replace('data:image/png;base64,', ''), 'base64');
    const imgPath = resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.dailyReports, savedImageName));
    atomicWriteFile(imgPath, imgBuf);
  }

  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO day_close_logs (close_date, next_working_date, completed_items_json, partial_items_json, tomorrow_plan_json, formatted_text, image_filename, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      targetDate,
      preview.nextWorkingDate,
      JSON.stringify(preview.completedItems),
      JSON.stringify(preview.partialItems),
      JSON.stringify(preview.tomorrowPlanLines),
      finalText,
      savedImageName,
      now
    );

  logAudit('day_close', 'submit_day_close', 'day_close', Number(info.lastInsertRowid), `Closed day ${targetDate} -> Next working day ${preview.nextWorkingDate}`);
  scheduleDriveSnapshot('day_closed');
  res.status(201).json({ id: Number(info.lastInsertRowid), nextWorkingDate: preview.nextWorkingDate, formattedText: finalText });
});

// ---------- SMART DOCUMENT MANAGER & PDF OPTIMIZER ----------
app.post('/api/documents/analyze', upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file provided.' });
    return;
  }
  const rawColorMode = String(req.body?.color_mode || 'original');
  const colorMode: PdfColorMode = ['original', 'clean_gray', 'ink_only_bw'].includes(rawColorMode)
    ? (rawColorMode as PdfColorMode)
    : 'original';
  const analysis = await analyzeUploadedFile(req.file.buffer, req.file.mimetype, req.file.originalname, colorMode);
  res.json(analysis);
});

app.post('/api/documents/upload', upload.single('file'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'No file uploaded.' });
    return;
  }

  const {
    entity_type = 'general',
    entity_id = '0',
    site_id = '',
    doc_category = 'general',
    document_name = '',
    doc_name_bn = '',
    valid_until_year = '',
    valid_until_date = '',
    doc_date = new Date().toISOString().slice(0, 10),
    paper_target = 'A4',
    optimization_mode = 'print_safe_crisp',
    color_mode = 'original',
    convert_image_to_pdf = 'false',
    replace_duplicate = 'false',
    password = '',
    notes = '',
    stage_key = '',
  } = req.body || {};

  const numEntityId = Number(entity_id) || 0;
  const { docIdentifier, relFolder } = getEntityFolder(String(entity_type), numEntityId);
  const rawDocName = String(document_name || req.file.originalname.replace(/\.[^.]+$/, '')).trim();
  const cleanDocNameBn = String(doc_name_bn || '').trim();
  const cleanValidYear = String(valid_until_year || '')
    .replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)))
    .replace(/[^\d]/g, '')
    .slice(0, 4);
  const cleanValidDate = normalizeDateYmd(valid_until_date);

  const paperTarget: PaperTarget = ['A4', 'Legal', 'Original'].includes(paper_target) ? paper_target : 'A4';
  const optMode: Exclude<OptimizationMode, 'none_fallback'> = [
    'print_safe_crisp',
    'balanced_compact',
    'high_compression',
  ].includes(optimization_mode)
    ? optimization_mode
    : 'print_safe_crisp';
  const colorMode: PdfColorMode = ['original', 'clean_gray', 'ink_only_bw'].includes(String(color_mode))
    ? (String(color_mode) as PdfColorMode)
    : 'original';

  const optResult = await optimizeDocumentBuffer(
    req.file.buffer,
    req.file.mimetype,
    req.file.originalname,
    paperTarget,
    optMode,
    convert_image_to_pdf === 'true',
    colorMode
  );

  // Filenames ALWAYS use English ASCII segments + optional validity year so old & new years sit cleanly side by side
  const safeDocPart = sanitizeFolderSegment(rawDocName, 60);
  const safeDate = formatDateFileDmy(String(doc_date));
  const yearSeg = cleanValidYear.length === 4 ? `_${cleanValidYear}` : '';
  let formattedFilename = `${safeDocPart}_${docIdentifier}${yearSeg}_${safeDate}${optResult.finalExtension}`;

  // Duplicate check
  const existingDup = db
    .prepare('SELECT id, relative_path FROM documents WHERE entity_type = ? AND entity_id = ? AND formatted_filename = ?')
    .get(String(entity_type), numEntityId, formattedFilename) as { id: number; relative_path: string } | undefined;

  if (existingDup) {
    if (replace_duplicate === 'true') {
      if (!verifyMasterPassword(String(password))) {
        res.status(401).json({ error: 'Master password verification required to override/replace an existing duplicate file.' });
        return;
      }
      db.prepare('DELETE FROM documents WHERE id = ?').run(existingDup.id);
    } else {
      formattedFilename = `${safeDocPart}_${docIdentifier}${yearSeg}_${safeDate}_${Date.now().toString().slice(-4)}${optResult.finalExtension}`;
    }
  }

  // Auto-archive strictly older validity-year documents of the same category (NEVER delete old versions!)
  let archivedCount = 0;
  if (cleanValidYear.length === 4 && numEntityId > 0) {
    const newYrNum = Number(cleanValidYear);
    const oldDocs = db
      .prepare(
        `SELECT id, valid_until_year FROM documents
         WHERE entity_type = ? AND entity_id = ? AND LOWER(TRIM(doc_category)) = LOWER(TRIM(?))
           AND is_archived = 0 AND valid_until_year != ''`
      )
      .all(String(entity_type), numEntityId, String(doc_category)) as Array<{ id: number; valid_until_year: string }>;
    const archiveStmt = db.prepare('UPDATE documents SET is_archived = 1 WHERE id = ?');
    for (const old of oldDocs) {
      const oldYrNum = Number(String(old.valid_until_year).replace(/[^\d]/g, '').slice(0, 4));
      if (oldYrNum > 0 && oldYrNum < newYrNum) {
        archiveStmt.run(old.id);
        archivedCount++;
      }
    }
  }

  const settings = getSettings();
  const relPath = path.join(relFolder, formattedFilename);
  const fullPath = resolveSafeWorkspacePath(settings.workspaceDir, relPath);
  atomicWriteFile(fullPath, optResult.buffer);

  const now = new Date().toISOString();
  const info = db
    .prepare(
      `INSERT INTO documents (
        entity_type, entity_id, site_id, doc_category, stage_key, raw_name, doc_name_bn, valid_until_year, valid_until_date, is_archived,
        formatted_filename, relative_path, mime_type, original_size_bytes, optimized_size_bytes, paper_target, optimization_mode, fallback_used, notes, uploaded_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      String(entity_type),
      numEntityId,
      site_id ? Number(site_id) : null,
      String(doc_category),
      String(stage_key || '').trim(),
      rawDocName,
      cleanDocNameBn,
      cleanValidYear.length === 4 ? cleanValidYear : '',
      cleanValidDate,
      formattedFilename,
      relPath,
      optResult.finalMimeType,
      optResult.originalSizeBytes,
      optResult.optimizedSizeBytes,
      optResult.paperTarget,
      optResult.mode,
      optResult.fallbackUsed ? 1 : 0,
      String(notes || optResult.note).trim(),
      now
    );

  const docId = Number(info.lastInsertRowid);
  const docScope = (['project', 'court_case', 'company', 'instant', 'general'].includes(String(entity_type))
    ? String(entity_type)
    : 'general') as 'project' | 'court_case' | 'company' | 'instant' | 'general';
  saveDocumentSuggestion('doc_name', rawDocName, docScope);
  saveDocumentSuggestion('doc_category', String(doc_category).trim(), docScope);
  logAudit(
    'document',
    'upload_and_optimize',
    'document',
    docId,
    `Uploaded ${formattedFilename}${cleanValidYear ? ` (Valid until ${cleanValidYear})` : ''}${archivedCount > 0 ? ` — auto-archived ${archivedCount} older doc(s)` : ''}`,
    {
      originalSizeBytes: optResult.originalSizeBytes,
      optimizedSizeBytes: optResult.optimizedSizeBytes,
      paperTarget: optResult.paperTarget,
      mode: optResult.mode,
      fallbackUsed: optResult.fallbackUsed,
      validUntilYear: cleanValidYear,
      archivedOlderCount: archivedCount,
      duplicateDetected: Boolean(existingDup),
    }
  );
  scheduleDriveSnapshot('document_uploaded');

  res.status(201).json({
    id: docId,
    formattedFilename,
    relativePath: relPath,
    originalSizeBytes: optResult.originalSizeBytes,
    optimizedSizeBytes: optResult.optimizedSizeBytes,
    paperTarget: optResult.paperTarget,
    mode: optResult.mode,
    fallbackUsed: optResult.fallbackUsed,
    note: optResult.note,
    validUntilYear: cleanValidYear,
    archivedOlderCount: archivedCount,
    duplicateRenamed: Boolean(existingDup) && replace_duplicate !== 'true',
  });
});

app.patch('/api/documents/:id/archive', (req, res) => {
  const docId = Number(req.params.id);
  const existing = db.prepare('SELECT id, formatted_filename, is_archived FROM documents WHERE id = ?').get(docId) as
    | { id: number; formatted_filename: string; is_archived: number }
    | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const nextArchived = req.body?.is_archived ? 1 : 0;
  db.prepare('UPDATE documents SET is_archived = ? WHERE id = ?').run(nextArchived, docId);
  logAudit(
    'document',
    nextArchived ? 'archive_doc' : 'restore_doc',
    'document',
    docId,
    `${nextArchived ? 'Archived' : 'Restored'} document ${existing.formatted_filename}`
  );
  scheduleDriveSnapshot('document_archive_toggled');
  res.json({ ok: true, is_archived: nextArchived });
});

app.post('/api/documents/:id/move-copy', (req, res) => {
  const docId = Number(req.params.id);
  const { action, target_entity_type, target_entity_id } = req.body || {};
  const isMove = action === 'move';
  if (isMove) {
    const guard = verifyProtectedRequest(req);
    if (!guard.authorized) {
      res.status(401).json({ error: guard.error });
      return;
    }
  }

  const doc = db.prepare('SELECT * FROM documents WHERE id = ?').get(docId) as
    | {
        id: number;
        entity_type: string;
        entity_id: number;
        doc_category: string;
        raw_name: string;
        formatted_filename: string;
        relative_path: string;
        mime_type: string;
        original_size_bytes: number;
        optimized_size_bytes: number;
        paper_target: string;
        optimization_mode: string;
        fallback_used: number;
        notes: string;
      }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }

  const settings = getSettings();
  const srcPath = resolveSafeWorkspacePath(settings.workspaceDir, doc.relative_path);
  if (!fs.existsSync(srcPath)) {
    res.status(404).json({ error: 'Source file missing in workspace directory.' });
    return;
  }

  const targetNumId = Number(target_entity_id) || 0;
  const { docIdentifier, relFolder } = getEntityFolder(String(target_entity_type || 'general'), targetNumId);
  const extMatch = doc.formatted_filename.match(/\.[a-zA-Z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '';
  const newFilename = `${sanitizeFolderSegment(doc.raw_name, 60)}_${docIdentifier}_${formatDateFileDmy(new Date().toISOString().slice(0, 10))}${ext}`;
  const destRel = path.join(relFolder, newFilename);
  const destPath = resolveSafeWorkspacePath(settings.workspaceDir, destRel);

  const fileBuf = fs.readFileSync(srcPath);
  atomicWriteFile(destPath, fileBuf);

  if (isMove) {
    if (srcPath !== destPath && fs.existsSync(srcPath)) fs.unlinkSync(srcPath);
    db.prepare('UPDATE documents SET entity_type = ?, entity_id = ?, formatted_filename = ?, relative_path = ? WHERE id = ?').run(
      String(target_entity_type),
      targetNumId,
      newFilename,
      destRel,
      docId
    );
    logAudit('document', 'move', 'document', docId, `Moved ${doc.formatted_filename} -> ${destRel}`);
    scheduleDriveSnapshot('document_moved');
    res.json({ ok: true, id: docId });
  } else {
    const info = db
      .prepare(
        `INSERT INTO documents (
          entity_type, entity_id, site_id, doc_category, raw_name, formatted_filename, relative_path,
          mime_type, original_size_bytes, optimized_size_bytes, paper_target, optimization_mode, fallback_used, notes, uploaded_at
        ) VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        String(target_entity_type),
        targetNumId,
        doc.doc_category,
        doc.raw_name,
        newFilename,
        destRel,
        doc.mime_type,
        doc.original_size_bytes,
        doc.optimized_size_bytes,
        doc.paper_target,
        doc.optimization_mode,
        doc.fallback_used,
        doc.notes,
        new Date().toISOString()
      );
    logAudit('document', 'copy', 'document', Number(info.lastInsertRowid), `Copied ${doc.formatted_filename} -> ${destRel}`);
    scheduleDriveSnapshot('document_copied');
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
  }
});

app.get('/api/documents/:id/download', (req, res) => {
  const docId = Number(req.params.id);
  const doc = db.prepare('SELECT formatted_filename, relative_path, mime_type FROM documents WHERE id = ?').get(docId) as
    | { formatted_filename: string; relative_path: string; mime_type: string }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const settings = getSettings();
  const fullPath = resolveSafeWorkspacePath(settings.workspaceDir, doc.relative_path);
  if (!fs.existsSync(fullPath)) {
    res.status(404).json({ error: 'File not found on disk.' });
    return;
  }
  res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(doc.formatted_filename)}"`);
  fs.createReadStream(fullPath).pipe(res);
});

app.delete('/api/documents/:id', (req, res) => {
  const guard = verifyProtectedRequest(req, { requireFreshPassword: true });
  if (!guard.authorized) {
    res.status(401).json({ error: guard.error });
    return;
  }
  const docId = Number(req.params.id);
  const doc = db.prepare('SELECT formatted_filename, relative_path FROM documents WHERE id = ?').get(docId) as
    | { formatted_filename: string; relative_path: string }
    | undefined;
  if (!doc) {
    res.status(404).json({ error: 'Document not found.' });
    return;
  }
  const settings = getSettings();
  try {
    const fullPath = resolveSafeWorkspacePath(settings.workspaceDir, doc.relative_path);
    if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath);
  } catch {
    // Continue DB cleanup even if file was manually removed from Drive
  }
  db.prepare('DELETE FROM documents WHERE id = ?').run(docId);
  logAudit('document', 'delete', 'document', docId, `Deleted document ${doc.formatted_filename}`);
  scheduleDriveSnapshot('document_deleted');
  res.json({ ok: true });
});

// ---------- AUTO WORD (.DOCX) & PDF REPORTS ----------
app.get('/api/reports/project/:id/:format', async (req, res) => {
  const projectId = Number(req.params.id);
  const format = req.params.format === 'docx' ? 'docx' : 'pdf';
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const tasks = db
    .prepare(
      `SELECT pt.*, ps.site_name FROM project_tasks pt
       LEFT JOIN project_sites ps ON ps.id = pt.site_id
       WHERE pt.project_id = ? ORDER BY pt.sequence_order ASC, pt.id ASC`
    )
    .all(projectId) as any[];
  const progressLogs = db
    .prepare(
      `SELECT tpl.*, pt.title as task_title FROM task_progress_logs tpl
       JOIN project_tasks pt ON pt.id = tpl.task_id
       WHERE tpl.project_id = ? ORDER BY tpl.log_date DESC, tpl.id DESC`
    )
    .all(projectId) as any[];

  const payload = { project, sites, tasks, progressLogs };
  const buf = format === 'docx' ? await generateProjectDocxReport(payload) : await generateProjectPdfReport(payload);
  const projShort = sanitizeFolderSegment(
    (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
    24
  );
  const filename = `${projShort}_Project_Report_${formatDateFileDmy(new Date().toISOString().slice(0, 10))}.${format}`;

  // Save clean copy in Google Drive synced folder 04_Generated_Reports/
  const settings = getSettings();
  const reportPath = resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.reports, filename));
  atomicWriteFile(reportPath, buf);

  logAudit('document', `generate_${format}_report`, 'project', projectId, `Generated ${format.toUpperCase()} report: ${filename}`);

  res.setHeader(
    'Content-Type',
    format === 'docx'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

// ---------- SOLAR NET METERING POLICY & ONLINE AUTO-AMENDMENT CHECK ----------
app.get('/api/solar-policy', (_req, res) => {
  res.json({ policy: getActiveSolarPolicy() });
});

app.put('/api/solar-policy', (req, res) => {
  try {
    const updated = updateSolarPolicyManual(req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Active policy record not found.' });
      return;
    }
    logAudit('system', 'update_solar_policy', 'settings', 1, `Updated Net Metering policy (${updated.version}), auto-check=${updated.auto_check_enabled}`);
    res.json({ ok: true, policy: updated });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update solar policy.' });
  }
});

app.post('/api/solar-policy/check-online', async (_req, res) => {
  try {
    const result = await checkAndUpdateSolarPolicyOnline({ force: true });
    if (result.updated) {
      logAudit('system', 'auto_update_solar_policy', 'settings', 1, `Auto-updated Net Metering policy: ${result.message}`);
    }
    res.json(result);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Online policy check failed.' });
  }
});

app.get('/api/reports/solar/:id/boq-xlsx', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];

    const buf = await generateSolarBoqExcel({
      project,
      sites,
      buildings,
      progressRows,
      policyRule: getActiveSolarPolicy(),
    });
    const projShort = sanitizeFolderSegment(
      (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
      24
    );
    const filename = `${projShort}_Auto_BOQ.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate Solar BOQ Excel.' });
  }
});

app.get('/api/reports/solar/:id/bundle-zip', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];

    const policyRule = getActiveSolarPolicy();
    const summaryForDraft = aggregateSolarProject(
      sites,
      buildings,
      progressRows,
      project.solar_assumptions_json,
      project.solar_type
    );
    const reportDraft = loadSolarReportDraftForRender(projectId, project, summaryForDraft, policyRule);
    const payload = { project, sites, buildings, progressRows, policyRule, reportDraft };
    const projShort = sanitizeFolderSegment(
      (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
      24
    );
    const stamp = formatDateFileDmy(new Date().toISOString().slice(0, 10));
    const entries: ZipEntry[] = [];

    const [feasPdf, feasDocx, feasXlsx, boqXlsx, templateXlsx] = await Promise.all([
      generateSolarFeasibilityPdf(payload),
      generateSolarFeasibilityDocx(payload),
      generateSolarExcelWorkbook(payload),
      generateSolarBoqExcel(payload),
      generateSolarImportTemplateExcel(project.title, { sites, buildings }),
    ]);
    entries.push(
      { name: `01_Feasibility/${projShort}_Feasibility_Report_${stamp}.pdf`, data: feasPdf },
      { name: `01_Feasibility/${projShort}_Feasibility_Report_${stamp}.docx`, data: feasDocx },
      { name: `01_Feasibility/${projShort}_Project_Summary_${stamp}.xlsx`, data: feasXlsx },
      { name: `02_BOQ_and_Templates/${projShort}_Auto_BOQ_${stamp}.xlsx`, data: boqXlsx },
      { name: `02_BOQ_and_Templates/${projShort}_Survey_Entry_Template.xlsx`, data: templateXlsx }
    );

    if (sites.length > 0) {
      try {
        const allSitesPdf = await generateSolarSiteFormPdf(payload);
        entries.push({ name: `03_Site_Forms/${projShort}_All_Site_Forms.pdf`, data: allSitesPdf });
      } catch {
        // skip if site forms cannot be generated
      }
      for (const s of sites.slice(0, 20)) {
        const hasB = buildings.some((b) => b.site_id === s.id);
        if (!hasB) continue;
        try {
          const siteSurveysPdf = await generateSolarSiteAllSurveysPdf(payload, s.id);
          const sSlug = sanitizeFolderSegment(s.site_name || s.site_code || `Site_${s.id}`, 28);
          entries.push({ name: `03_Site_Forms/${sSlug}_All_Survey_Forms.pdf`, data: siteSurveysPdf });
        } catch {
          // skip failing site survey book
        }
      }
    }

    const cappedBuildings = buildings.slice(0, 40);
    for (const b of cappedBuildings) {
      try {
        const bPdf = await generateSolarBuildingSurveyPdf(payload, b.id);
        const bSlug = sanitizeFolderSegment(b.building_name || b.building_code || `Building_${b.id}`, 28);
        entries.push({ name: `04_Building_Surveys/${bSlug}_Survey_Form.pdf`, data: bPdf });
      } catch {
        // skip individual failing building PDF cleanly
      }
    }

    const settings = getSettings();
    const linkedDocs = db
      .prepare(
        `SELECT formatted_filename, relative_path
         FROM documents
         WHERE entity_type = 'project' AND entity_id = ? AND is_archived = 0
         ORDER BY id DESC LIMIT 30`
      )
      .all(projectId) as Array<{ formatted_filename: string; relative_path: string }>;
    let includedDocs = 0;
    for (const d of linkedDocs) {
      if (!d.relative_path) continue;
      try {
        const abs = resolveSafeWorkspacePath(settings.workspaceDir, d.relative_path);
        if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
          const safeFile = sanitizeFolderSegment(path.parse(d.formatted_filename || path.basename(abs)).name, 48) + path.extname(abs);
          entries.push({ name: `05_Linked_Documents/${safeFile}`, data: fs.readFileSync(abs) });
          includedDocs++;
        }
      } catch {
        // ignore missing or out-of-workspace files
      }
    }

    const readmeLines = [
      `SOLAR PROJECT COMPLETE REPORT BUNDLE`,
      `====================================`,
      `Project: ${project.title} (${project.project_code})`,
      `Client: ${project.client_name || '-'}`,
      `Generated: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`,
      `Software: Office Management`,
      ``,
      `Bundle Contents:`,
      `  01_Feasibility/        - Technical Feasibility Report (PDF + Word .docx + Excel Summary)`,
      `  02_BOQ_and_Templates/  - Auto-Generated Solar PV BOQ (.xlsx) + Round-Trip Survey Template`,
      `  03_Site_Forms/         - Consolidated Site Progress & Maintenance Record PDF`,
      `  04_Building_Surveys/   - Individual Building Survey Forms (${cappedBuildings.length} of ${buildings.length} building(s))`,
      `  05_Linked_Documents/   - Uploaded Project Attachments (${includedDocs} file(s))`,
    ];
    entries.push({ name: 'README.txt', data: Buffer.from(readmeLines.join('\r\n'), 'utf8') });

    const zipBuf = buildZipBuffer(entries, `Office Management | ${project.title} Solar Bundle`);
    const filename = `${projShort}_Solar_Bundle_${stamp}.zip`;
    logAudit('document', 'generate_solar_zip_bundle', 'project', projectId, `Generated Solar ZIP Bundle (${entries.length} files): ${filename}`);
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(zipBuf);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build Solar ZIP bundle.' });
  }
});

app.get('/api/reports/solar/:id/template-xlsx', async (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const buf = await generateSolarImportTemplateExcel(project.title, { sites, buildings });
  const projShort = sanitizeFolderSegment(
    (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
    24
  );
  const filename = `${projShort}_Solar_Survey_Template.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

// =========================================================================
// PRE-SURVEY / GOOGLE EARTH DESK FEASIBILITY (SEPARATE FROM PHYSICAL SURVEY)
// =========================================================================
function hasVerifiedPpaOrWorkOrder(
  projectId: number,
  candidate?: { ppa_ref?: string; work_order_ref?: string; ppa_date?: string; stages?: Array<{ key?: string; label?: string; status?: string }> }
): boolean {
  const gRow = db
    .prepare('SELECT ppa_ref, work_order_ref, ppa_date, custom_stages_json FROM solar_desk_gate WHERE project_id = ?')
    .get(projectId) as { ppa_ref?: string; work_order_ref?: string; ppa_date?: string; custom_stages_json?: string } | undefined;
  const ppaRef = String(candidate?.ppa_ref ?? gRow?.ppa_ref ?? '').trim();
  const woRef = String(candidate?.work_order_ref ?? gRow?.work_order_ref ?? '').trim();
  const ppaDate = String(candidate?.ppa_date ?? gRow?.ppa_date ?? '').trim();
  if (ppaRef || woRef || ppaDate) return true;

  const stageList = candidate?.stages || parseDeskProjectStages(gRow?.custom_stages_json);
  if (
    stageList.some(
      (st) =>
        (st.key === 'ppa_signed' || /\b(ppa|work\s*order|wo)\b/i.test(st.label || '')) &&
        st.status === 'Completed & Approved'
    )
  ) {
    return true;
  }

  const docRow = db
    .prepare(
      `SELECT COUNT(*) AS c FROM documents
       WHERE entity_type = 'project' AND entity_id = ? AND is_archived = 0
         AND (LOWER(doc_category) LIKE '%ppa%' OR LOWER(doc_category) LIKE '%work order%' OR LOWER(raw_name) LIKE '%ppa%' OR LOWER(raw_name) LIKE '%work order%')`
    )
    .get(projectId) as { c: number } | undefined;
  return Number(docRow?.c || 0) > 0;
}

function getProjectDocSyncFlags(projectId: number): { hasMouDoc: boolean; hasPpaDoc: boolean; hasFeasibilityDoc: boolean } {
  const docs = db
    .prepare(`SELECT doc_category, raw_name, formatted_filename FROM documents WHERE entity_type = 'project' AND entity_id = ? AND is_archived = 0`)
    .all(projectId) as Array<{ doc_category?: string; raw_name?: string; formatted_filename?: string }>;
  let hasMouDoc = false;
  let hasPpaDoc = false;
  let hasFeasibilityDoc = false;
  for (const d of docs) {
    const txt = `${d.doc_category || ''} ${d.raw_name || ''} ${d.formatted_filename || ''}`;
    if (/\bmou\b|memorandum/i.test(txt)) hasMouDoc = true;
    if (/\bppa\b|work\s*order|contract|\bpo\b/i.test(txt)) hasPpaDoc = true;
    if (/feasib|initial\s*study|desk\s*study|assessment/i.test(txt)) hasFeasibilityDoc = true;
  }
  return { hasMouDoc, hasPpaDoc, hasFeasibilityDoc };
}

function parseTracksJson(raw: unknown): Partial<Record<SolarTrackKey, Partial<TrackGateState>>> {
  if (typeof raw !== 'string' || !raw.trim()) return {};
  try {
    const obj = JSON.parse(raw);
    return obj && typeof obj === 'object' ? obj : {};
  } catch {
    return {};
  }
}

function getProjectStageDocCounts(projectId: number): Map<string, number> {
  const docs = db
    .prepare(`SELECT stage_key, doc_category, raw_name, formatted_filename FROM documents WHERE entity_type = 'project' AND entity_id = ? AND is_archived = 0`)
    .all(projectId) as Array<{ stage_key?: string; doc_category?: string; raw_name?: string; formatted_filename?: string }>;
  const map = new Map<string, number>();
  const bump = (k: string) => map.set(k, (map.get(k) || 0) + 1);
  for (const d of docs) {
    if (d.stage_key && d.stage_key.trim()) bump(d.stage_key.trim());
    const txt = `${d.doc_category || ''} ${d.raw_name || ''} ${d.formatted_filename || ''}`;
    if (/\bmou\b|memorandum/i.test(txt)) bump('mou_signed');
    if (/feasib|initial\s*study|desk\s*study|assessment/i.test(txt)) bump('initial_study_feasibility');
    if (/\bppa\b/i.test(txt)) bump('ppa_signed');
    if (/work\s*order|\bwo\b|\bpo\b|contract/i.test(txt)) bump('work_order');
    if (/quotat|price|proposal/i.test(txt)) bump('survey_boq_quotation');
    if (/survey|boq|sld|layout|design/i.test(txt)) {
      bump('survey_boq_design');
      bump('survey_boq_quotation');
    }
    if (/handover|cod|warranty|commission|payment|invoice/i.test(txt)) bump('execution');
  }
  return map;
}

function buildTrackState(
  projectId: number,
  track: SolarTrackKey,
  stored: Partial<TrackGateState> | undefined,
  legacyRow: Record<string, any> | undefined,
  isPrimaryLegacy: boolean,
  stageDocCounts: Map<string, number>
): TrackGateState {
  const capexIncludePresteps =
    track === 'CAPEX'
      ? Number(stored?.capex_include_presteps ?? (isPrimaryLegacy ? legacyRow?.capex_include_presteps : 0) ?? 0) === 1
        ? 1
        : 0
      : 0;
  const fallbackStagesRaw =
    Array.isArray(stored?.stages) && stored.stages.length > 0
      ? JSON.stringify(stored.stages)
      : isPrimaryLegacy && legacyRow?.custom_stages_json && legacyRow.custom_stages_json !== '[]'
        ? legacyRow.custom_stages_json
        : JSON.stringify(defaultTrackStages(track, capexIncludePresteps === 1));
  const rawStages = parseDeskProjectStages(fallbackStagesRaw, undefined, track, capexIncludePresteps === 1);
  const stages = rawStages.map((st) => {
    const cnt = stageDocCounts.get(st.key) || 0;
    const withDoc = cnt > 0 && !st.doc_attached ? { ...st, doc_attached: true } : st;
    if (track === 'OPEX' && withDoc.key === 'work_order') {
      return { ...withDoc, is_optional: true };
    }
    return withDoc;
  });

  const mouRef = String(stored?.mou_ref ?? (isPrimaryLegacy ? legacyRow?.mou_ref : '') ?? '').trim();
  const mouDate = String(stored?.mou_date ?? (isPrimaryLegacy ? legacyRow?.mou_date : '') ?? '').trim();
  const ppaRef = String(stored?.ppa_ref ?? (isPrimaryLegacy ? legacyRow?.ppa_ref : '') ?? '').trim();
  const ppaDate = String(stored?.ppa_date ?? (isPrimaryLegacy ? legacyRow?.ppa_date : '') ?? '').trim();
  const woTogether = Number(stored?.wo_together_with_ppa ?? (isPrimaryLegacy ? legacyRow?.wo_together_with_ppa : 0) ?? 0) === 1 ? 1 : 0;
  const workOrderRef = String(stored?.work_order_ref ?? (isPrimaryLegacy ? legacyRow?.work_order_ref : '') ?? '').trim();
  const workOrderDate = String(stored?.work_order_date ?? (woTogether && ppaDate ? ppaDate : '') ?? '').trim();
  const ppaBatches: PpaBatch[] =
    track === 'OPEX'
      ? parsePpaBatches(
          Array.isArray(stored?.ppa_batches)
            ? stored?.ppa_batches
            : isPrimaryLegacy
              ? legacyRow?.ppa_batches_json
              : []
        )
      : [];
  const hasSignedBatch = ppaBatches.some(
    (bt) => Boolean(bt.ppa_ref || bt.ppa_date || bt.site_names.length > 0)
  );
  const ppaVerified =
    track === 'CAPEX'
      ? false
      : Boolean(
          ppaRef ||
            ppaDate ||
            hasSignedBatch ||
            (stageDocCounts.get('ppa_signed') || 0) > 0 ||
            stages.some((st) => st.key === 'ppa_signed' && st.status === 'Completed & Approved')
        );
  const woVerified = Boolean(
    workOrderRef ||
      workOrderDate ||
      (woTogether && ppaVerified) ||
      (stageDocCounts.get('work_order') || 0) > 0 ||
      stages.some((st) => st.key === 'work_order' && st.status === 'Completed & Approved')
  );
  const executionAllowed = track === 'CAPEX' ? woVerified : ppaVerified;

  const activeStage =
    stages.find((st) => st.status === 'In Progress' || st.status === 'Submitted / Review')?.label ||
    stages.find((st) => st.status === 'Not Started')?.label ||
    stages[stages.length - 1]?.label ||
    defaultTrackStages(track, capexIncludePresteps === 1)[0].label;

  return {
    stage: activeStage,
    mou_date: mouDate,
    mou_ref: mouRef,
    ppa_date: ppaDate,
    ppa_ref: ppaRef,
    ppa_tenure_years:
      stored?.ppa_tenure_years !== undefined
        ? stored.ppa_tenure_years
        : isPrimaryLegacy && legacyRow?.ppa_tenure_years
          ? Number(legacyRow.ppa_tenure_years)
          : track === 'OPEX'
            ? 20
            : null,
    ppa_tariff_bdt:
      stored?.ppa_tariff_bdt !== undefined
        ? stored.ppa_tariff_bdt
        : isPrimaryLegacy && legacyRow?.ppa_tariff_bdt !== null && legacyRow?.ppa_tariff_bdt !== undefined
          ? Number(legacyRow.ppa_tariff_bdt)
          : null,
    wo_together_with_ppa: woTogether,
    work_order_ref: workOrderRef,
    work_order_date: workOrderDate,
    capex_include_presteps: capexIncludePresteps,
    quotation_ref: String(stored?.quotation_ref ?? (isPrimaryLegacy ? legacyRow?.quotation_ref : '') ?? '').trim(),
    quotation_date: String(stored?.quotation_date ?? (isPrimaryLegacy ? legacyRow?.quotation_date : '') ?? '').trim(),
    quotation_amount_bdt:
      stored?.quotation_amount_bdt !== undefined
        ? stored.quotation_amount_bdt
        : isPrimaryLegacy && legacyRow?.quotation_amount_bdt !== null && legacyRow?.quotation_amount_bdt !== undefined
          ? Number(legacyRow.quotation_amount_bdt)
          : null,
    cod_or_handover_date: String(stored?.cod_or_handover_date ?? (isPrimaryLegacy ? legacyRow?.cod_or_handover_date : '') ?? '').trim(),
    payment_status: String(stored?.payment_status ?? (isPrimaryLegacy ? legacyRow?.payment_status : '') ?? '').trim(),
    payment_received_date: String(stored?.payment_received_date ?? (isPrimaryLegacy ? legacyRow?.payment_received_date : '') ?? '').trim(),
    payment_received_bdt:
      stored?.payment_received_bdt !== undefined
        ? stored.payment_received_bdt
        : isPrimaryLegacy && legacyRow?.payment_received_bdt !== null && legacyRow?.payment_received_bdt !== undefined
          ? Number(legacyRow.payment_received_bdt)
          : null,
    sample_mou_note: String(stored?.sample_mou_note ?? (isPrimaryLegacy ? legacyRow?.sample_mou_note : '') ?? '').trim(),
    internal_notes: String(stored?.internal_notes ?? (isPrimaryLegacy ? legacyRow?.internal_notes : '') ?? '').trim(),
    initial_study_closed: Number(stored?.initial_study_closed ?? (isPrimaryLegacy ? legacyRow?.initial_study_closed : 0) ?? 0) === 1 ? 1 : 0,
    initial_closed_at: String(stored?.initial_closed_at ?? (isPrimaryLegacy ? legacyRow?.initial_closed_at : '') ?? '').trim(),
    ppaVerified,
    woVerified,
    executionAllowed,
    ppa_batches: ppaBatches,
    stages,
  };
}

function autoSyncDeskRowToSurvey(projectId: number, rowId: number): { synced: boolean; siteId?: number; buildingId?: number } {
  const row = db
    .prepare('SELECT * FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?')
    .get(rowId, projectId) as Record<string, any> | undefined;
  if (!row || Number(row.is_excluded) === 1) return { synced: false };

  const aRow = db.prepare('SELECT * FROM solar_desk_assumptions WHERE project_id = ?').get(projectId) as Record<string, any> | undefined;
  const assumptions = normalizeDeskAssumptions(aRow || DEFAULT_DESK_ASSUMPTIONS);
  const now = new Date().toISOString();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const isPhysical = Number(row.physical_visit_done) === 1 || row.visit_mode === 'physical';
  const usableArea = Math.round(Number(row.roof_area_sqft || 0) * (assumptions.usable_pct / 100) * 100) / 100;

  let siteId = row.promoted_site_id ? Number(row.promoted_site_id) : 0;
  if (siteId && !db.prepare('SELECT id FROM project_sites WHERE id = ? AND project_id = ?').get(siteId, projectId)) {
    siteId = 0;
  }
  if (!siteId) {
    const existingSites = db
      .prepare('SELECT id, site_name FROM project_sites WHERE project_id = ?')
      .all(projectId) as Array<{ id: number; site_name: string }>;
    const matchedSite = existingSites.find((s) => norm(s.site_name) === norm(String(row.site_name || '')));
    if (matchedSite) {
      siteId = matchedSite.id;
    } else {
      const sCode = `S-${String(existingSites.length + 1).padStart(2, '0')}`;
      const info = db
        .prepare(
          `INSERT INTO project_sites (project_id, site_code, site_name, division, district, created_at)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(projectId, sCode, String(row.site_name || `Site ${existingSites.length + 1}`).trim(), String(row.division || '').trim(), String(row.district || '').trim(), now);
      siteId = Number(info.lastInsertRowid);
    }
  }

  let bId = row.promoted_building_id ? Number(row.promoted_building_id) : 0;
  if (bId && !db.prepare('SELECT id FROM solar_buildings WHERE id = ? AND project_id = ?').get(bId, projectId)) {
    bId = 0;
  }
  const bLabel = String(row.building_name || '').trim() || String(row.site_name || 'Site Total').trim();
  const blocksJson = JSON.stringify([
    {
      id: `desk_z1_${row.id}`,
      label: isPhysical ? 'Zone 1 (Initial Physical Visit)' : 'Zone 1 (Initial Site Study)',
      ns_ft: null,
      ew_ft: null,
      area_sqft: usableArea,
      manual_override: true,
    },
  ]);

  if (!bId) {
    const bCount = ((db.prepare('SELECT COUNT(*) AS c FROM solar_buildings WHERE site_id = ?').get(siteId) as any)?.c || 0) + 1;
    const bCode = `B-${String(bCount).padStart(2, '0')}`;
    const info = db
      .prepare(
        `INSERT INTO solar_buildings
         (project_id, site_id, building_code, building_name, roof_type, roof_blocks_json, total_usable_area_sqft, data_status, revision_status, revision_note, created_at, updated_at)
         VALUES (?, ?, ?, ?, 'RCC', ?, ?, ?, 'Survey Draft', ?, ?, ?)`
      )
      .run(
        projectId,
        siteId,
        bCode,
        bLabel,
        blocksJson,
        usableArea,
        isPhysical ? 'Measured' : 'Approx',
        isPhysical
          ? `Auto-synced from Initial Study physical visit (Area: ${row.roof_area_sqft} sq ft).`
          : `Auto-synced from Initial Study after PPA selection (Area: ${row.roof_area_sqft} sq ft).`,
        now,
        now
      );
    bId = Number(info.lastInsertRowid);
  } else if (isPhysical) {
    db.prepare(
      `UPDATE solar_buildings SET data_status = 'Measured', updated_at = ? WHERE id = ? AND project_id = ? AND data_status = 'Approx'`
    ).run(now, bId, projectId);
  }

  db.prepare(
    'UPDATE solar_desk_feasibility_rows SET promoted_site_id = ?, promoted_building_id = ?, updated_at = ? WHERE id = ?'
  ).run(siteId, bId, now, rowId);
  syncSolarProjectMetrics(projectId);
  return { synced: true, siteId, buildingId: bId };
}

function autoSyncPpaSelectedSitesToSurvey(projectId: number): number {
  const gRow = db
    .prepare('SELECT ppa_batches_json FROM solar_desk_gate WHERE project_id = ?')
    .get(projectId) as { ppa_batches_json?: string } | undefined;
  const batches = parsePpaBatches(gRow?.ppa_batches_json);
  const hasBatchAssignments = batches.some((bt) => bt.site_names.length > 0);
  const batchSiteSet = new Set<string>();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  for (const bt of batches) {
    for (const nm of bt.site_names) batchSiteSet.add(norm(nm));
  }

  const rows = db
    .prepare(
      `SELECT id, site_name, roof_area_sqft, physical_visit_done, visit_mode, track, is_excluded, ppa_selected, ppa_status, promoted_building_id
       FROM solar_desk_feasibility_rows
       WHERE project_id = ? AND is_excluded = 0 AND promoted_building_id IS NULL`
    )
    .all(projectId) as Array<Record<string, any>>;
  const aRow = db.prepare('SELECT * FROM solar_desk_assumptions WHERE project_id = ?').get(projectId) as Record<string, any> | undefined;
  const assumptions = normalizeDeskAssumptions(aRow || DEFAULT_DESK_ASSUMPTIONS);
  let count = 0;
  for (const r of rows) {
    if (String(r.track || 'OPEX').toUpperCase() === 'CAPEX') continue;
    const pStatus = String(r.ppa_status || 'pending');
    if (pStatus === 'dropped' || pStatus === 'hold_next_ppa') continue;
    if (hasBatchAssignments) {
      if (pStatus !== 'in_ppa' && !batchSiteSet.has(norm(String(r.site_name || '')))) continue;
    } else if (Number(r.ppa_selected ?? 1) !== 1) {
      continue;
    }
    const isPhys = Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical';
    const dcKw = (Number(r.roof_area_sqft || 0) * (assumptions.usable_pct / 100)) / assumptions.sqft_per_kw_dc;
    if (isPhys || hasBatchAssignments || dcKw >= assumptions.opex_min_kw) {
      const res = autoSyncDeskRowToSurvey(projectId, Number(r.id));
      if (res.synced) count++;
    }
  }
  return count;
}

function loadDeskProjectData(projectId: number) {
  const proj = db
    .prepare('SELECT id, solar_type FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_type?: string } | undefined;
  const solarTypeUpper = String(proj?.solar_type || '').trim().toUpperCase();
  const rows = db
    .prepare('SELECT * FROM solar_desk_feasibility_rows WHERE project_id = ? ORDER BY source_order ASC, id ASC')
    .all(projectId) as unknown as DeskFeasibilityRowRaw[];
  const aRow = db
    .prepare('SELECT * FROM solar_desk_assumptions WHERE project_id = ?')
    .get(projectId) as Record<string, any> | undefined;
  const gRow = db
    .prepare('SELECT * FROM solar_desk_gate WHERE project_id = ?')
    .get(projectId) as Record<string, any> | undefined;
  const assumptions = normalizeDeskAssumptions(aRow || DEFAULT_DESK_ASSUMPTIONS);
  const docFlags = getProjectDocSyncFlags(projectId);
  const stageDocCounts = getProjectStageDocCounts(projectId);
  const storedTracks = parseTracksJson(gRow?.tracks_json);

  const primaryTrack: SolarTrackKey = solarTypeUpper === 'CAPEX' ? 'CAPEX' : 'OPEX';
  const opexTrack = buildTrackState(projectId, 'OPEX', storedTracks.OPEX, gRow, primaryTrack === 'OPEX', stageDocCounts);
  const capexTrack = buildTrackState(projectId, 'CAPEX', storedTracks.CAPEX, gRow, primaryTrack === 'CAPEX', stageDocCounts);
  const activeTrackState = primaryTrack === 'CAPEX' ? capexTrack : opexTrack;

  const ppaVerified = Boolean(
    primaryTrack === 'CAPEX'
      ? capexTrack.executionAllowed
      : opexTrack.executionAllowed || (solarTypeUpper === 'BOTH' && capexTrack.executionAllowed)
  );

  const gate = {
    stage: activeTrackState.stage,
    mou_date: activeTrackState.mou_date,
    mou_ref: activeTrackState.mou_ref,
    ppa_date: activeTrackState.ppa_date,
    ppa_ref: activeTrackState.ppa_ref,
    internal_notes: activeTrackState.internal_notes,
    is_confidential: gRow ? Number(gRow.is_confidential ?? 1) : 1,
    sample_mou_note: activeTrackState.sample_mou_note,
    contract_type: String(gRow?.contract_type || (solarTypeUpper === 'BOTH' ? 'PPA + Work Order' : solarTypeUpper === 'CAPEX' ? 'Work Order' : 'PPA')),
    work_order_ref: activeTrackState.work_order_ref,
    cod_or_handover_date: activeTrackState.cod_or_handover_date,
    initial_study_closed: activeTrackState.initial_study_closed,
    initial_closed_at: activeTrackState.initial_closed_at,
    calibration_snapshot_json: String(gRow?.calibration_snapshot_json || '{}'),
    ppa_tenure_years: opexTrack.ppa_tenure_years,
    ppa_tariff_bdt: opexTrack.ppa_tariff_bdt,
    wo_together_with_ppa: opexTrack.wo_together_with_ppa,
    capex_include_presteps: capexTrack.capex_include_presteps,
    quotation_ref: capexTrack.quotation_ref,
    quotation_date: capexTrack.quotation_date,
    quotation_amount_bdt: capexTrack.quotation_amount_bdt,
    payment_status: capexTrack.payment_status,
    payment_received_date: capexTrack.payment_received_date,
    payment_received_bdt: capexTrack.payment_received_bdt,
    ppaVerified,
    docFlags,
    ppa_batches: opexTrack.ppa_batches || [],
    tracks: {
      OPEX: opexTrack,
      CAPEX: capexTrack,
    },
    stages: activeTrackState.stages,
  };
  const surveyBldRows = db
    .prepare(
      `SELECT sb.id, sb.site_id, ps.site_name, sb.building_code, sb.building_name, sb.roof_type,
              sb.total_usable_area_sqft, sb.data_status, sb.revision_status, sb.revision_note, sb.updated_at
       FROM solar_buildings sb
       JOIN project_sites ps ON ps.id = sb.site_id
       WHERE sb.project_id = ?
       ORDER BY sb.id ASC`
    )
    .all(projectId) as Array<Record<string, any>>;
  const surveyBuildingsBySite: Record<string, Array<Record<string, any>>> = {};
  for (const r of surveyBldRows) {
    const key = String(r.site_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (!key) continue;
    if (!surveyBuildingsBySite[key]) surveyBuildingsBySite[key] = [];
    surveyBuildingsBySite[key].push(r);
  }

  return { rows, assumptions, gate, surveyBuildingsBySite };
}

function computeSolarBaselineVariance(projectId: number) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  const deskData = loadDeskProjectData(projectId);
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const progressRows = db
    .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
    .all(projectId) as any[];
  const summary = aggregateSolarProject(sites, buildings, progressRows, project?.solar_assumptions_json, project?.solar_type);

  const a = deskData.assumptions;
  const bldgById = new Map(summary.buildings.map((b) => [b.building.id, b]));
  const siteById = new Map(summary.sites.map((s) => [s.site.id, s]));
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  const activeRows = deskData.rows.filter((r) => Number(r.is_excluded) !== 1);
  let baselineTotalDcKw = 0;
  let actualMatchedDcKw = 0;
  let matchedCount = 0;
  let physicalFirstCount = 0;

  const comparisons = activeRows.map((r) => {
    const estDc =
      r.baseline_dc_kw !== null && r.baseline_dc_kw !== undefined && Number(r.baseline_dc_kw) > 0
        ? Number(r.baseline_dc_kw)
        : Math.round(((r.roof_area_sqft * (a.usable_pct / 100)) / a.sqft_per_kw_dc) * 100) / 100;
    baselineTotalDcKw += estDc;
    if (r.visit_mode === 'physical' || Number(r.physical_visit_done) === 1) {
      physicalFirstCount++;
    }

    let matchedBldg = r.promoted_building_id ? bldgById.get(Number(r.promoted_building_id)) : undefined;
    if (!matchedBldg) {
      const targetSite = r.promoted_site_id
        ? siteById.get(Number(r.promoted_site_id))
        : summary.sites.find((s) => norm(s.site.site_name) === norm(r.site_name));
      if (targetSite) {
        matchedBldg =
          targetSite.buildings.find((b) => norm(b.building.building_name) === norm(r.building_name)) ||
          (targetSite.buildings.length === 1 ? targetSite.buildings[0] : undefined);
      }
    }

    const actualDc = matchedBldg ? matchedBldg.dcKwp : null;
    const actualUsableSqft = matchedBldg ? matchedBldg.totalUsableAreaSqft : null;
    if (actualDc !== null) {
      matchedCount++;
      actualMatchedDcKw += actualDc;
    }
    const deltaKw = actualDc !== null ? Math.round((actualDc - estDc) * 100) / 100 : null;
    const deltaPct =
      actualDc !== null && estDc > 0 ? Math.round(((actualDc - estDc) / estDc) * 1000) / 10 : null;
    const impliedUsablePct =
      actualUsableSqft !== null && r.roof_area_sqft > 0
        ? Math.round((actualUsableSqft / r.roof_area_sqft) * 1000) / 10
        : null;

    return {
      rowId: r.id,
      siteName: r.site_name,
      buildingName: r.building_name,
      visitMode: r.visit_mode === 'physical' || Number(r.physical_visit_done) === 1 ? 'physical' : 'desk',
      rawRoofAreaSqft: r.roof_area_sqft,
      baselineDcKw: estDc,
      actualDcKw: actualDc,
      actualUsableSqft,
      deltaKw,
      deltaPct,
      impliedUsablePct,
      dataStatus: matchedBldg?.building.data_status || 'Pending Survey',
    };
  });

  const round2 = (n: number) => Math.round(n * 100) / 100;
  baselineTotalDcKw = round2(baselineTotalDcKw);
  actualMatchedDcKw = round2(actualMatchedDcKw);
  const overallActualDcKw = round2(summary.totalDcKwp);
  const compareBase = matchedCount > 0 ? actualMatchedDcKw : overallActualDcKw;
  const varianceKw = matchedCount > 0 ? round2(actualMatchedDcKw - baselineTotalDcKw) : round2(overallActualDcKw - baselineTotalDcKw);
  const variancePct =
    baselineTotalDcKw > 0 && (matchedCount > 0 || overallActualDcKw > 0)
      ? Math.round(((compareBase - baselineTotalDcKw) / baselineTotalDcKw) * 1000) / 10
      : 0;
  const accuracyPct =
    baselineTotalDcKw > 0 && matchedCount > 0
      ? Math.max(0, Math.min(100, Math.round((100 - Math.abs(variancePct)) * 10) / 10))
      : matchedCount === 0 && physicalFirstCount > 0
        ? 100
        : 0;
  const is100PctVerified = (matchedCount > 0 || physicalFirstCount > 0) && accuracyPct >= 97;

  // Cross-project historical calibration benchmark (Measured physical surveys paired with Initial desk rows)
  const histRows = db
    .prepare(
      `SELECT d.roof_area_sqft, b.total_usable_area_sqft, b.roof_blocks_json
       FROM solar_desk_feasibility_rows d
       JOIN solar_buildings b ON b.id = d.promoted_building_id
       WHERE d.is_excluded = 0 AND d.roof_area_sqft > 0 AND b.total_usable_area_sqft > 0 AND b.data_status = 'Measured'`
    )
    .all() as Array<{ roof_area_sqft: number; total_usable_area_sqft: number; roof_blocks_json?: string }>;

  let suggestedUsablePct: number | null = null;
  let suggestedSqftPerKwDc: number | null = null;
  if (histRows.length >= 2) {
    const ratios = histRows
      .map((x) => (x.total_usable_area_sqft / x.roof_area_sqft) * 100)
      .filter((p) => p >= 25 && p <= 98);
    if (ratios.length > 0) {
      suggestedUsablePct = Math.round((ratios.reduce((s, x) => s + x, 0) / ratios.length) * 10) / 10;
      suggestedSqftPerKwDc = a.sqft_per_kw_dc;
    }
  } else if (comparisons.some((c) => c.impliedUsablePct !== null)) {
    const valid = comparisons
      .map((c) => c.impliedUsablePct)
      .filter((v): v is number => v !== null && v >= 25 && v <= 98);
    if (valid.length > 0) {
      suggestedUsablePct = Math.round((valid.reduce((s, x) => s + x, 0) / valid.length) * 10) / 10;
      suggestedSqftPerKwDc = a.sqft_per_kw_dc;
    }
  }

  return {
    projectId,
    solarType: project?.solar_type || 'OPEX',
    initialStudyClosed: deskData.gate.initial_study_closed === 1,
    initialClosedAt: deskData.gate.initial_closed_at || '',
    ppaVerified: deskData.gate.ppaVerified,
    excludedCount: deskData.rows.filter((r) => Number(r.is_excluded) === 1).length,
    physicalFirstCount,
    activeRowsCount: activeRows.length,
    matchedCount,
    baselineTotalDcKw,
    actualMatchedDcKw,
    overallActualDcKw,
    overallActualAcKw: summary.totalAcKw,
    varianceKw,
    variancePct,
    accuracyPct,
    is100PctVerified,
    currentAssumptions: summary.assumptions,
    deskAssumptions: a,
    calibratedSuggestion: suggestedUsablePct
      ? {
          usable_pct: suggestedUsablePct,
          sqft_per_kw_dc: suggestedSqftPerKwDc || a.sqft_per_kw_dc,
          sampleSize: Math.max(histRows.length, comparisons.filter((c) => c.impliedUsablePct !== null).length),
        }
      : null,
    comparisons,
    summary,
    gate: deskData.gate,
  };
}

app.get('/api/projects/:id/desk', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, title FROM projects WHERE id = ?').get(projectId);
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  res.json({ ...loadDeskProjectData(projectId), siteLock: getProjectSiteLockStatus(projectId) });
});

app.put('/api/projects/:id/desk/assumptions', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const a = normalizeDeskAssumptions(req.body?.assumptions || req.body || {});
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO solar_desk_assumptions
     (project_id, usable_pct, sqft_per_kw_dc, dc_ac_ratio, gen_kwh_per_kw_yr, panel_watt, opex_min_kw, special_upper_kw, opex_priority_kw, tariff_bdt_per_kwh, default_monthly_bill_bdt, hq_combined_billing_below_kw, title_override, memo_note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       usable_pct=excluded.usable_pct,
       sqft_per_kw_dc=excluded.sqft_per_kw_dc,
       dc_ac_ratio=excluded.dc_ac_ratio,
       gen_kwh_per_kw_yr=excluded.gen_kwh_per_kw_yr,
       panel_watt=excluded.panel_watt,
       opex_min_kw=excluded.opex_min_kw,
       special_upper_kw=excluded.special_upper_kw,
       opex_priority_kw=excluded.opex_priority_kw,
       tariff_bdt_per_kwh=excluded.tariff_bdt_per_kwh,
       default_monthly_bill_bdt=excluded.default_monthly_bill_bdt,
       hq_combined_billing_below_kw=excluded.hq_combined_billing_below_kw,
       title_override=excluded.title_override,
       memo_note=excluded.memo_note,
       updated_at=excluded.updated_at`
  ).run(
    projectId,
    a.usable_pct,
    a.sqft_per_kw_dc,
    a.dc_ac_ratio,
    a.gen_kwh_per_kw_yr,
    a.panel_watt,
    a.opex_min_kw,
    a.special_upper_kw,
    a.opex_priority_kw,
    a.tariff_bdt_per_kwh,
    a.default_monthly_bill_bdt,
    a.hq_combined_billing_below_kw,
    a.title_override,
    a.memo_note,
    now
  );
  scheduleDriveSnapshot('desk_assumptions_updated');
  res.json({ ok: true, assumptions: a });
});

app.put('/api/projects/:id/desk/gate', (req, res) => {
  const projectId = Number(req.params.id);
  const projectRow = db
    .prepare('SELECT id, solar_type FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_type?: string } | undefined;
  if (!projectRow) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const b = req.body || {};
  const existingRow = db
    .prepare('SELECT * FROM solar_desk_gate WHERE project_id = ?')
    .get(projectId) as Record<string, any> | undefined;
  const stageDocCounts = getProjectStageDocCounts(projectId);
  const storedTracks = parseTracksJson(existingRow?.tracks_json);
  const projSolarType = String(projectRow.solar_type || '').trim().toUpperCase();
  const trackKey: SolarTrackKey =
    b.track === 'CAPEX' || b.track === 'OPEX'
      ? b.track
      : projSolarType === 'CAPEX'
        ? 'CAPEX'
        : 'OPEX';
  const prevTrack = buildTrackState(
    projectId,
    trackKey,
    storedTracks[trackKey],
    existingRow,
    trackKey === (projSolarType === 'CAPEX' ? 'CAPEX' : 'OPEX'),
    stageDocCounts
  );

  const nextCapexPresteps =
    trackKey === 'CAPEX' && b.capex_include_presteps !== undefined
      ? (b.capex_include_presteps === true || Number(b.capex_include_presteps) === 1 ? 1 : 0)
      : prevTrack.capex_include_presteps;

  let nextStages = Array.isArray(b.stages)
    ? parseDeskProjectStages(JSON.stringify(b.stages), undefined, trackKey, nextCapexPresteps === 1)
    : prevTrack.stages;

  // Toggle optional CAPEX pre-steps cleanly (prepend MoU/Initial Study if turned ON)
  if (trackKey === 'CAPEX' && nextCapexPresteps === 1 && prevTrack.capex_include_presteps === 0) {
    const existingKeys = new Set(nextStages.map((s) => s.key));
    const optPre = defaultTrackStages('CAPEX', true).filter((s) => s.is_optional && !existingKeys.has(s.key));
    if (optPre.length > 0) nextStages = [...optPre, ...nextStages];
  }

  // Deletion of existing pipeline stages is strictly forbidden (except toggling off unused optional CAPEX pre-steps)
  const nextKeys = new Set(nextStages.map((st) => st.key));
  const anyNonOptionalRemoved = prevTrack.stages.some(
    (st) => !nextKeys.has(st.key) && !(trackKey === 'CAPEX' && nextCapexPresteps === 0 && st.is_optional)
  );
  if (anyNonOptionalRemoved) {
    res.status(400).json({ error: 'Workflow stages cannot be deleted to preserve audit history. Mark unwanted stages as Skipped (N/A) with Master Password.' });
    return;
  }

  const structAndSkipSig = (arr: typeof prevTrack.stages) =>
    JSON.stringify(arr.map((st) => [st.key, st.label.trim(), st.status === 'Skipped' ? 'Skipped' : 'Active']));
  const togglingCapexOptOnly =
    trackKey === 'CAPEX' && b.capex_include_presteps !== undefined && nextCapexPresteps !== prevTrack.capex_include_presteps;
  const structureOrSkipChanged = !togglingCapexOptOnly && structAndSkipSig(prevTrack.stages) !== structAndSkipSig(nextStages);
  if (structureOrSkipChanged) {
    const suppliedPw = String(b.stage_structure_password || b.password || req.headers['x-master-password'] || '');
    if (!verifyMasterPassword(suppliedPw)) {
      res.status(403).json({
        error: 'Valid Master Password is required to add, rename, reorder, or skip workflow stages.',
        requires_master_password: true,
      });
      return;
    }
  }

  // Merge commercial fields
  const mouRefVal = b.mou_ref !== undefined ? String(b.mou_ref || '').trim() : prevTrack.mou_ref;
  const mouDateVal = b.mou_date !== undefined ? String(b.mou_date || '').trim() : prevTrack.mou_date;
  const ppaRefVal = b.ppa_ref !== undefined ? String(b.ppa_ref || '').trim() : prevTrack.ppa_ref;
  const ppaDateVal = b.ppa_date !== undefined ? String(b.ppa_date || '').trim() : prevTrack.ppa_date;
  const woTogetherVal =
    b.wo_together_with_ppa !== undefined
      ? (b.wo_together_with_ppa === true || Number(b.wo_together_with_ppa) === 1 ? 1 : 0)
      : prevTrack.wo_together_with_ppa;
  const workOrderRefVal = b.work_order_ref !== undefined ? String(b.work_order_ref || '').trim() : prevTrack.work_order_ref;
  const workOrderDateVal =
    b.work_order_date !== undefined
      ? String(b.work_order_date || '').trim()
      : woTogetherVal && ppaDateVal
        ? ppaDateVal
        : prevTrack.work_order_date;
  const quotRefVal = b.quotation_ref !== undefined ? String(b.quotation_ref || '').trim() : prevTrack.quotation_ref;
  const quotDateVal = b.quotation_date !== undefined ? String(b.quotation_date || '').trim() : prevTrack.quotation_date;
  const quotAmtVal =
    b.quotation_amount_bdt !== undefined
      ? (b.quotation_amount_bdt === '' || b.quotation_amount_bdt === null ? null : Number(b.quotation_amount_bdt))
      : prevTrack.quotation_amount_bdt;
  const codHandoverDate = b.cod_or_handover_date !== undefined ? String(b.cod_or_handover_date || '').trim() : prevTrack.cod_or_handover_date;
  const ppaTenureVal =
    b.ppa_tenure_years !== undefined
      ? (b.ppa_tenure_years === '' || b.ppa_tenure_years === null ? null : Number(b.ppa_tenure_years))
      : prevTrack.ppa_tenure_years;
  const ppaTariffVal =
    b.ppa_tariff_bdt !== undefined
      ? (b.ppa_tariff_bdt === '' || b.ppa_tariff_bdt === null ? null : Number(b.ppa_tariff_bdt))
      : prevTrack.ppa_tariff_bdt;
  const paymentStatusVal = b.payment_status !== undefined ? String(b.payment_status || '').trim() : prevTrack.payment_status;
  const paymentDateVal = b.payment_received_date !== undefined ? String(b.payment_received_date || '').trim() : prevTrack.payment_received_date;
  const paymentAmtVal =
    b.payment_received_bdt !== undefined
      ? (b.payment_received_bdt === '' || b.payment_received_bdt === null ? null : Number(b.payment_received_bdt))
      : prevTrack.payment_received_bdt;
  const nextPpaBatches: PpaBatch[] =
    trackKey === 'OPEX' && b.ppa_batches !== undefined
      ? parsePpaBatches(b.ppa_batches)
      : (prevTrack.ppa_batches || []);

  // Proof-gated sequential completion check (Ref/Date, domain data, Uploaded Doc, or Date-Wise Log Note required)
  const overridePwAll = String(b.override_password || b.ppa_override_password || b.password || req.headers['x-master-password'] || '');
  const hasMasterOverride = Boolean(overridePwAll && verifyMasterPassword(overridePwAll));

  const sampleMouNoteVal = b.sample_mou_note !== undefined ? String(b.sample_mou_note || '').trim() : prevTrack.sample_mou_note;
  const deskRowCnt =
    ((db.prepare('SELECT COUNT(*) AS cnt FROM solar_desk_feasibility_rows WHERE project_id = ?').get(projectId) as any)?.cnt || 0);
  const surveyBldCnt =
    ((db.prepare('SELECT COUNT(*) AS cnt FROM solar_buildings WHERE project_id = ?').get(projectId) as any)?.cnt || 0);
  const visitFormCnt =
    ((db.prepare('SELECT COUNT(*) AS cnt FROM project_visit_forms WHERE project_id = ?').get(projectId) as any)?.cnt || 0);
  const progRowsDb = db
    .prepare('SELECT stages_json FROM solar_site_progress WHERE project_id = ?')
    .all(projectId) as Array<{ stages_json?: string }>;
  const activeProgressCnt = progRowsDb.filter((pr) => {
    try {
      const arr = JSON.parse(String(pr.stages_json || '[]'));
      return (
        Array.isArray(arr) &&
        arr.some(
          (st: any) =>
            st &&
            st.key !== 'survey' &&
            ((st.status && st.status !== 'Not Started') || Boolean(String(st.completion_date || '').trim()))
        )
      );
    } catch {
      return false;
    }
  }).length;

  for (const st of nextStages) {
    const prevSt = prevTrack.stages.find((p) => p.key === st.key);
    const newlyCompleted = st.status === 'Completed & Approved' && prevSt?.status !== 'Completed & Approved';
    if (newlyCompleted && !hasMasterOverride) {
      const extraRefs: Array<string | number | null | undefined> = [];
      const extraDates: Array<string | null | undefined> = [];
      if (st.key === 'mou_signed') {
        extraRefs.push(mouRefVal, sampleMouNoteVal);
        extraDates.push(mouDateVal);
      } else if (st.key === 'initial_study_feasibility') {
        if (deskRowCnt > 0) extraRefs.push('DESK_ROWS');
      } else if (st.key === 'ppa_signed') {
        extraRefs.push(ppaRefVal, ...nextPpaBatches.map((bt) => bt.ppa_ref));
        extraDates.push(ppaDateVal, ...nextPpaBatches.map((bt) => bt.ppa_date));
        if (nextPpaBatches.some((bt) => bt.site_names.length > 0)) extraRefs.push('PPA_BATCH');
      } else if (st.key === 'survey_boq_design') {
        if (surveyBldCnt + visitFormCnt > 0) extraRefs.push('SURVEY_DATA');
      } else if (st.key === 'work_order') {
        extraRefs.push(workOrderRefVal, woTogetherVal ? ppaRefVal : '', ...nextPpaBatches.map((bt) => bt.wo_ref));
        extraDates.push(workOrderDateVal, woTogetherVal ? ppaDateVal : '', ...nextPpaBatches.map((bt) => bt.wo_date));
      } else if (st.key === 'survey_boq_quotation') {
        extraRefs.push(quotRefVal, quotAmtVal && Number(quotAmtVal) > 0 ? quotAmtVal : '', surveyBldCnt + visitFormCnt > 0 ? 'SURVEY_DATA' : '');
        extraDates.push(quotDateVal);
      } else if (st.key === 'execution') {
        extraDates.push(codHandoverDate, paymentDateVal);
        extraRefs.push(
          paymentStatusVal && paymentStatusVal !== 'Pending' ? paymentStatusVal : '',
          paymentAmtVal && Number(paymentAmtVal) > 0 ? paymentAmtVal : '',
          activeProgressCnt > 0 ? 'EXEC_PROGRESS' : ''
        );
      }
      if (!hasStageCompletionProof(st, { refs: extraRefs, dates: extraDates, docCount: stageDocCounts.get(st.key) || 0 })) {
        res.status(400).json({
          error:
            trackKey === 'OPEX' && st.key === 'work_order'
              ? 'Work Order is optional on OPEX — add WO Ref/Date or document to mark Complete, or continue straight to Execution & COD.'
              : `Please add real input (Ref, Date, uploaded document, site data, or Activity Log note) before completing "${st.label}".`,
          requires_proof: true,
        });
        return;
      }
    }
  }

  // Exact Commercial Execution Guard: OPEX requires PPA + Work Order; CAPEX requires Work Order only
  const execStageNext = nextStages.find((st) => st.key === 'execution' || /^execution/i.test(st.label));
  const execStagePrev = prevTrack.stages.find((st) => st.key === 'execution' || /^execution/i.test(st.label));
  const enteringExecution =
    Boolean(execStageNext && execStageNext.status !== 'Not Started' && execStageNext.status !== 'Skipped') &&
    (!execStagePrev || execStagePrev.status === 'Not Started');
  if (enteringExecution && !hasMasterOverride) {
    const ppaOk = Boolean(
      ppaRefVal || ppaDateVal || (stageDocCounts.get('ppa_signed') || 0) > 0 || nextStages.some((s) => s.key === 'ppa_signed' && s.status === 'Completed & Approved')
    );
    const woOk = Boolean(
      workOrderRefVal ||
        workOrderDateVal ||
        (woTogetherVal && ppaOk) ||
        (stageDocCounts.get('work_order') || 0) > 0 ||
        nextStages.some((s) => s.key === 'work_order' && s.status === 'Completed & Approved')
    );
    const allowed = trackKey === 'CAPEX' ? woOk : ppaOk;
    if (!allowed) {
      res.status(403).json({
        error:
          trackKey === 'CAPEX'
            ? 'Work Order Ref/Date must be recorded before starting Execution, Handover & Payment (or use Master Password override).'
            : 'PPA must be signed & recorded before starting OPEX Execution & COD (Work Order is optional).',
        requires_ppa_override: true,
      });
      return;
    }
  }

  const stageLabel =
    nextStages.find((st) => st.status === 'In Progress' || st.status === 'Submitted / Review')?.label ||
    (typeof b.stage === 'string' && b.stage.trim() && nextStages.some((st) => st.label === b.stage.trim() && st.status !== 'Skipped')
      ? b.stage.trim()
      : nextStages.find((st) => st.status === 'Not Started')?.label || nextStages[nextStages.length - 1]?.label || 'MoU Signed');

  const updatedTrack: TrackGateState = {
    stage: stageLabel,
    mou_date: mouDateVal,
    mou_ref: mouRefVal,
    ppa_date: ppaDateVal,
    ppa_ref: ppaRefVal,
    ppa_tenure_years: ppaTenureVal,
    ppa_tariff_bdt: ppaTariffVal,
    wo_together_with_ppa: woTogetherVal,
    work_order_ref: workOrderRefVal,
    work_order_date: workOrderDateVal,
    capex_include_presteps: nextCapexPresteps,
    quotation_ref: quotRefVal,
    quotation_date: quotDateVal,
    quotation_amount_bdt: quotAmtVal,
    cod_or_handover_date: codHandoverDate,
    payment_status: paymentStatusVal,
    payment_received_date: paymentDateVal,
    payment_received_bdt: paymentAmtVal,
    sample_mou_note: b.sample_mou_note !== undefined ? String(b.sample_mou_note || '').trim() : prevTrack.sample_mou_note,
    internal_notes: b.internal_notes !== undefined ? String(b.internal_notes || '').trim() : prevTrack.internal_notes,
    initial_study_closed: b.initial_study_closed !== undefined ? (Number(b.initial_study_closed) === 1 ? 1 : 0) : prevTrack.initial_study_closed,
    initial_closed_at: b.initial_closed_at !== undefined ? String(b.initial_closed_at || '').trim() : prevTrack.initial_closed_at,
    ppa_batches: nextPpaBatches,
    stages: nextStages,
  };

  const nextTracksJson = JSON.stringify({ ...storedTracks, [trackKey]: updatedTrack });
  const nextPpaBatchesJson =
    trackKey === 'OPEX'
      ? JSON.stringify(nextPpaBatches)
      : String(existingRow?.ppa_batches_json || '[]');
  const now = new Date().toISOString();
  const isPrimaryMirror = trackKey === (projSolarType === 'CAPEX' ? 'CAPEX' : 'OPEX');

  db.prepare(
    `INSERT INTO solar_desk_gate
     (project_id, stage, mou_date, mou_ref, ppa_date, ppa_ref, internal_notes, is_confidential, custom_stages_json,
      sample_mou_note, contract_type, work_order_ref, cod_or_handover_date, initial_study_closed, initial_closed_at, calibration_snapshot_json,
      tracks_json, ppa_tenure_years, ppa_tariff_bdt, wo_together_with_ppa, capex_include_presteps, quotation_ref, quotation_date, quotation_amount_bdt,
      payment_status, payment_received_date, payment_received_bdt, ppa_batches_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       stage=excluded.stage,
       mou_date=excluded.mou_date,
       mou_ref=excluded.mou_ref,
       ppa_date=excluded.ppa_date,
       ppa_ref=excluded.ppa_ref,
       internal_notes=excluded.internal_notes,
       is_confidential=excluded.is_confidential,
       custom_stages_json=excluded.custom_stages_json,
       sample_mou_note=excluded.sample_mou_note,
       contract_type=excluded.contract_type,
       work_order_ref=excluded.work_order_ref,
       cod_or_handover_date=excluded.cod_or_handover_date,
       initial_study_closed=excluded.initial_study_closed,
       initial_closed_at=excluded.initial_closed_at,
       calibration_snapshot_json=excluded.calibration_snapshot_json,
       tracks_json=excluded.tracks_json,
       ppa_tenure_years=excluded.ppa_tenure_years,
       ppa_tariff_bdt=excluded.ppa_tariff_bdt,
       wo_together_with_ppa=excluded.wo_together_with_ppa,
       capex_include_presteps=excluded.capex_include_presteps,
       quotation_ref=excluded.quotation_ref,
       quotation_date=excluded.quotation_date,
       quotation_amount_bdt=excluded.quotation_amount_bdt,
       payment_status=excluded.payment_status,
       payment_received_date=excluded.payment_received_date,
       payment_received_bdt=excluded.payment_received_bdt,
       ppa_batches_json=excluded.ppa_batches_json,
       updated_at=excluded.updated_at`
  ).run(
    projectId,
    isPrimaryMirror ? stageLabel : String(existingRow?.stage || stageLabel),
    isPrimaryMirror ? mouDateVal : String(existingRow?.mou_date || mouDateVal),
    isPrimaryMirror ? mouRefVal : String(existingRow?.mou_ref || mouRefVal),
    isPrimaryMirror ? ppaDateVal : String(existingRow?.ppa_date || ppaDateVal),
    isPrimaryMirror ? ppaRefVal : String(existingRow?.ppa_ref || ppaRefVal),
    isPrimaryMirror ? updatedTrack.internal_notes : String(existingRow?.internal_notes || ''),
    b.is_confidential !== undefined ? (b.is_confidential === 0 || b.is_confidential === false ? 0 : 1) : Number(existingRow?.is_confidential ?? 1),
    isPrimaryMirror ? JSON.stringify(nextStages) : String(existingRow?.custom_stages_json || '[]'),
    isPrimaryMirror ? updatedTrack.sample_mou_note : String(existingRow?.sample_mou_note || ''),
    b.contract_type !== undefined
      ? String(b.contract_type || 'PPA').trim()
      : String(existingRow?.contract_type || (projSolarType === 'BOTH' ? 'PPA + Work Order' : projSolarType === 'CAPEX' ? 'Work Order' : 'PPA')),
    isPrimaryMirror ? workOrderRefVal : String(existingRow?.work_order_ref || ''),
    isPrimaryMirror ? codHandoverDate : String(existingRow?.cod_or_handover_date || ''),
    isPrimaryMirror ? updatedTrack.initial_study_closed : Number(existingRow?.initial_study_closed || 0),
    isPrimaryMirror ? updatedTrack.initial_closed_at : String(existingRow?.initial_closed_at || ''),
    b.calibration_snapshot_json !== undefined ? String(b.calibration_snapshot_json || '{}') : String(existingRow?.calibration_snapshot_json || '{}'),
    nextTracksJson,
    trackKey === 'OPEX' ? ppaTenureVal : existingRow?.ppa_tenure_years ?? null,
    trackKey === 'OPEX' ? ppaTariffVal : existingRow?.ppa_tariff_bdt ?? null,
    trackKey === 'OPEX' ? woTogetherVal : Number(existingRow?.wo_together_with_ppa || 0),
    trackKey === 'CAPEX' ? nextCapexPresteps : Number(existingRow?.capex_include_presteps || 0),
    trackKey === 'CAPEX' ? quotRefVal : String(existingRow?.quotation_ref || ''),
    trackKey === 'CAPEX' ? quotDateVal : String(existingRow?.quotation_date || ''),
    trackKey === 'CAPEX' ? quotAmtVal : existingRow?.quotation_amount_bdt ?? null,
    trackKey === 'CAPEX' ? paymentStatusVal : String(existingRow?.payment_status || ''),
    trackKey === 'CAPEX' ? paymentDateVal : String(existingRow?.payment_received_date || ''),
    trackKey === 'CAPEX' ? paymentAmtVal : existingRow?.payment_received_bdt ?? null,
    nextPpaBatchesJson,
    now
  );

  // Auto-sync PPA-selected OPEX sites straight into Post-PPA Survey when PPA completes!
  let autoSyncedCount = 0;
  if (trackKey === 'OPEX') {
    const ppaSt = nextStages.find((s) => s.key === 'ppa_signed');
    const prevPpaSt = prevTrack.stages.find((s) => s.key === 'ppa_signed');
    if (ppaSt?.status === 'Completed & Approved' && prevPpaSt?.status !== 'Completed & Approved') {
      autoSyncedCount = autoSyncPpaSelectedSitesToSurvey(projectId);
    }
  }

  logAudit(
    'project',
    structureOrSkipChanged ? 'desk_stages_restructured' : 'desk_gate_updated',
    'project',
    projectId,
    `Updated ${trackKey} track (${nextStages.length} stages, active: "${stageLabel}")${autoSyncedCount > 0 ? ` — auto-synced ${autoSyncedCount} PPA site(s) to Survey` : ''}`
  );
  scheduleDriveSnapshot('desk_gate_updated');
  res.json({ ok: true, gate: loadDeskProjectData(projectId).gate, autoSyncedCount });
});

app.post('/api/projects/:id/desk/ppa-batches/sync', (req, res) => {
  const projectId = Number(req.params.id);
  const projectRow = db
    .prepare('SELECT id, solar_type FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_type?: string } | undefined;
  if (!projectRow) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const parsedBatchArr = parsePpaBatches(req.body?.batch ? [req.body.batch] : []);
  if (parsedBatchArr.length === 0) {
    res.status(400).json({ error: 'Valid PPA batch payload is required.' });
    return;
  }
  const now = new Date().toISOString();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const existingGate = db
    .prepare('SELECT * FROM solar_desk_gate WHERE project_id = ?')
    .get(projectId) as Record<string, any> | undefined;
  const existingBatches = parsePpaBatches(existingGate?.ppa_batches_json);
  const incoming: PpaBatch = {
    ...parsedBatchArr[0],
    synced_at: now,
  };

  // Prevent double-signing a site already belonging to a different PPA batch
  const otherBatchSites = new Set<string>();
  for (const bt of existingBatches) {
    if (bt.id === incoming.id) continue;
    for (const nm of bt.site_names) otherBatchSites.add(norm(nm));
  }
  const cleanSiteNames = incoming.site_names.filter((nm) => !otherBatchSites.has(norm(nm)));
  incoming.site_names = Array.from(new Set(cleanSiteNames));

  const nextBatches = existingBatches.some((bt) => bt.id === incoming.id)
    ? existingBatches.map((bt) => (bt.id === incoming.id ? incoming : bt))
    : [...existingBatches, incoming];

  const batchSiteSet = new Set(incoming.site_names.map(norm));
  const allRows = db
    .prepare('SELECT * FROM solar_desk_feasibility_rows WHERE project_id = ? ORDER BY source_order ASC, id ASC')
    .all(projectId) as Array<Record<string, any>>;

  let syncedCount = 0;
  const updateRowStmt = db.prepare(
    `UPDATE solar_desk_feasibility_rows
     SET ppa_status = ?, ppa_batch_id = ?, ppa_selected = ?, is_excluded = ?, excluded_reason = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  );

  for (const r of allRows) {
    const rNorm = norm(String(r.site_name || ''));
    const inThisBatch = batchSiteSet.has(rNorm);
    const wasInThisBatch = String(r.ppa_batch_id || '') === incoming.id;
    if (inThisBatch) {
      updateRowStmt.run('in_ppa', incoming.id, 1, 0, '', now, Number(r.id), projectId);
      const syncRes = autoSyncDeskRowToSurvey(projectId, Number(r.id));
      if (syncRes.synced) syncedCount++;
    } else if (wasInThisBatch) {
      updateRowStmt.run('pending', '', 0, Number(r.is_excluded || 0), String(r.excluded_reason || ''), now, Number(r.id), projectId);
    }
  }

  // Persist batches on gate (and mirror primary OPEX fields if empty or this is the first batch)
  const storedTracks = parseTracksJson(existingGate?.tracks_json);
  const prevOpex = (storedTracks.OPEX || {}) as Partial<TrackGateState>;
  const isFirstBatch = nextBatches[0]?.id === incoming.id;
  const nextPpaRef = incoming.ppa_ref || (isFirstBatch ? '' : String(existingGate?.ppa_ref || prevOpex.ppa_ref || ''));
  const nextPpaDate = incoming.ppa_date || (isFirstBatch ? '' : String(existingGate?.ppa_date || prevOpex.ppa_date || ''));
  const nextTenure = incoming.tenure_years ?? existingGate?.ppa_tenure_years ?? prevOpex.ppa_tenure_years ?? 20;
  const nextTariff = incoming.tariff_bdt ?? existingGate?.ppa_tariff_bdt ?? prevOpex.ppa_tariff_bdt ?? null;
  const nextWoTogether = incoming.wo_together ? 1 : Number(existingGate?.wo_together_with_ppa ?? prevOpex.wo_together_with_ppa ?? 0);
  const nextWoRef = String(existingGate?.work_order_ref || prevOpex.work_order_ref || '').trim() || incoming.wo_ref || '';

  const nextTracksJson = JSON.stringify({
    ...storedTracks,
    OPEX: {
      ...prevOpex,
      ppa_batches: nextBatches,
      ppa_ref: nextPpaRef || String(prevOpex.ppa_ref || ''),
      ppa_date: nextPpaDate || String(prevOpex.ppa_date || ''),
      ppa_tenure_years: nextTenure,
      ppa_tariff_bdt: nextTariff,
      wo_together_with_ppa: nextWoTogether,
      work_order_ref: nextWoRef,
    },
  });

  db.prepare(
    `INSERT INTO solar_desk_gate
     (project_id, stage, ppa_date, ppa_ref, ppa_tenure_years, ppa_tariff_bdt, wo_together_with_ppa, work_order_ref, ppa_batches_json, tracks_json, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET
       ppa_date = CASE WHEN excluded.ppa_date <> '' THEN excluded.ppa_date ELSE solar_desk_gate.ppa_date END,
       ppa_ref = CASE WHEN excluded.ppa_ref <> '' THEN excluded.ppa_ref ELSE solar_desk_gate.ppa_ref END,
       ppa_tenure_years = COALESCE(excluded.ppa_tenure_years, solar_desk_gate.ppa_tenure_years),
       ppa_tariff_bdt = COALESCE(excluded.ppa_tariff_bdt, solar_desk_gate.ppa_tariff_bdt),
       wo_together_with_ppa = excluded.wo_together_with_ppa,
       work_order_ref = CASE WHEN excluded.work_order_ref <> '' THEN excluded.work_order_ref ELSE solar_desk_gate.work_order_ref END,
       ppa_batches_json = excluded.ppa_batches_json,
       tracks_json = excluded.tracks_json,
       updated_at = excluded.updated_at`
  ).run(
    projectId,
    String(existingGate?.stage || 'PPA Signed'),
    nextPpaDate,
    nextPpaRef,
    nextTenure,
    nextTariff,
    nextWoTogether,
    nextWoRef,
    JSON.stringify(nextBatches),
    nextTracksJson,
    now
  );

  logAudit(
    'project',
    'ppa_batch_synced',
    'project',
    projectId,
    `Saved PPA batch "${incoming.batch_name}" (${incoming.site_names.length} site(s), synced ${syncedCount} row(s) to Survey)`
  );
  scheduleDriveSnapshot('ppa_batch_synced');
  const updated = loadDeskProjectData(projectId);
  res.json({
    ok: true,
    gate: updated.gate,
    rows: updated.rows,
    batchId: incoming.id,
    syncedCount,
    totalInBatch: incoming.site_names.length,
  });
});

app.post('/api/projects/:id/desk/ppa-site-status', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const siteNameRaw = String(req.body?.site_name || '').trim();
  const nextStatus = String(req.body?.ppa_status || '').trim();
  const reason = String(req.body?.reason || '').trim();
  if (!siteNameRaw || !['pending', 'hold_next_ppa', 'dropped'].includes(nextStatus)) {
    res.status(400).json({ error: 'site_name and valid ppa_status (pending, hold_next_ppa, dropped) are required.' });
    return;
  }

  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const targetNorm = norm(siteNameRaw);
  const now = new Date().toISOString();
  const existingRows = db
    .prepare('SELECT id, site_name, ppa_status, ppa_batch_id FROM solar_desk_feasibility_rows WHERE project_id = ?')
    .all(projectId) as Array<{ id: number; site_name: string; ppa_status?: string; ppa_batch_id?: string }>;

  let updatedRows = 0;
  const stmt = db.prepare(
    `UPDATE solar_desk_feasibility_rows
     SET ppa_status = ?, ppa_batch_id = '', ppa_selected = ?, is_excluded = ?, excluded_reason = ?, updated_at = ?
     WHERE id = ? AND project_id = ?`
  );
  const matchedIds = new Set<number>();
  for (const r of existingRows) {
    if (norm(r.site_name) !== targetNorm) continue;
    matchedIds.add(r.id);
    const isDropped = nextStatus === 'dropped';
    const ppaSelected = nextStatus === 'pending' ? 1 : 0;
    updatedRows += Number(
      stmt.run(nextStatus, ppaSelected, isDropped ? 1 : 0, isDropped ? (reason || 'Dropped during PPA review') : '', now, r.id, projectId).changes
    );
  }

  // If this site was inside a saved PPA batch, remove it from that batch cleanly
  if (matchedIds.size > 0) {
    const existingGate = db
      .prepare('SELECT ppa_batches_json, tracks_json FROM solar_desk_gate WHERE project_id = ?')
      .get(projectId) as { ppa_batches_json?: string; tracks_json?: string } | undefined;
    const batches = parsePpaBatches(existingGate?.ppa_batches_json);
    let batchesChanged = false;
    const nextBatches = batches.map((bt) => {
      const filtered = bt.site_names.filter((nm) => norm(nm) !== targetNorm);
      if (filtered.length !== bt.site_names.length) {
        batchesChanged = true;
        return { ...bt, site_names: filtered };
      }
      return bt;
    });
    if (batchesChanged) {
      const storedTracks = parseTracksJson(existingGate?.tracks_json);
      const prevOpex = (storedTracks.OPEX || {}) as Partial<TrackGateState>;
      db.prepare('UPDATE solar_desk_gate SET ppa_batches_json = ?, tracks_json = ?, updated_at = ? WHERE project_id = ?').run(
        JSON.stringify(nextBatches),
        JSON.stringify({ ...storedTracks, OPEX: { ...prevOpex, ppa_batches: nextBatches } }),
        now,
        projectId
      );
    }
  }

  logAudit('project', 'ppa_site_status_updated', 'project', projectId, `Set "${siteNameRaw}" PPA status to ${nextStatus}`);
  scheduleDriveSnapshot('ppa_site_status_updated');
  const updated = loadDeskProjectData(projectId);
  res.json({ ok: true, updatedRows, gate: updated.gate, rows: updated.rows });
});

app.post('/api/projects/:id/desk/rows', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, solar_type FROM projects WHERE id = ?').get(projectId) as { id: number; solar_type?: string } | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const b = req.body || {};
  const maxOrder = (
    db.prepare('SELECT COALESCE(MAX(source_order), 0) AS mx FROM solar_desk_feasibility_rows WHERE project_id = ?').get(projectId) as any
  )?.mx || 0;
  const now = new Date().toISOString();
  const visitMode = b.visit_mode === 'physical' || Number(b.physical_visit_done) === 1 ? 'physical' : 'desk';
  const physicalDone = visitMode === 'physical' || Number(b.physical_visit_done) === 1 ? 1 : 0;
  const rowTrack: SolarTrackKey =
    b.track === 'CAPEX' || b.track === 'OPEX'
      ? b.track
      : String(proj.solar_type || '').toUpperCase() === 'CAPEX'
        ? 'CAPEX'
        : 'OPEX';
  const ppaSelected = b.ppa_selected !== undefined ? (b.ppa_selected === false || Number(b.ppa_selected) === 0 ? 0 : 1) : 1;
  const info = db
    .prepare(
      `INSERT INTO solar_desk_feasibility_rows
       (project_id, division, district, site_name, building_name, roof_area_sqft, existing_solar, existing_solar_condition, avg_monthly_bill_bdt, remarks, source_order, visit_mode, physical_visit_done, track, ppa_selected, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      projectId,
      String(b.division || '').trim(),
      String(b.district || '').trim(),
      String(b.site_name || '').trim(),
      String(b.building_name || '').trim(),
      Math.max(0, Number(b.roof_area_sqft) || 0),
      String(b.existing_solar || 'No').toLowerCase() === 'yes' ? 'Yes' : 'No',
      String(b.existing_solar_condition || '').trim(),
      b.avg_monthly_bill_bdt ? Math.max(0, Number(b.avg_monthly_bill_bdt) || 0) : null,
      String(b.remarks || '').trim(),
      maxOrder + 1,
      visitMode,
      physicalDone,
      rowTrack,
      ppaSelected,
      now,
      now
    );
  const newId = Number(info.lastInsertRowid);
  let autoSynced = false;
  if (physicalDone === 1) {
    autoSynced = autoSyncDeskRowToSurvey(projectId, newId).synced;
  }
  scheduleDriveSnapshot('desk_row_added');
  res.status(201).json({ ok: true, id: newId, autoSynced });
});

app.put('/api/projects/:id/desk/rows/:rowId', (req, res) => {
  const projectId = Number(req.params.id);
  const rowId = Number(req.params.rowId);
  const existing = db
    .prepare('SELECT * FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?')
    .get(rowId, projectId) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Initial Study row not found.' });
    return;
  }
  const b = req.body || {};
  const nextPhysicalDone =
    b.physical_visit_done !== undefined
      ? (b.physical_visit_done === true || Number(b.physical_visit_done) === 1 ? 1 : 0)
      : Number(existing.physical_visit_done || 0);
  const nextVisitMode =
    b.visit_mode !== undefined
      ? (b.visit_mode === 'physical' ? 'physical' : 'desk')
      : nextPhysicalDone === 1
        ? 'physical'
        : String(existing.visit_mode || 'desk');
  const nextTrack: SolarTrackKey =
    b.track === 'CAPEX' || b.track === 'OPEX'
      ? b.track
      : existing.track === 'CAPEX'
        ? 'CAPEX'
        : 'OPEX';
  const nextPpaSelected =
    b.ppa_selected !== undefined
      ? (b.ppa_selected === false || Number(b.ppa_selected) === 0 ? 0 : 1)
      : Number(existing.ppa_selected ?? 1);

  db.prepare(
    `UPDATE solar_desk_feasibility_rows
     SET division=?, district=?, site_name=?, building_name=?, roof_area_sqft=?,
         existing_solar=?, existing_solar_condition=?, avg_monthly_bill_bdt=?, remarks=?,
         visit_mode=?, physical_visit_done=?, is_excluded=?, excluded_reason=?, track=?, ppa_selected=?, updated_at=?
     WHERE id=? AND project_id=?`
  ).run(
    b.division !== undefined ? String(b.division).trim() : existing.division,
    b.district !== undefined ? String(b.district).trim() : existing.district,
    b.site_name !== undefined ? String(b.site_name).trim() : existing.site_name,
    b.building_name !== undefined ? String(b.building_name).trim() : existing.building_name,
    b.roof_area_sqft !== undefined ? Math.max(0, Number(b.roof_area_sqft) || 0) : existing.roof_area_sqft,
    b.existing_solar !== undefined ? (String(b.existing_solar).toLowerCase() === 'yes' ? 'Yes' : 'No') : existing.existing_solar,
    b.existing_solar_condition !== undefined ? String(b.existing_solar_condition).trim() : existing.existing_solar_condition,
    b.avg_monthly_bill_bdt !== undefined
      ? b.avg_monthly_bill_bdt === '' || b.avg_monthly_bill_bdt === null
        ? null
        : Math.max(0, Number(b.avg_monthly_bill_bdt) || 0)
      : existing.avg_monthly_bill_bdt,
    b.remarks !== undefined ? String(b.remarks).trim() : existing.remarks,
    nextVisitMode,
    nextPhysicalDone,
    b.is_excluded !== undefined ? (b.is_excluded === true || Number(b.is_excluded) === 1 ? 1 : 0) : Number(existing.is_excluded || 0),
    b.excluded_reason !== undefined ? String(b.excluded_reason).trim() : String(existing.excluded_reason || ''),
    nextTrack,
    nextPpaSelected,
    new Date().toISOString(),
    rowId,
    projectId
  );

  let autoSynced = false;
  if (nextPhysicalDone === 1 && Number(existing.is_excluded) !== 1 && Number(b.is_excluded ?? 0) !== 1) {
    autoSynced = autoSyncDeskRowToSurvey(projectId, rowId).synced;
  }
  scheduleDriveSnapshot('desk_row_updated');
  res.json({ ok: true, autoSynced });
});

app.post('/api/projects/:id/desk/add-survey-building', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db
    .prepare('SELECT id, solar_assumptions_json FROM projects WHERE id = ?')
    .get(projectId) as { id: number; solar_assumptions_json?: string } | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }

  const b = req.body || {};
  const siteName = String(b.site_name || '').trim();
  const buildingName = String(b.building_name || '').trim();
  if (!siteName || !buildingName) {
    res.status(400).json({ error: 'Site name and Building name are required.' });
    return;
  }

  const areaMode: 'measured' | 'other_common' = b.area_mode === 'other_common' ? 'other_common' : 'measured';
  const nsFt = b.ns_ft !== undefined && b.ns_ft !== '' && b.ns_ft !== null ? Number(b.ns_ft) : null;
  const ewFt = b.ew_ft !== undefined && b.ew_ft !== '' && b.ew_ft !== null ? Number(b.ew_ft) : null;
  const rawArea = Number(b.roof_area_sqft) || 0;
  const effectiveArea =
    areaMode === 'measured' && nsFt && ewFt && nsFt > 0 && ewFt > 0
      ? Math.round(nsFt * ewFt * 100) / 100
      : Math.round(Math.max(0, rawArea) * 100) / 100;

  if (effectiveArea <= 0) {
    res.status(400).json({ error: 'Enter a valid roof area (sq ft) or N-S × E-W dimensions.' });
    return;
  }

  const division = String(b.division || '').trim();
  const district = String(b.district || '').trim();
  const commonPresetLabel = String(b.common_preset_label || '').trim();
  const roofType = ['RCC', 'Tin Shed', 'Concrete + Tin', 'Other'].includes(b.roof_type) ? b.roof_type : 'RCC';
  const baseRemarks = String(b.remarks || '').trim();
  const now = new Date().toISOString();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  db.exec('BEGIN');
  let txResult: { siteId: number; createdRow: any; bCode: string; d: ReturnType<typeof sanitizeSolarBuildingPayload> };
  try {
    const existingSites = db
      .prepare('SELECT id, site_name FROM project_sites WHERE project_id = ?')
      .all(projectId) as Array<{ id: number; site_name: string }>;
    const matchedSite = existingSites.find((s) => norm(s.site_name) === norm(siteName));
    let siteId = matchedSite?.id || 0;
    if (!siteId) {
      const sCode = `S${String(existingSites.length + 1).padStart(2, '0')}`;
      const siteInfo = db
        .prepare(
          `INSERT INTO project_sites (project_id, site_code, site_name, division, district, location, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?)`
        )
        .run(projectId, sCode, siteName, division, district, district, now);
      siteId = Number(siteInfo.lastInsertRowid);
    }

    const roofBlocks =
      areaMode === 'other_common'
        ? [
            {
              id: `cmn_${Date.now()}`,
              label: commonPresetLabel
                ? `Other — ${commonPresetLabel}`
                : 'Other — Common Estimated Measurement',
              ns_ft: null,
              ew_ft: null,
              area_sqft: effectiveArea,
              manual_override: true,
            },
          ]
        : areaMode === 'measured' && nsFt && ewFt && nsFt > 0 && ewFt > 0
          ? [
              {
                id: `blk_${Date.now()}`,
                label: 'Part 1',
                ns_ft: nsFt,
                ew_ft: ewFt,
                area_sqft: effectiveArea,
                manual_override: false,
              },
            ]
          : [
              {
                id: `blk_${Date.now()}`,
                label: 'Zone 1 (Measured Total)',
                ns_ft: null,
                ew_ft: null,
                area_sqft: effectiveArea,
                manual_override: true,
              },
            ];

    const revisionNote =
      areaMode === 'other_common'
        ? `Other (Common Estimated Measurement${commonPresetLabel ? `: ${commonPresetLabel}` : ''}) — pending actual physical measurement.`
        : `Entered directly into Survey (${nsFt && ewFt ? `${nsFt}×${ewFt} ft = ` : ''}${effectiveArea} sq ft).`;
    const mergedRemarks =
      areaMode === 'other_common'
        ? [baseRemarks, 'Common measurement assumed pending site visit'].filter(Boolean).join(' | ')
        : baseRemarks;

    const d = sanitizeSolarBuildingPayload(
      {
        building_name: buildingName,
        roof_type: roofType,
        roof_blocks: roofBlocks,
        total_usable_area_sqft: effectiveArea,
        data_status: areaMode === 'other_common' ? 'Approx' : 'Measured',
        revision_status: 'Survey Draft',
        revision_note: revisionNote,
        remarks: mergedRemarks,
      },
      proj.solar_assumptions_json
    );

    const bCountRow = db
      .prepare('SELECT COUNT(*) as cnt FROM solar_buildings WHERE site_id = ?')
      .get(siteId) as { cnt: number };
    const bCode = `B${String((bCountRow?.cnt || 0) + 1).padStart(2, '0')}`;
    const initialHistory = JSON.stringify([
      {
        date: now.slice(0, 10),
        status: d.revision_status,
        note: d.revision_note,
        total_area_sqft: d.total_usable_area_sqft,
      },
    ]);

    const bInfo = db
      .prepare(
        `INSERT INTO solar_buildings (
          project_id, site_id, building_code, building_name, survey_date, contact_person, contact_mobile, contacts_json, gps_coords,
          building_height_ft, num_floors, roof_type, roof_access, roof_surface, roof_condition, waterproofing,
          obstacles_json, obstacles_other, photos_json, roof_blocks_json, total_usable_area_sqft, data_status,
          electrical_json, mccb_rows_json, new_power_line_json, sketch_notes, surveyor_name, surveyor_mobile, surveyor_team_json,
          panel_config_json, row_gap_note, signature_note, remarks, revision_status, revision_note, revision_history_json,
          cluster_group, manual_opex_override, override_note, net_metering_json, same_design_group, same_design_source_id,
          assigned_substation_id, assigned_generator_ids_json, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        projectId,
        siteId,
        bCode,
        d.building_name,
        d.survey_date,
        d.contact_person,
        d.contact_mobile,
        d.contacts_json,
        d.gps_coords,
        d.building_height_ft,
        d.num_floors,
        d.roof_type,
        d.roof_access,
        d.roof_surface,
        d.roof_condition,
        d.waterproofing,
        d.obstacles_json,
        d.obstacles_other,
        d.photos_json,
        d.roof_blocks_json,
        d.total_usable_area_sqft,
        d.data_status,
        d.electrical_json,
        d.mccb_rows_json,
        d.new_power_line_json,
        d.sketch_notes,
        d.surveyor_name,
        d.surveyor_mobile,
        d.surveyor_team_json,
        d.panel_config_json,
        d.row_gap_note,
        d.signature_note,
        d.remarks,
        d.revision_status,
        d.revision_note,
        initialHistory,
        d.cluster_group,
        d.manual_opex_override,
        d.override_note,
        d.net_metering_json,
        d.same_design_group || '',
        d.same_design_source_id,
        d.assigned_substation_id || '',
        d.assigned_generator_ids_json || '[]',
        now,
        now
      );
    const createdId = Number(bInfo.lastInsertRowid);
    const createdRow = db.prepare('SELECT * FROM solar_buildings WHERE id = ?').get(createdId);
    syncSolarProjectMetrics(projectId);
    db.exec('COMMIT');
    txResult = { siteId, createdRow, bCode, d };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit(
    'project',
    'desk_direct_survey_building_added',
    'solar_building',
    Number((txResult.createdRow as any)?.id || 0),
    `Added building "${txResult.d.building_name}" under "${siteName}" directly to Physical Survey (${txResult.d.total_usable_area_sqft} sq ft, ${txResult.d.data_status})`
  );
  scheduleDriveSnapshot('desk_survey_building_added');
  res.status(201).json({
    ok: true,
    siteId: txResult.siteId,
    building: txResult.createdRow,
    data_status: txResult.d.data_status,
  });
});

app.post('/api/projects/:id/desk/rows/move-track', (req, res) => {
  const projectId = Number(req.params.id);
  const targetTrack: SolarTrackKey = req.body?.track === 'CAPEX' ? 'CAPEX' : 'OPEX';
  const siteName = String(req.body?.site_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const rowIds = Array.isArray(req.body?.rowIds) ? req.body.rowIds.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  const now = new Date().toISOString();
  let moved = 0;
  if (rowIds.length > 0) {
    const stmt = db.prepare('UPDATE solar_desk_feasibility_rows SET track = ?, is_excluded = 0, updated_at = ? WHERE id = ? AND project_id = ?');
    for (const id of rowIds) {
      moved += Number(stmt.run(targetTrack, now, id, projectId).changes);
    }
  } else if (siteName) {
    const rows = db.prepare('SELECT id, site_name FROM solar_desk_feasibility_rows WHERE project_id = ?').all(projectId) as Array<{ id: number; site_name: string }>;
    const stmt = db.prepare('UPDATE solar_desk_feasibility_rows SET track = ?, is_excluded = 0, updated_at = ? WHERE id = ? AND project_id = ?');
    for (const r of rows) {
      if (r.site_name.trim().toLowerCase().replace(/\s+/g, ' ') === siteName) {
        moved += Number(stmt.run(targetTrack, now, r.id, projectId).changes);
      }
    }
  }
  if (moved > 0) {
    logAudit('project', 'desk_track_moved', 'project', projectId, `Moved ${moved} row(s) to ${targetTrack} track`);
    scheduleDriveSnapshot('desk_track_moved');
  }
  res.json({ ok: true, moved });
});

app.delete('/api/projects/:id/desk/rows/:rowId', (req, res) => {
  const projectId = Number(req.params.id);
  const rowId = Number(req.params.rowId);
  db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?').run(rowId, projectId);
  scheduleDriveSnapshot('desk_row_deleted');
  res.json({ ok: true });
});

app.post('/api/projects/:id/desk/rows/bulk-delete', (req, res) => {
  const projectId = Number(req.params.id);
  const rowIds = Array.isArray(req.body?.rowIds)
    ? req.body.rowIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0)
    : [];
  const siteNames = Array.isArray(req.body?.siteNames)
    ? req.body.siteNames.map((s: any) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean)
    : [];
  const trackFilter = req.body?.track === 'CAPEX' || req.body?.track === 'OPEX' ? req.body.track : null;

  if (rowIds.length === 0 && siteNames.length === 0) {
    res.status(400).json({ error: 'Select at least 1 site or row to remove.' });
    return;
  }

  let deleted = 0;
  db.exec('BEGIN');
  try {
    if (rowIds.length > 0) {
      const delRow = db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?');
      for (const id of rowIds) deleted += Number(delRow.run(id, projectId).changes);
    }
    if (siteNames.length > 0) {
      const siteSet = new Set(siteNames);
      const rows = db
        .prepare('SELECT id, site_name, track FROM solar_desk_feasibility_rows WHERE project_id = ?')
        .all(projectId) as Array<{ id: number; site_name: string; track?: string }>;
      const delRow = db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?');
      for (const r of rows) {
        if (trackFilter && String(r.track || 'OPEX').toUpperCase() !== trackFilter) continue;
        const k = String(r.site_name || '').trim().toLowerCase().replace(/\s+/g, ' ');
        if (siteSet.has(k)) deleted += Number(delRow.run(r.id, projectId).changes);
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }

  logAudit('project', 'desk_rows_bulk_deleted', 'project', projectId, `Removed ${deleted} Initial Study row(s)`);
  scheduleDriveSnapshot('desk_rows_bulk_deleted');
  res.json({ ok: true, deleted });
});

app.post('/api/projects/:id/desk/rows/resolve-duplicate', (req, res) => {
  const projectId = Number(req.params.id);
  const keepId = Number(req.body?.keepId || 0);
  const removeIds = Array.isArray(req.body?.removeIds)
    ? req.body.removeIds.map(Number).filter((n: number) => Number.isFinite(n) && n > 0 && n !== keepId)
    : [];
  const mergeFields = req.body?.mergeFields && typeof req.body.mergeFields === 'object' ? req.body.mergeFields : null;

  if (removeIds.length === 0) {
    res.status(400).json({ error: 'Select duplicate rows to resolve.' });
    return;
  }

  const now = new Date().toISOString();
  db.exec('BEGIN');
  try {
    if (keepId > 0 && mergeFields) {
      const cur = db
        .prepare('SELECT * FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?')
        .get(keepId, projectId) as Record<string, any> | undefined;
      if (cur) {
        db.prepare(
          `UPDATE solar_desk_feasibility_rows
           SET division = ?, district = ?, roof_area_sqft = ?, existing_solar = ?, existing_solar_condition = ?,
               avg_monthly_bill_bdt = ?, remarks = ?, updated_at = ?
           WHERE id = ? AND project_id = ?`
        ).run(
          mergeFields.division !== undefined ? String(mergeFields.division).trim() : cur.division,
          mergeFields.district !== undefined ? String(mergeFields.district).trim() : cur.district,
          mergeFields.roof_area_sqft !== undefined ? Math.max(0, Number(mergeFields.roof_area_sqft) || 0) : cur.roof_area_sqft,
          mergeFields.existing_solar !== undefined
            ? String(mergeFields.existing_solar).toLowerCase() === 'yes'
              ? 'Yes'
              : 'No'
            : cur.existing_solar,
          mergeFields.existing_solar_condition !== undefined
            ? String(mergeFields.existing_solar_condition).trim()
            : cur.existing_solar_condition,
          mergeFields.avg_monthly_bill_bdt !== undefined
            ? mergeFields.avg_monthly_bill_bdt === null || mergeFields.avg_monthly_bill_bdt === ''
              ? null
              : Math.max(0, Number(mergeFields.avg_monthly_bill_bdt) || 0)
            : cur.avg_monthly_bill_bdt,
          mergeFields.remarks !== undefined ? String(mergeFields.remarks).trim() : cur.remarks,
          now,
          keepId,
          projectId
        );
      }
    }
    const delStmt = db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?');
    let removed = 0;
    for (const id of removeIds) {
      removed += Number(delStmt.run(id, projectId).changes);
    }
    db.exec('COMMIT');
    logAudit('project', 'desk_duplicates_resolved', 'project', projectId, `Resolved Initial Study duplicates (removed ${removed})`);
    scheduleDriveSnapshot('desk_duplicates_resolved');
    res.json({ ok: true, removed });
  } catch (err) {
    db.exec('ROLLBACK');
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to resolve Initial Study duplicates.' });
  }
});

app.post('/api/projects/:id/desk/clear', (req, res) => {
  const projectId = Number(req.params.id);
  const password = String(req.body?.password || '');
  if (!verifyMasterPassword(password)) {
    res.status(403).json({ error: 'Invalid Master Password.' });
    return;
  }
  const info = db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE project_id = ?').run(projectId);
  logAudit('project', 'desk_rows_cleared', 'project', projectId, `Cleared ${info.changes} desk feasibility rows`);
  scheduleDriveSnapshot('desk_rows_cleared');
  res.json({ ok: true, deleted: info.changes });
});

// AI-Verified Preview for Initial Site Study Uploads (Excel, CSV, PDF, Image) with Duplicate & Diff Detection
app.post('/api/projects/:id/desk/import-preview', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, solar_type FROM projects WHERE id = ?').get(projectId) as
    | { id: number; solar_type?: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel (.xlsx/.csv), PDF, or image file.' });
    return;
  }
  const mode = String(req.body?.mode || 'append') === 'replace' ? 'replace' : 'append';
  const track: SolarTrackKey =
    req.body?.track === 'CAPEX'
      ? 'CAPEX'
      : req.body?.track === 'OPEX'
        ? 'OPEX'
        : String(proj.solar_type || '').toUpperCase() === 'CAPEX'
          ? 'CAPEX'
          : 'OPEX';

  const mime = String(req.file.mimetype || '').toLowerCase();
  const lowerName = req.file.originalname.toLowerCase();
  const isDocOrImg = mime === 'application/pdf' || lowerName.endsWith('.pdf') || mime.startsWith('image/');

  try {
    let sheetName = 'Spreadsheet';
    let detectedColumns: Array<{ field: string; headerLabel: string }> = [];
    let warnings: string[] = [];
    let rejectedCellsCount = 0;
    let aiAudit: { usedAi: boolean; status: 'verified' | 'warnings' | 'fallback'; summary: string; warnings: string[] } = {
      usedAi: false,
      status: 'fallback',
      summary: 'Verified with deterministic rules.',
      warnings: [],
    };
    let parsedRows: Array<{
      division: string;
      district: string;
      site_name: string;
      building_name: string;
      roof_area_sqft: number;
      existing_solar: string;
      existing_solar_condition: string;
      avg_monthly_bill_bdt: number | null;
      remarks: string;
      warning?: string;
    }> = [];

    if (isDocOrImg) {
      if (!process.env.GEMINI_API_KEY?.trim()) {
        res.status(400).json({ error: 'Gemini API key is required for PDF/Image site list extraction.' });
        return;
      }
      const docRes = await extractDeskSitesFromDocumentWithAi({
        base64Data: req.file.buffer.toString('base64'),
        mimeType: lowerName.endsWith('.pdf') ? 'application/pdf' : mime || 'image/jpeg',
        fileName: req.file.originalname,
      });
      sheetName = lowerName.endsWith('.pdf') ? 'PDF AI Extraction' : 'Image AI Extraction';
      parsedRows = docRes.rows;
      warnings = docRes.warnings;
      aiAudit = {
        usedAi: true,
        status: warnings.length > 0 ? 'warnings' : 'verified',
        summary: docRes.summary,
        warnings,
      };
    } else {
      const parsed = await parseDeskExcelUpload(req.file.buffer, req.file.originalname);
      sheetName = parsed.sheetName;
      detectedColumns = parsed.detectedColumns;
      warnings = parsed.warnings;
      rejectedCellsCount = parsed.rejectedCellsCount;
      aiAudit = parsed.aiAudit;
      parsedRows = parsed.rows;
    }

    const existingRows =
      mode === 'append'
        ? (db
            .prepare(
              `SELECT id, division, district, site_name, building_name, roof_area_sqft, existing_solar,
                      existing_solar_condition, avg_monthly_bill_bdt, remarks, track
               FROM solar_desk_feasibility_rows
               WHERE project_id = ?
               ORDER BY id ASC`
            )
            .all(projectId) as Array<Record<string, any>>)
            .filter((r) => String(proj.solar_type || '').toUpperCase() !== 'BOTH' || String(r.track || 'OPEX').toUpperCase() === track)
        : [];

    const normKey = (s: string) => String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
    const buildEntryKey = (division: string, district: string, siteName: string, bldName: string) =>
      `${normKey(division)}::${normKey(district)}::${normKey(siteName)}::${normKey(bldName)}`;

    const computeDeskDiffs = (
      a: { division: string; district: string; roof_area_sqft: number; existing_solar: string; existing_solar_condition: string; avg_monthly_bill_bdt: number | null; remarks: string },
      b: { division: string; district: string; roof_area_sqft: number; existing_solar: string; existing_solar_condition: string; avg_monthly_bill_bdt: number | null; remarks: string }
    ) => {
      const diffs: Array<{ field: string; label: string; existingVal: string; incomingVal: string }> = [];
      const cmpStr = (field: string, label: string, av: string, bv: string) => {
        const na = normKey(av);
        const nb = normKey(bv);
        if (na !== nb) diffs.push({ field, label, existingVal: av || '—', incomingVal: bv || '—' });
      };
      cmpStr('division', 'Division', a.division, b.division);
      cmpStr('district', 'District', a.district, b.district);
      const areaA = Math.round(Number(a.roof_area_sqft || 0) * 100) / 100;
      const areaB = Math.round(Number(b.roof_area_sqft || 0) * 100) / 100;
      if (areaA !== areaB) {
        diffs.push({
          field: 'roof_area_sqft',
          label: 'Roof Area (sq ft)',
          existingVal: areaA ? areaA.toLocaleString('en-IN') : '0',
          incomingVal: areaB ? areaB.toLocaleString('en-IN') : '0',
        });
      }
      cmpStr('existing_solar', 'Existing Solar', a.existing_solar || 'No', b.existing_solar || 'No');
      if (normKey(a.existing_solar_condition) !== normKey(b.existing_solar_condition)) {
        diffs.push({
          field: 'existing_solar_condition',
          label: 'Solar Condition',
          existingVal: a.existing_solar_condition || '—',
          incomingVal: b.existing_solar_condition || '—',
        });
      }
      const billA = a.avg_monthly_bill_bdt ? Number(a.avg_monthly_bill_bdt) : 0;
      const billB = b.avg_monthly_bill_bdt ? Number(b.avg_monthly_bill_bdt) : 0;
      if (billA !== billB) {
        diffs.push({
          field: 'avg_monthly_bill_bdt',
          label: 'Avg Monthly Bill (BDT)',
          existingVal: billA ? billA.toLocaleString('en-IN') : '—',
          incomingVal: billB ? billB.toLocaleString('en-IN') : '—',
        });
      }
      if (normKey(a.remarks) !== normKey(b.remarks)) {
        diffs.push({ field: 'remarks', label: 'Remarks', existingVal: a.remarks || '—', incomingVal: b.remarks || '—' });
      }
      return diffs;
    };

    const existingMap = new Map<string, Record<string, any>>();
    for (const ex of existingRows) {
      const k = buildEntryKey(String(ex.division || ''), String(ex.district || ''), String(ex.site_name || ''), String(ex.building_name || ''));
      if (!existingMap.has(k)) existingMap.set(k, ex);
    }
    const batchSeen = new Map<string, { rowKey: string; index: number; row: (typeof parsedRows)[number] }>();

    const previewRows = parsedRows.map((r, idx) => {
      const rowKey = `desk_imp_${idx + 1}`;
      const k = buildEntryKey(String(r.division || ''), String(r.district || ''), String(r.site_name || ''), String(r.building_name || ''));
      const dbMatch = existingMap.get(k);
      const batchMatch = batchSeen.get(k);

      let duplicateType: 'none' | 'exact' | 'diff' = 'none';
      let duplicateSource: 'existing' | 'batch' | null = null;
      let duplicateTargetId: number | null = null;
      let duplicateTargetKey: string | null = null;
      let duplicateDiffs: Array<{ field: string; label: string; existingVal: string; incomingVal: string }> = [];
      let action: 'insert' | 'merge' | 'keep_separate' | 'remove' = 'insert';

      const normIncoming = {
        division: r.division || '',
        district: r.district || '',
        roof_area_sqft: Number(r.roof_area_sqft || 0),
        existing_solar: r.existing_solar || 'No',
        existing_solar_condition: r.existing_solar_condition || '',
        avg_monthly_bill_bdt: r.avg_monthly_bill_bdt ?? null,
        remarks: r.remarks || '',
      };

      if (dbMatch) {
        const diffs = computeDeskDiffs(
          {
            division: String(dbMatch.division || ''),
            district: String(dbMatch.district || ''),
            roof_area_sqft: Number(dbMatch.roof_area_sqft || 0),
            existing_solar: String(dbMatch.existing_solar || 'No'),
            existing_solar_condition: String(dbMatch.existing_solar_condition || ''),
            avg_monthly_bill_bdt: dbMatch.avg_monthly_bill_bdt != null ? Number(dbMatch.avg_monthly_bill_bdt) : null,
            remarks: String(dbMatch.remarks || ''),
          },
          normIncoming
        );
        duplicateSource = 'existing';
        duplicateTargetId = Number(dbMatch.id);
        duplicateDiffs = diffs;
        duplicateType = diffs.length === 0 ? 'exact' : 'diff';
        action = diffs.length === 0 ? 'remove' : 'merge';
      } else if (batchMatch) {
        const diffs = computeDeskDiffs(
          {
            division: batchMatch.row.division || '',
            district: batchMatch.row.district || '',
            roof_area_sqft: Number(batchMatch.row.roof_area_sqft || 0),
            existing_solar: batchMatch.row.existing_solar || 'No',
            existing_solar_condition: batchMatch.row.existing_solar_condition || '',
            avg_monthly_bill_bdt: batchMatch.row.avg_monthly_bill_bdt ?? null,
            remarks: batchMatch.row.remarks || '',
          },
          normIncoming
        );
        duplicateSource = 'batch';
        duplicateTargetKey = batchMatch.rowKey;
        duplicateDiffs = diffs;
        duplicateType = diffs.length === 0 ? 'exact' : 'diff';
        action = diffs.length === 0 ? 'remove' : 'keep_separate';
      } else {
        batchSeen.set(k, { rowKey, index: idx + 1, row: r });
      }

      return {
        rowKey,
        sourceRowNumber: idx + 1,
        include: action !== 'remove',
        ...r,
        duplicateType,
        duplicateSource,
        duplicateTargetId,
        duplicateTargetKey,
        duplicateDiffs,
        action,
      };
    });

    res.json({
      ok: true,
      fileName: req.file.originalname,
      sheetName,
      isDocument: isDocOrImg,
      detectedColumns,
      warnings,
      rejectedCellsCount,
      aiAudit,
      existingCount: existingRows.length,
      rows: previewRows,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to parse uploaded file.' });
  }
});

app.post('/api/projects/:id/desk/import-commit', (req, res) => {
  const projectId = Number(req.params.id);
  const proj = db.prepare('SELECT id, solar_type FROM projects WHERE id = ?').get(projectId) as
    | { id: number; solar_type?: string }
    | undefined;
  if (!proj) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const mode = String(req.body?.mode || 'append') === 'replace' ? 'replace' : 'append';
  const track: SolarTrackKey =
    req.body?.track === 'CAPEX'
      ? 'CAPEX'
      : req.body?.track === 'OPEX'
        ? 'OPEX'
        : String(proj.solar_type || '').toUpperCase() === 'CAPEX'
          ? 'CAPEX'
          : 'OPEX';
  const fileName = String(req.body?.fileName || 'uploaded file').trim();
  const incomingRows = Array.isArray(req.body?.rows)
    ? req.body.rows.filter((r: any) => r && r.include !== false && r.action !== 'remove')
    : [];

  if (incomingRows.length === 0) {
    res.status(400).json({ error: 'No rows selected to import.' });
    return;
  }

  const now = new Date().toISOString();
  let inserted = 0;
  let merged = 0;

  db.exec('BEGIN');
  try {
    if (mode === 'replace') {
      if (String(proj.solar_type || '').toUpperCase() === 'BOTH') {
        db.prepare("DELETE FROM solar_desk_feasibility_rows WHERE project_id = ? AND COALESCE(track, 'OPEX') = ?").run(
          projectId,
          track
        );
      } else {
        db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE project_id = ?').run(projectId);
      }
    }
    let nextOrder =
      ((db.prepare('SELECT COALESCE(MAX(source_order), 0) AS mx FROM solar_desk_feasibility_rows WHERE project_id = ?').get(projectId) as any)?.mx || 0) + 1;

    const findStmt = db.prepare('SELECT * FROM solar_desk_feasibility_rows WHERE id = ? AND project_id = ?');
    const updateStmt = db.prepare(
      `UPDATE solar_desk_feasibility_rows
       SET division = ?, district = ?, roof_area_sqft = ?, existing_solar = ?, existing_solar_condition = ?,
           avg_monthly_bill_bdt = ?, remarks = ?, updated_at = ?
       WHERE id = ? AND project_id = ?`
    );
    const insertStmt = db.prepare(
      `INSERT INTO solar_desk_feasibility_rows
       (project_id, division, district, site_name, building_name, roof_area_sqft, existing_solar, existing_solar_condition, avg_monthly_bill_bdt, remarks, source_order, track, ppa_selected, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const r of incomingRows) {
      const targetId = r.action === 'merge' && r.duplicateTargetId ? Number(r.duplicateTargetId) : 0;
      const existing = targetId > 0 ? (findStmt.get(targetId, projectId) as Record<string, any> | undefined) : undefined;
      if (existing) {
        const nextArea = Number(r.roof_area_sqft) > 0 ? Math.round(Number(r.roof_area_sqft) * 100) / 100 : Number(existing.roof_area_sqft || 0);
        const nextRemarks = [existing.remarks || '', r.remarks || '']
          .map((x) => String(x).trim())
          .filter(Boolean)
          .filter((v, i, a) => a.indexOf(v) === i)
          .join(' | ');
        updateStmt.run(
          String(r.division || '').trim() || existing.division || '',
          String(r.district || '').trim() || existing.district || '',
          nextArea,
          r.existing_solar === 'Yes' ? 'Yes' : existing.existing_solar || 'No',
          String(r.existing_solar_condition || '').trim() || existing.existing_solar_condition || '',
          r.avg_monthly_bill_bdt != null && Number(r.avg_monthly_bill_bdt) > 0
            ? Number(r.avg_monthly_bill_bdt)
            : existing.avg_monthly_bill_bdt,
          nextRemarks,
          now,
          existing.id,
          projectId
        );
        merged++;
      } else {
        insertStmt.run(
          projectId,
          String(r.division || '').trim(),
          String(r.district || '').trim(),
          String(r.site_name || '').trim(),
          String(r.building_name || '').trim(),
          Math.max(0, Number(r.roof_area_sqft) || 0),
          String(r.existing_solar || 'No').toLowerCase() === 'yes' ? 'Yes' : 'No',
          String(r.existing_solar_condition || '').trim(),
          r.avg_monthly_bill_bdt != null && Number(r.avg_monthly_bill_bdt) > 0 ? Number(r.avg_monthly_bill_bdt) : null,
          String(r.remarks || '').trim(),
          nextOrder++,
          track,
          track === 'OPEX' ? 1 : 0,
          now,
          now
        );
        inserted++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore
    }
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to commit uploaded site list.' });
    return;
  }

  logAudit(
    'project',
    'desk_excel_imported',
    'project',
    projectId,
    `Committed ${inserted} new & ${merged} merged Initial Study rows from "${fileName}" (mode: ${mode})`
  );
  scheduleDriveSnapshot('desk_excel_imported');
  res.json({ ok: true, inserted, merged, totalProcessed: inserted + merged });
});

app.post('/api/projects/:id/desk/import-excel', upload.single('file'), async (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  if (!req.file) {
    res.status(400).json({ error: 'Please upload an Excel (.xlsx) or CSV (.csv) file.' });
    return;
  }
  const mode = String(req.body?.mode || 'replace') === 'append' ? 'append' : 'replace';
  try {
    const parsed = await parseDeskExcelUpload(req.file.buffer, req.file.originalname);
    const now = new Date().toISOString();

    db.exec('BEGIN');
    try {
      if (mode === 'replace') {
        db.prepare('DELETE FROM solar_desk_feasibility_rows WHERE project_id = ?').run(projectId);
      }
      const startOrder =
        mode === 'append'
          ? ((db.prepare('SELECT COALESCE(MAX(source_order), 0) AS mx FROM solar_desk_feasibility_rows WHERE project_id = ?').get(projectId) as any)?.mx || 0)
          : 0;
      const stmt = db.prepare(
        `INSERT INTO solar_desk_feasibility_rows
         (project_id, division, district, site_name, building_name, roof_area_sqft, existing_solar, existing_solar_condition, avg_monthly_bill_bdt, remarks, source_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      );
      parsed.rows.forEach((r, idx) => {
        stmt.run(
          projectId,
          r.division,
          r.district,
          r.site_name,
          r.building_name,
          r.roof_area_sqft,
          r.existing_solar,
          r.existing_solar_condition,
          r.avg_monthly_bill_bdt,
          r.remarks,
          startOrder + idx + 1,
          now,
          now
        );
      });
      db.exec('COMMIT');
    } catch (txErr) {
      try {
        db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw txErr;
    }

    logAudit(
      'project',
      'desk_excel_imported',
      'project',
      projectId,
      `Imported ${parsed.totalParsed} desk feasibility rows from "${req.file.originalname}" (sheet: ${parsed.sheetName}, mode: ${mode})`
    );
    scheduleDriveSnapshot('desk_excel_imported');
    res.json({
      ok: true,
      sheetName: parsed.sheetName,
      importedCount: parsed.totalParsed,
      skippedEmpty: parsed.skippedEmpty,
      warnings: parsed.warnings,
      aiAudit: parsed.aiAudit,
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed to parse Excel file.' });
  }
});

app.get('/api/projects/:id/desk/template-xlsx', async (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const buf = await generateDeskTemplateExcel(project.title);
  const projShort = sanitizeFolderSegment((project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code), 24);
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${projShort}_Desk_Feasibility_Template.xlsx"`);
  res.send(buf);
});

function resolveDeskRowsForReport(projectId: number, projectSolarType: unknown, trackQuery: unknown) {
  const { rows, assumptions } = loadDeskProjectData(projectId);
  const solarTypeUpper = String(projectSolarType || '').trim().toUpperCase();
  const reqTrackUpper = String(trackQuery || '').trim().toUpperCase();
  const trackFilter: SolarTrackKey | null =
    solarTypeUpper === 'BOTH' && (reqTrackUpper === 'OPEX' || reqTrackUpper === 'CAPEX')
      ? (reqTrackUpper as SolarTrackKey)
      : null;

  let filteredRows = trackFilter
    ? rows.filter((r) => String(r.track || 'OPEX').toUpperCase() === trackFilter)
    : rows;

  let usedSurveyFallback = false;
  if (filteredRows.length === 0) {
    const usableFactor = Math.max(0.01, (assumptions.usable_pct || 70) / 100);
    const surveyRows = db
      .prepare(
        `SELECT sb.id, ps.site_name, COALESCE(ps.division, '') AS division, COALESCE(ps.location, '') AS district,
                sb.building_name, sb.total_usable_area_sqft, sb.remarks, sb.data_status, sb.site_id,
                sb.created_at, sb.updated_at
         FROM solar_buildings sb
         JOIN project_sites ps ON ps.id = sb.site_id
         WHERE sb.project_id = ?
         ORDER BY ps.id ASC, sb.id ASC`
      )
      .all(projectId) as Array<Record<string, any>>;

    if (surveyRows.length > 0 && (!trackFilter || trackFilter === 'OPEX')) {
      usedSurveyFallback = true;
      filteredRows = surveyRows.map((sb, idx) => ({
        id: Number(sb.id),
        project_id: projectId,
        division: String(sb.division || ''),
        district: String(sb.district || ''),
        site_name: String(sb.site_name || `Site ${idx + 1}`),
        building_name: String(sb.building_name || ''),
        roof_area_sqft: Math.round(((Number(sb.total_usable_area_sqft || 0)) / usableFactor) * 100) / 100,
        existing_solar: 'No',
        existing_solar_condition: '',
        avg_monthly_bill_bdt: null,
        remarks: String(sb.remarks || (sb.data_status ? `Survey (${sb.data_status})` : '')),
        source_order: idx + 1,
        promoted_site_id: Number(sb.site_id),
        promoted_building_id: Number(sb.id),
        visit_mode: 'physical',
        physical_visit_done: 1,
        baseline_dc_kw: null,
        baseline_ac_kw: null,
        baseline_area_sqft: null,
        is_excluded: 0,
        excluded_reason: '',
        ppa_selected: 1,
        ppa_status: 'pending',
        track: trackFilter || 'OPEX',
        created_at: String(sb.created_at || ''),
        updated_at: String(sb.updated_at || ''),
      }));
    }
  }

  return { rows: filteredRows, assumptions, trackFilter, usedSurveyFallback };
}

app.get('/api/projects/:id/desk/export-xlsx', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { rows, assumptions, trackFilter } = resolveDeskRowsForReport(projectId, project.solar_type, req.query.track);
    if (rows.length === 0) {
      res.status(400).json({ error: 'No site or building data found in Initial Study to generate the Initial Study Report.' });
      return;
    }
    const hqParam = req.query.hqCombinedBelowKw;
    const hqOverride =
      hqParam === 'none' || hqParam === '0'
        ? null
        : typeof hqParam === 'string' && hqParam.trim() !== '' && Number(hqParam) > 0
          ? Math.round(Number(hqParam) * 100) / 100
          : assumptions.hq_combined_billing_below_kw;
    const reportAssumptions = {
      ...assumptions,
      hq_combined_billing_below_kw: hqOverride,
      ...(trackFilter && !assumptions.title_override
        ? { title_override: `${project.title} (${trackFilter} Track) — Initial Study Report` }
        : {}),
    };
    const buf = await generateDeskWorkbookExcel(project.title, rows, reportAssumptions);
    const projShort = sanitizeFolderSegment((project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code), 24);
    const trackSuffix = trackFilter ? `_${trackFilter}` : '_OPEX_CAPEX';
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${projShort}_Initial_Study_Report${trackSuffix}.xlsx"`);
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to generate Excel workbook.' });
  }
});

app.get('/api/projects/:id/desk/export-pdf', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { rows, assumptions, trackFilter } = resolveDeskRowsForReport(projectId, project.solar_type, req.query.track);
    if (rows.length === 0) {
      res.status(400).json({ error: 'No site or building data found in Initial Study to generate the Initial Study Report.' });
      return;
    }
    const hqParam = req.query.hqCombinedBelowKw;
    const hqOverride =
      hqParam === 'none' || hqParam === '0'
        ? null
        : typeof hqParam === 'string' && hqParam.trim() !== '' && Number(hqParam) > 0
          ? Math.round(Number(hqParam) * 100) / 100
          : assumptions.hq_combined_billing_below_kw;
    const reportAssumptions = {
      ...assumptions,
      hq_combined_billing_below_kw: hqOverride,
      ...(trackFilter && !assumptions.title_override
        ? { title_override: `${project.title} (${trackFilter} Track) — Initial Study Report` }
        : {}),
    };
    const buf = await generateDeskDashboardPdf(project.title, rows, reportAssumptions);
    const projShort = sanitizeFolderSegment((project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code), 24);
    const trackSuffix = trackFilter ? `_${trackFilter}` : '';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${projShort}_Initial_Study_Report${trackSuffix}.pdf"`);
    res.send(buf);
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to generate Desk Feasibility PDF.' });
  }
});

app.post('/api/projects/:id/desk/sites/exclude', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const b = req.body || {};
  const excluded = b.excluded === true || Number(b.excluded) === 1;
  const reason = String(b.reason || '').trim().slice(0, 400);
  const rawNames: string[] = Array.isArray(b.siteNames)
    ? b.siteNames.map((n: unknown) => String(n || '').trim()).filter(Boolean)
    : [];
  if (rawNames.length === 0) {
    res.status(400).json({ error: 'Select at least 1 site.' });
    return;
  }
  if (excluded && !reason) {
    res.status(400).json({ error: 'Please write a reason/note explaining why the selected site(s) are routed to CAPEX Suggested.' });
    return;
  }
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const targetKeys = new Set(rawNames.map(norm));
  const allRows = db
    .prepare('SELECT id, site_name FROM solar_desk_feasibility_rows WHERE project_id = ?')
    .all(projectId) as Array<{ id: number; site_name: string }>;
  const now = new Date().toISOString();
  let updatedRows = 0;

  db.exec('BEGIN');
  try {
    const stmt = db.prepare(
      'UPDATE solar_desk_feasibility_rows SET is_excluded = ?, excluded_reason = ?, updated_at = ? WHERE id = ? AND project_id = ?'
    );
    for (const r of allRows) {
      if (targetKeys.has(norm(r.site_name))) {
        stmt.run(excluded ? 1 : 0, excluded ? reason : '', now, r.id, projectId);
        updatedRows++;
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    res.status(500).json({ error: (err as Error)?.message || 'Failed to update site rollout scope.' });
    return;
  }

  logAudit(
    'project',
    excluded ? 'desk_sites_excluded' : 'desk_sites_restored',
    'project',
    projectId,
    excluded
      ? `Marked ${rawNames.length} site(s) (${updatedRows} building rows) CAPEX Suggested (Hold from OPEX Rollout). Reason: ${reason}`
      : `Restored ${rawNames.length} site(s) (${updatedRows} building rows) back to OPEX Rollout`
  );
  scheduleDriveSnapshot('desk_sites_exclusion_updated');
  res.json({ ok: true, updatedSites: rawNames.length, updatedRows });
});

app.post('/api/projects/:id/desk/promote-to-physical', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, project_code FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { rows, assumptions } = loadDeskProjectData(projectId);
  const mode = String(req.body?.scope || 'feasible'); // 'feasible' | 'priority' | 'selected' | 'sites'
  const includeCapex = Boolean(req.body?.includeCapex);
  const selectedIds = new Set<number>(Array.isArray(req.body?.rowIds) ? req.body.rowIds.map(Number) : []);
  const normKey = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const selectedSiteKeys = new Set<string>(
    Array.isArray(req.body?.siteNames) ? req.body.siteNames.map((n: unknown) => normKey(String(n || ''))).filter(Boolean) : []
  );

  const targets = rows.filter((r) => {
    if (r.promoted_building_id) return false;
    if (Number(r.is_excluded) === 1 && !includeCapex) return false;
    const usable = r.roof_area_sqft * (assumptions.usable_pct / 100);
    const dcKw = usable / assumptions.sqft_per_kw_dc;
    if (mode === 'sites') return selectedSiteKeys.has(normKey(r.site_name)) && (includeCapex || dcKw >= assumptions.opex_min_kw);
    if (mode === 'selected') return selectedIds.has(r.id);
    if (mode === 'priority') return dcKw > assumptions.opex_priority_kw;
    return includeCapex || dcKw >= assumptions.opex_min_kw;
  });

  if (targets.length === 0) {
    res.json({ ok: true, sitesCreated: 0, buildingsCreated: 0, message: 'No unpromoted rows matched your selection.' });
    return;
  }

  let sitesCreated = 0;
  let buildingsCreated = 0;
  const now = new Date().toISOString();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

  db.exec('BEGIN');
  try {
    const existingSites = db
      .prepare('SELECT id, site_code, site_name FROM project_sites WHERE project_id = ?')
      .all(projectId) as Array<{ id: number; site_code: string; site_name: string }>;
    const siteMap = new Map<string, number>();
    existingSites.forEach((s) => siteMap.set(norm(s.site_name), s.id));
    let siteSeq = existingSites.length;

    const getBldgCount = (siteId: number) =>
      ((db.prepare('SELECT COUNT(*) AS c FROM solar_buildings WHERE site_id = ?').get(siteId) as any)?.c || 0) as number;

    for (const r of targets) {
      const sKey = norm(r.site_name || 'Main Site');
      let siteId = siteMap.get(sKey);
      if (!siteId) {
        siteSeq++;
        const sCode = `S-${String(siteSeq).padStart(2, '0')}`;
        const info = db
          .prepare(
            `INSERT INTO project_sites (project_id, site_code, site_name, division, district, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(projectId, sCode, r.site_name || `Site ${siteSeq}`, r.division || '', r.district || '', now);
        siteId = Number(info.lastInsertRowid);
        siteMap.set(sKey, siteId);
        sitesCreated++;
      }

      const bCount = getBldgCount(siteId) + 1;
      const bCode = `B-${String(bCount).padStart(2, '0')}`;
      const usableArea = Math.round(r.roof_area_sqft * (assumptions.usable_pct / 100) * 100) / 100;
      const blocksJson = JSON.stringify([
        { id: `desk_z1_${r.id}`, label: 'Zone 1 (Desk Est.)', ns_ft: null, ew_ft: null, area_sqft: usableArea, manual_override: true },
      ]);
      const bInfo = db
        .prepare(
          `INSERT INTO solar_buildings
           (project_id, site_id, building_code, building_name, roof_type, roof_blocks_json, total_usable_area_sqft, data_status, revision_status, revision_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'RCC', ?, ?, 'Approx', 'Survey Draft', ?, ?, ?)`
        )
        .run(
          projectId,
          siteId,
          bCode,
          r.building_name || 'Main Building',
          blocksJson,
          usableArea,
          `Promoted from Initial Study (Raw Roof: ${r.roof_area_sqft} sq ft, ${assumptions.usable_pct}% usable = ${usableArea} sq ft). Pending physical survey verification.`,
          now,
          now
        );
      const bId = Number(bInfo.lastInsertRowid);
      db.prepare(
        'UPDATE solar_desk_feasibility_rows SET promoted_site_id = ?, promoted_building_id = ?, updated_at = ? WHERE id = ?'
      ).run(siteId, bId, now, r.id);
      buildingsCreated++;
    }
    db.exec('COMMIT');
  } catch (txErr) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    res.status(500).json({ error: (txErr as Error)?.message || 'Failed to promote desk feasibility rows.' });
    return;
  }

  syncSolarProjectMetrics(projectId);
  logAudit(
    'project',
    'desk_promoted_to_physical',
    'project',
    projectId,
    `Promoted ${buildingsCreated} building(s) across ${sitesCreated} new site(s) from Initial Study into Physical Site Survey`
  );
  scheduleDriveSnapshot('desk_promoted_to_physical');
  res.json({ ok: true, sitesCreated, buildingsCreated });
});

app.post('/api/projects/:id/desk/close-initial-study', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, project_code, solar_type FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const { rows, assumptions, gate } = loadDeskProjectData(projectId);
  const now = new Date().toISOString();
  const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');
  const solarTypeUpper = String(project.solar_type || '').trim().toUpperCase();
  const isCapexProj = solarTypeUpper === 'CAPEX' || solarTypeUpper === 'BOTH';

  let sitesCreated = 0;
  let buildingsCreated = 0;
  let baselinesSnapshotted = 0;

  db.exec('BEGIN');
  try {
    // 1. Snapshot baseline DC kW & usable % on all non-excluded Initial Study rows
    const snapStmt = db.prepare(
      'UPDATE solar_desk_feasibility_rows SET baseline_dc_kw = ?, baseline_usable_pct = ?, updated_at = ? WHERE id = ?'
    );
    for (const r of rows) {
      if (Number(r.is_excluded) === 1) continue;
      if (r.baseline_dc_kw === null || r.baseline_dc_kw === undefined) {
        const dcKw = Math.round(((r.roof_area_sqft * (assumptions.usable_pct / 100)) / assumptions.sqft_per_kw_dc) * 100) / 100;
        snapStmt.run(dcKw, assumptions.usable_pct, now, r.id);
        baselinesSnapshotted++;
      }
    }

    // 2. Promote cleared non-excluded rows that fit project scope (CAPEX allows all non-excluded; OPEX promotes >= opex_min_kw OR physical_visit_done)
    const unpromotedTargets = rows.filter((r) => {
      if (r.promoted_building_id) return false;
      if (Number(r.is_excluded) === 1) return false;
      if (isCapexProj || Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical') return true;
      const usable = r.roof_area_sqft * (assumptions.usable_pct / 100);
      const dcKw = usable / assumptions.sqft_per_kw_dc;
      return dcKw >= assumptions.opex_min_kw;
    });

    const existingSites = db
      .prepare('SELECT id, site_code, site_name FROM project_sites WHERE project_id = ?')
      .all(projectId) as Array<{ id: number; site_code: string; site_name: string }>;
    const siteMap = new Map<string, number>();
    existingSites.forEach((s) => siteMap.set(norm(s.site_name), s.id));
    let siteSeq = existingSites.length;
    const getBldgCount = (siteId: number) =>
      ((db.prepare('SELECT COUNT(*) AS c FROM solar_buildings WHERE site_id = ?').get(siteId) as any)?.c || 0) as number;

    for (const r of unpromotedTargets) {
      const sKey = norm(r.site_name || 'Main Site');
      let siteId = siteMap.get(sKey);
      if (!siteId) {
        siteSeq++;
        const sCode = `S-${String(siteSeq).padStart(2, '0')}`;
        const info = db
          .prepare(
            `INSERT INTO project_sites (project_id, site_code, site_name, division, district, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          )
          .run(projectId, sCode, r.site_name || `Site ${siteSeq}`, r.division || '', r.district || '', now);
        siteId = Number(info.lastInsertRowid);
        siteMap.set(sKey, siteId);
        sitesCreated++;
      }

      const bCount = getBldgCount(siteId) + 1;
      const bCode = `B-${String(bCount).padStart(2, '0')}`;
      const isPhysicalVisited = Number(r.physical_visit_done) === 1 || r.visit_mode === 'physical';
      const usableArea = Math.round(r.roof_area_sqft * (assumptions.usable_pct / 100) * 100) / 100;
      const blocksJson = JSON.stringify([
        {
          id: `desk_z1_${r.id}`,
          label: isPhysicalVisited ? 'Zone 1 (Initial Physical Visit)' : 'Zone 1 (Initial Study Est.)',
          ns_ft: null,
          ew_ft: null,
          area_sqft: usableArea,
          manual_override: true,
        },
      ]);
      const dataStatus = isPhysicalVisited ? 'Measured' : 'Approx';
      const revNote = isPhysicalVisited
        ? `Measured during Initial Physical Visit (Raw Roof: ${r.roof_area_sqft} sq ft, ${assumptions.usable_pct}% usable = ${usableArea} sq ft).`
        : `Synced from Initial Study (Raw Roof: ${r.roof_area_sqft} sq ft, ${assumptions.usable_pct}% usable = ${usableArea} sq ft). Pending physical survey verification.`;

      const bInfo = db
        .prepare(
          `INSERT INTO solar_buildings
           (project_id, site_id, building_code, building_name, roof_type, roof_blocks_json, total_usable_area_sqft, data_status, revision_status, revision_note, created_at, updated_at)
           VALUES (?, ?, ?, ?, 'RCC', ?, ?, ?, 'Survey Draft', ?, ?, ?)`
        )
        .run(projectId, siteId, bCode, r.building_name || 'Main Building', blocksJson, usableArea, dataStatus, revNote, now, now);
      const bId = Number(bInfo.lastInsertRowid);
      db.prepare(
        'UPDATE solar_desk_feasibility_rows SET promoted_site_id = ?, promoted_building_id = ?, updated_at = ? WHERE id = ?'
      ).run(siteId, bId, now, r.id);
      buildingsCreated++;

      if (isPhysicalVisited) {
        const existingProg = db.prepare('SELECT id, stages_json FROM solar_site_progress WHERE site_id = ?').get(siteId) as any;
        if (!existingProg) {
          const stages = parseSolarStages('[]', project.solar_type).map((st) =>
            st.key === 'physical_inspection'
              ? { ...st, status: 'Submitted / Review', start_date: now.slice(0, 10) }
              : st
          );
          db.prepare(
            `INSERT INTO solar_site_progress (project_id, site_id, stages_json, maintenance_logs_json, updated_at)
             VALUES (?, ?, ?, '[]', ?)`
          ).run(projectId, siteId, JSON.stringify(stages), now);
        }
      }
    }

    // 3. Advance pipeline gate Initial Study -> Completed & Approved and Feasibility Submitted -> In Progress (unless already further)
    const nextStages = gate.stages.map((st) => {
      if (st.key === 'initial_study' || st.key === 'desk_study') {
        return {
          ...st,
          status: 'Completed & Approved' as const,
          completion_date: st.completion_date || now.slice(0, 10),
        };
      }
      if (st.key === 'feasibility_submitted' && st.status === 'Not Started') {
        return { ...st, status: 'In Progress' as const, start_date: st.start_date || now.slice(0, 10) };
      }
      return st;
    });
    const nextActiveStage =
      nextStages.find((st) => st.status === 'In Progress' || st.status === 'Submitted / Review')?.label ||
      gate.stage;

    db.prepare(
      `INSERT INTO solar_desk_gate
       (project_id, stage, custom_stages_json, initial_study_closed, initial_closed_at, contract_type, updated_at)
       VALUES (?, ?, ?, 1, ?, ?, ?)
       ON CONFLICT(project_id) DO UPDATE SET
         stage=excluded.stage,
         custom_stages_json=excluded.custom_stages_json,
         initial_study_closed=1,
         initial_closed_at=CASE WHEN solar_desk_gate.initial_closed_at = '' THEN excluded.initial_closed_at ELSE solar_desk_gate.initial_closed_at END,
         updated_at=excluded.updated_at`
    ).run(
      projectId,
      nextActiveStage,
      JSON.stringify(nextStages),
      now,
      gate.contract_type || (isCapexProj ? 'Work Order' : 'PPA'),
      now
    );

    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // ignore rollback error
    }
    res.status(500).json({ error: (err as Error)?.message || 'Failed to close Initial Study.' });
    return;
  }

  syncSolarProjectMetrics(projectId);
  logAudit(
    'project',
    'initial_study_closed',
    'project',
    projectId,
    `Closed Initial Study (snapshotted ${baselinesSnapshotted} baselines, promoted ${buildingsCreated} buildings across ${sitesCreated} sites)`
  );
  scheduleDriveSnapshot('initial_study_closed');
  res.json({
    ok: true,
    baselinesSnapshotted,
    sitesCreated,
    buildingsCreated,
    gate: loadDeskProjectData(projectId).gate,
  });
});

app.get('/api/projects/:id/solar/variance', (req, res) => {
  const projectId = Number(req.params.id);
  if (!db.prepare('SELECT id FROM projects WHERE id = ?').get(projectId)) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const variance = computeSolarBaselineVariance(projectId);
  res.json({
    projectId: variance.projectId,
    solarType: variance.solarType,
    initialStudyClosed: variance.initialStudyClosed,
    initialClosedAt: variance.initialClosedAt,
    ppaVerified: variance.ppaVerified,
    excludedCount: variance.excludedCount,
    physicalFirstCount: variance.physicalFirstCount,
    activeRowsCount: variance.activeRowsCount,
    matchedCount: variance.matchedCount,
    baselineTotalDcKw: variance.baselineTotalDcKw,
    actualMatchedDcKw: variance.actualMatchedDcKw,
    overallActualDcKw: variance.overallActualDcKw,
    overallActualAcKw: variance.overallActualAcKw,
    varianceKw: variance.varianceKw,
    variancePct: variance.variancePct,
    accuracyPct: variance.accuracyPct,
    is100PctVerified: variance.is100PctVerified,
    calibratedSuggestion: variance.calibratedSuggestion,
    comparisons: variance.comparisons,
  });
});

app.post('/api/projects/:id/solar/calibrate', (req, res) => {
  const projectId = Number(req.params.id);
  const project = db.prepare('SELECT id, solar_assumptions_json FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const variance = computeSolarBaselineVariance(projectId);
  const usablePct = Number(req.body?.usable_pct ?? variance.calibratedSuggestion?.usable_pct ?? variance.deskAssumptions.usable_pct);
  const sqftPerKwDc = Number(req.body?.sqft_per_kw_dc ?? variance.calibratedSuggestion?.sqft_per_kw_dc ?? variance.deskAssumptions.sqft_per_kw_dc);
  if (!Number.isFinite(usablePct) || usablePct <= 0 || usablePct > 100) {
    res.status(400).json({ error: 'Invalid usable roof % for calibration.' });
    return;
  }
  const now = new Date().toISOString();
  const nextDesk = normalizeDeskAssumptions({
    ...variance.deskAssumptions,
    usable_pct: usablePct,
    sqft_per_kw_dc: sqftPerKwDc,
  });
  db.prepare(
    `INSERT INTO solar_desk_assumptions
     (project_id, usable_pct, sqft_per_kw_dc, dc_ac_ratio, gen_kwh_per_kw_yr, panel_watt, opex_min_kw, special_upper_kw, opex_priority_kw, tariff_bdt_per_kwh, default_monthly_bill_bdt, hq_combined_billing_below_kw, title_override, memo_note, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET usable_pct=excluded.usable_pct, sqft_per_kw_dc=excluded.sqft_per_kw_dc, updated_at=excluded.updated_at`
  ).run(
    projectId,
    nextDesk.usable_pct,
    nextDesk.sqft_per_kw_dc,
    nextDesk.dc_ac_ratio,
    nextDesk.gen_kwh_per_kw_yr,
    nextDesk.panel_watt,
    nextDesk.opex_min_kw,
    nextDesk.special_upper_kw,
    nextDesk.opex_priority_kw,
    nextDesk.tariff_bdt_per_kwh,
    nextDesk.default_monthly_bill_bdt,
    nextDesk.hq_combined_billing_below_kw,
    nextDesk.title_override,
    nextDesk.memo_note,
    now
  );

  // Sync packing_density_sqft cleanly on main project assumptions if customized
  const projAssump = parseSolarAssumptions(project.solar_assumptions_json);
  const updatedPacking = Math.round((sqftPerKwDc / (usablePct / 100)) * 10) / 10;
  projAssump.packing_density_sqft = updatedPacking;
  db.prepare('UPDATE projects SET solar_assumptions_json = ?, updated_at = ? WHERE id = ?').run(
    JSON.stringify(projAssump),
    now,
    projectId
  );

  const snapshot = {
    calibrated_at: now,
    usable_pct: nextDesk.usable_pct,
    sqft_per_kw_dc: nextDesk.sqft_per_kw_dc,
    packing_density_sqft: updatedPacking,
    accuracy_before_pct: variance.accuracyPct,
    baseline_dc_kw: variance.baselineTotalDcKw,
    actual_dc_kw: variance.overallActualDcKw,
  };
  db.prepare(
    `INSERT INTO solar_desk_gate (project_id, stage, calibration_snapshot_json, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(project_id) DO UPDATE SET calibration_snapshot_json=excluded.calibration_snapshot_json, updated_at=excluded.updated_at`
  ).run(projectId, variance.gate.stage, JSON.stringify(snapshot), now);

  syncSolarProjectMetrics(projectId);
  logAudit(
    'project',
    'solar_calibrated',
    'project',
    projectId,
    `Calibrated project sizing assumptions (${nextDesk.usable_pct}% usable, ${updatedPacking} sq ft/kWp gross)`
  );
  scheduleDriveSnapshot('solar_calibrated');
  res.json({ ok: true, snapshot, assumptions: projAssump, deskAssumptions: nextDesk });
});

app.post('/api/projects/:id/solar/ai-audit', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT id, title, solar_type FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const variance = computeSolarBaselineVariance(projectId);
    const topDeviations = [...variance.comparisons]
      .sort((x, y) => Math.abs(y.deltaPct || 0) - Math.abs(x.deltaPct || 0))
      .slice(0, 12)
      .map((c) => ({
        siteName: c.siteName,
        buildingName: c.buildingName,
        visitMode: c.visitMode,
        baselineDcKw: c.baselineDcKw,
        actualDcKw: c.actualDcKw ?? 0,
        deltaPct: c.deltaPct ?? 0,
        dataStatus: c.dataStatus,
      }));
    const pendingStages = variance.gate.stages
      .filter((st) => st.status !== 'Completed & Approved' && st.status !== 'Skipped')
      .map((st) => `${st.label} (${st.status})`);

    const audit = await auditSolarFeasibilityWithAi({
      projectTitle: project.title,
      solarType: project.solar_type || 'OPEX',
      ppaVerified: variance.ppaVerified,
      initialStudyClosed: variance.initialStudyClosed,
      baselineTotalDcKw: variance.baselineTotalDcKw,
      actualTotalDcKw: variance.overallActualDcKw,
      actualTotalAcKw: variance.overallActualAcKw,
      variancePct: variance.variancePct,
      accuracyPct: variance.accuracyPct,
      assumptions: {
        usable_pct: variance.deskAssumptions.usable_pct,
        sqft_per_kw_dc: variance.deskAssumptions.sqft_per_kw_dc,
        dc_ac_ratio: variance.currentAssumptions.dc_ac_ratio,
        specific_yield: variance.currentAssumptions.specific_yield,
        panel_watt: variance.currentAssumptions.panel_watt,
        opex_threshold_kwp: variance.currentAssumptions.opex_threshold_kwp,
      },
      calibratedSuggestion: variance.calibratedSuggestion,
      topDeviations,
      pendingStages,
      excludedCount: variance.excludedCount,
    });

    res.json({ ok: true, audit, variance: { accuracyPct: variance.accuracyPct, variancePct: variance.variancePct, baselineTotalDcKw: variance.baselineTotalDcKw, overallActualDcKw: variance.overallActualDcKw } });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to run Gemini Solar AI Audit.' });
  }
});

app.get('/api/reports/solar/:id/sites-all/pdf', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];
    const buf = await generateSolarSiteFormPdf({ project, sites, buildings, progressRows });
    const projShort = sanitizeFolderSegment(
      (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
      24
    );
    const filename = `${projShort}_All_Site_Forms.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate site forms PDF.' });
  }
});

app.get('/api/reports/solar/:id/site/:siteId/pdf', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const siteId = Number(req.params.siteId);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];
    const site = sites.find((s) => s.id === siteId);
    if (!site) {
      res.status(404).json({ error: 'Site not found.' });
      return;
    }
    const buf = await generateSolarSiteFormPdf({ project, sites, buildings, progressRows }, siteId);
    const siteSlug = sanitizeFolderSegment(site.site_name || site.site_code || `Site_${siteId}`, 28);
    const filename = `${siteSlug}_Progress_Form.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate site form PDF.' });
  }
});

// 1-Click Combined PDF of ALL Building Solar Site Survey Forms for a single Site
app.get('/api/reports/solar/:id/site/:siteId/survey-forms-pdf', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const siteId = Number(req.params.siteId);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];
    const site = sites.find((s) => s.id === siteId);
    if (!site) {
      res.status(404).json({ error: 'Site not found.' });
      return;
    }
    const buf = await generateSolarSiteAllSurveysPdf({ project, sites, buildings, progressRows }, siteId);
    const siteSlug = sanitizeFolderSegment(site.site_name || site.site_code || `Site_${siteId}`, 28);
    const filename = `${siteSlug}_All_Survey_Forms.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate site survey forms PDF.' });
  }
});

app.get('/api/reports/solar/:id/building/:buildingId/pdf', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const buildingId = Number(req.params.buildingId);
    const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
    if (!project) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
    const buildings = db
      .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
      .all(projectId) as any[];
    const progressRows = db
      .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
      .all(projectId) as any[];
    const bldg = buildings.find((b) => b.id === buildingId);
    if (!bldg) {
      res.status(404).json({ error: 'Building not found.' });
      return;
    }
    const buf = await generateSolarBuildingSurveyPdf({ project, sites, buildings, progressRows }, buildingId);
    const bSlug = sanitizeFolderSegment(bldg.building_name || bldg.building_code || `Building_${buildingId}`, 28);
    const filename = `${bSlug}_Survey_Form.pdf`;
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(buf);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate building survey PDF.' });
  }
});

function loadComplianceCompanies() {
  try {
    return db
      .prepare(
        `SELECT id, name, company_code, company_type, registration_no, trade_license_no, contact_person, contact_number, email, address
         FROM companies
         ORDER BY name ASC`
      )
      .all() as Array<{
      id: number;
      name: string;
      company_code: string;
      company_type: string;
      registration_no: string;
      trade_license_no: string;
      contact_person: string;
      contact_number: string;
      email: string;
      address: string;
    }>;
  } catch {
    return [];
  }
}

function loadSolarReportDraftForRender(
  projectId: number,
  project: any,
  summary: ReturnType<typeof aggregateSolarProject>,
  policyRule: any
) {
  const saved = getSavedReportDraft(projectId);
  if (!saved) return null;
  const companies = loadComplianceCompanies();
  const matchedCompany =
    companies.find((c) => Number(c.id) === Number(saved.config?.companyId)) || companies[0] || null;
  const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
  const config = normalizeReportConfig(saved.config, defCfg);
  const baseSections = buildBaselineReportSections(project, summary, config, policyRule);
  const sections = normalizeReportSections(saved.sections, baseSections);
  return { config, sections };
}

function loadSolarStudioContext(projectId: number) {
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) return null;
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const progressRows = db
    .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
    .all(projectId) as any[];
  const policyRule = getActiveSolarPolicy();
  const summary = aggregateSolarProject(
    sites,
    buildings,
    progressRows,
    project.solar_assumptions_json,
    project.solar_type
  );
  return { project, sites, buildings, progressRows, policyRule, summary };
}

app.delete('/api/reports/solar/learning-memory/:memId', (req, res) => {
  try {
    const memId = Number(req.params.memId);
    if (!Number.isFinite(memId) || memId <= 0) {
      res.status(400).json({ error: 'Invalid learning rule ID.' });
      return;
    }
    deleteReportLearningMemoryItem(memId);
    logAudit('solar', 'delete_report_learning_rule', 'solar_report_learning_memory', memId, `Removed learned report style rule #${memId}`);
    res.json({ ok: true, learnedRules: getReportLearningMemory() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete learned rule.' });
  }
});

app.get('/api/reports/solar/:id/studio', (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const ctx = loadSolarStudioContext(projectId);
    if (!ctx) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { project, policyRule, summary } = ctx;
    const saved = getSavedReportDraft(projectId);
    const companies = loadComplianceCompanies();
    const matchedCompany =
      companies.find((c) => Number(c.id) === Number(saved?.config?.companyId)) || companies[0] || null;
    const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
    const config = saved ? normalizeReportConfig(saved.config, defCfg) : defCfg;
    const baseSections = buildBaselineReportSections(project, summary, config, policyRule);
    const sections = saved ? normalizeReportSections(saved.sections, baseSections) : baseSections;

    res.json({
      project: {
        id: project.id,
        title: project.title,
        project_code: project.project_code,
        solar_type: project.solar_type,
      },
      companies,
      metrics: {
        totalSites: summary.totalSites,
        totalBuildings: summary.totalBuildings,
        divisionsCount: summary.divisions.length,
        totalUsableAreaSqft: Number(summary.totalUsableAreaSqft.toFixed(2)),
        totalPanels: summary.totalPanels,
        panelWatt: summary.assumptions.panel_watt,
        totalDcKwp: Number(summary.totalDcKwp.toFixed(2)),
        totalAcKw: summary.totalAcKw,
        dcAcRatio: summary.assumptions.dc_ac_ratio,
        specificYield: summary.assumptions.specific_yield,
        year1GenKwh: summary.year1GenKwh,
        year25GenKwh: summary.year25GenKwh,
        year1Co2Tonnes: Number(summary.year1Co2Tonnes.toFixed(1)),
        tinShedBuildings: summary.tinShedBuildings,
        emsTotalUnits: summary.emsTotalUnits,
        emsTotalKw: summary.emsTotalKw,
        emsTotalKwh: summary.emsTotalKwh,
        opexSitesCount: summary.opexSitesCount,
        capexSitesCount: summary.capexSitesCount,
        bercAvgTariffBdt: policyRule?.berc_avg_retail_tariff_bdt ?? 10.63,
      },
      config,
      sections,
      hasSavedDraft: Boolean(saved),
      lastAiPrompt: saved?.lastAiPrompt || '',
      lastAudit: saved?.lastAudit || null,
      updatedAt: saved?.updatedAt || '',
      learnedRules: getReportLearningMemory(),
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load Feasibility Report Studio.' });
  }
});

app.post('/api/reports/solar/:id/studio/generate', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const ctx = loadSolarStudioContext(projectId);
    if (!ctx) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { project, policyRule, summary } = ctx;
    const companies = loadComplianceCompanies();
    const matchedCompany =
      companies.find((c) => Number(c.id) === Number(req.body?.config?.companyId)) || companies[0] || null;
    const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
    const config = normalizeReportConfig(req.body?.config || {}, defCfg);
    const learnedRules = getReportLearningMemory();

    const sections = await generateTechnicalReportWithAi({
      project,
      summary,
      config,
      policyRule,
      learnedRules,
    });
    const updatedAt = saveReportDraft(projectId, config, sections, {
      lastAiPrompt: config.customInstructions || `Generated ${config.reportModel} report with AI`,
    });
    logAudit('solar', 'ai_generate_feasibility_report', 'project', projectId, `Generated AI Technical Feasibility Report (${config.reportModel}) for "${project.title}"`);
    res.json({
      config,
      sections,
      updatedAt,
      learnedRulesUsed: learnedRules.length,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to generate AI report draft.' });
  }
});

app.post('/api/reports/solar/:id/studio/correct', async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const instruction = String(req.body?.instruction || '').trim();
    if (!instruction) {
      res.status(400).json({ error: 'Please enter a correction instruction.' });
      return;
    }
    const ctx = loadSolarStudioContext(projectId);
    if (!ctx) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { project, policyRule, summary } = ctx;
    const companies = loadComplianceCompanies();
    const matchedCompany =
      companies.find((c) => Number(c.id) === Number(req.body?.config?.companyId)) || companies[0] || null;
    const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
    const currentConfig = normalizeReportConfig(req.body?.config || {}, defCfg);
    const baseSections = buildBaselineReportSections(project, summary, currentConfig, policyRule);
    const currentSections = normalizeReportSections(req.body?.sections || {}, baseSections);
    const learnedRules = getReportLearningMemory();

    const result = await applyAiReportCorrection({
      project,
      summary,
      currentConfig,
      currentSections,
      instruction,
      policyRule,
      learnedRules,
    });
    const updatedAt = saveReportDraft(projectId, result.config, result.sections, {
      lastAiPrompt: instruction,
    });
    logAudit('solar', 'ai_correct_feasibility_report', 'project', projectId, `Applied AI correction: "${instruction.slice(0, 120)}"`);
    res.json({
      config: result.config,
      sections: result.sections,
      changeSummary: result.changeSummary,
      updatedAt,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to apply AI correction.' });
  }
});

app.post('/api/reports/solar/:id/studio/save-draft', (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const ctx = loadSolarStudioContext(projectId);
    if (!ctx) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { project, policyRule, summary } = ctx;
    const companies = loadComplianceCompanies();
    const matchedCompany =
      companies.find((c) => Number(c.id) === Number(req.body?.config?.companyId)) || companies[0] || null;
    const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
    const config = normalizeReportConfig(req.body?.config || {}, defCfg);
    const baseSections = buildBaselineReportSections(project, summary, config, policyRule);
    const sections = normalizeReportSections(req.body?.sections || {}, baseSections);
    const updatedAt = saveReportDraft(projectId, config, sections);
    res.json({ ok: true, config, sections, updatedAt });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save report draft.' });
  }
});

app.post('/api/reports/solar/:id/studio/audit-learn', upload.single('file'), async (req, res) => {
  try {
    const projectId = Number(req.params.id);
    const file = req.file;
    if (!file || !file.buffer?.length) {
      res.status(400).json({ error: 'Please upload a final edited .docx or .pdf report file.' });
      return;
    }
    const ctx = loadSolarStudioContext(projectId);
    if (!ctx) {
      res.status(404).json({ error: 'Project not found.' });
      return;
    }
    const { project, policyRule, summary } = ctx;
    const saved = getSavedReportDraft(projectId);
    const companies = loadComplianceCompanies();
    const matchedCompany =
      companies.find((c) => Number(c.id) === Number(saved?.config?.companyId)) || companies[0] || null;
    const defCfg = defaultTechnicalReportConfig(project, summary, policyRule, matchedCompany);
    const currentConfig = saved ? normalizeReportConfig(saved.config, defCfg) : defCfg;
    const baseSections = buildBaselineReportSections(project, summary, currentConfig, policyRule);
    const currentSections = saved ? normalizeReportSections(saved.sections, baseSections) : baseSections;
    const existingRules = getReportLearningMemory();

    const { audit, extractedRules } = await auditAndLearnFromFinalReport({
      project,
      summary,
      currentConfig,
      currentSections,
      fileBuffer: file.buffer,
      fileName: file.originalname || 'Final_Feasibility_Report.docx',
      mimeType: file.mimetype || '',
      existingRules,
    });

    for (const rule of extractedRules) {
      addReportLearningMemoryItem({
        ruleCategory: rule.ruleCategory,
        ruleTitle: rule.ruleTitle,
        ruleInstruction: rule.ruleInstruction,
        sourceFilename: file.originalname || '',
        sourceProjectTitle: project.title || '',
        confidence: rule.confidence,
      });
    }

    saveReportDraft(projectId, currentConfig, currentSections, { lastAudit: audit });
    const learnedRules = getReportLearningMemory();
    logAudit(
      'solar',
      'audit_learn_final_report',
      'project',
      projectId,
      `Audited "${file.originalname}" (${audit.verdict}, score ${audit.score}/100) and saved ${extractedRules.length} style rules`
    );
    res.json({
      audit,
      extractedRules,
      learnedRules,
    });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to audit and learn from final report.' });
  }
});

app.get('/api/reports/solar/:id/:format', async (req, res) => {
  const projectId = Number(req.params.id);
  const rawFmt = String(req.params.format || '').toLowerCase();
  const format: 'xlsx' | 'pdf' | 'docx' =
    rawFmt === 'xlsx' ? 'xlsx' : rawFmt === 'docx' ? 'docx' : 'pdf';
  const project = db.prepare('SELECT * FROM projects WHERE id = ?').get(projectId) as any;
  if (!project) {
    res.status(404).json({ error: 'Project not found.' });
    return;
  }
  const sites = db.prepare('SELECT * FROM project_sites WHERE project_id = ? ORDER BY id ASC').all(projectId) as any[];
  const buildings = db
    .prepare('SELECT * FROM solar_buildings WHERE project_id = ? ORDER BY site_id ASC, id ASC')
    .all(projectId) as any[];
  const progressRows = db
    .prepare('SELECT * FROM solar_site_progress WHERE project_id = ? ORDER BY site_id ASC')
    .all(projectId) as any[];

  const policyRule = getActiveSolarPolicy();
  const summaryForDraft = aggregateSolarProject(
    sites,
    buildings,
    progressRows,
    project.solar_assumptions_json,
    project.solar_type
  );
  const reportDraft = loadSolarReportDraftForRender(projectId, project, summaryForDraft, policyRule);
  const payload = { project, sites, buildings, progressRows, policyRule, reportDraft };
  const buf =
    format === 'xlsx'
      ? await generateSolarExcelWorkbook(payload)
      : format === 'docx'
        ? await generateSolarFeasibilityDocx(payload)
        : await generateSolarFeasibilityPdf(payload);

  const projShort = sanitizeFolderSegment(
    (project.short_code || '').trim() || deriveProjectShortCode(project.title, project.project_code),
    24
  );
  const filename = `${projShort}_Solar_Feasibility_${formatDateFileDmy(new Date().toISOString().slice(0, 10))}.${format}`;

  const settings = getSettings();
  const reportPath = resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.reports, filename));
  atomicWriteFile(reportPath, buf);

  logAudit('document', `generate_solar_${format}`, 'project', projectId, `Generated Solar Feasibility ${format.toUpperCase()}: ${filename}`);

  const contentType =
    format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : format === 'docx'
        ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
        : 'application/pdf';
  res.setHeader('Content-Type', contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

app.get('/api/reports/court-case/:id/:format', async (req, res) => {
  const caseId = Number(req.params.id);
  const format = req.params.format === 'docx' ? 'docx' : 'pdf';
  const courtCase = db.prepare('SELECT * FROM court_cases WHERE id = ?').get(caseId) as any;
  if (!courtCase) {
    res.status(404).json({ error: 'Court case not found.' });
    return;
  }
  const parties = db.prepare('SELECT * FROM court_case_parties WHERE case_id = ? ORDER BY id ASC').all(caseId) as any[];
  const hearings = db
    .prepare('SELECT * FROM court_case_hearings WHERE case_id = ? ORDER BY hearing_date DESC, id DESC')
    .all(caseId) as any[];
  const tasks = db.prepare('SELECT * FROM court_case_tasks WHERE case_id = ? ORDER BY id DESC').all(caseId) as any[];
  const transfers = db
    .prepare('SELECT * FROM court_case_transfers WHERE case_id = ? ORDER BY transfer_date DESC, id DESC')
    .all(caseId) as any[];
  const higherRefs = db.prepare('SELECT * FROM court_case_higher_refs WHERE case_id = ? ORDER BY id DESC').all(caseId) as any[];

  const payload = { courtCase, parties, hearings, tasks, transfers, higherRefs };
  const buf = format === 'docx' ? await generateCourtCaseDocxReport(payload) : await generateCourtCasePdfReport(payload);
  const filename = `${sanitizeFolderSegment(courtCase.case_no || courtCase.thana_case_no || courtCase.ref_no, 24)}_Case_Report_${formatDateFileDmy(new Date().toISOString().slice(0, 10))}.${format}`;

  const settings = getSettings();
  const reportPath = resolveSafeWorkspacePath(settings.workspaceDir, path.join(WORKSPACE_SUBDIRS.reports, filename));
  atomicWriteFile(reportPath, buf);

  logAudit('document', `generate_${format}_report`, 'court_case', caseId, `Generated ${format.toUpperCase()} report: ${filename}`);

  res.setHeader(
    'Content-Type',
    format === 'docx'
      ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
      : 'application/pdf'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.send(buf);
});

registerSolarQuotationRoutes(app);

// ---------- VITE / STATIC SERVING ----------
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = process.env.OFFICE_DIST_DIR
      ? path.resolve(process.env.OFFICE_DIST_DIR)
      : path.resolve(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distPath, 'index.html');
      if (!fs.existsSync(indexFile)) {
        res.status(503).send('Frontend build not found (dist/index.html missing). Please run npm run build.');
        return;
      }
      res.sendFile(indexFile);
    });
  }

  const host = process.env.HOST || '0.0.0.0';
  app.listen(PORT, host, () => {
    console.log(`Office Management server listening on http://${host}:${PORT}`);
    console.log(`  Live DB: ${DB_FILE_PATH}`);
    if (host === '0.0.0.0') {
      const lan = getLanAccessUrls(PORT);
      for (const item of lan) {
        console.log(`  LAN (${item.interfaceName}): ${item.url}`);
      }
    }
    scheduleDailyPolicyAutoCheck();
    scheduleDailyTaxSroAutoCheck();
  });
}

startServer();
