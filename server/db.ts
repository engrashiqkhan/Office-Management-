import fs from 'fs';
import path from 'path';
import { DatabaseSync } from 'node:sqlite';
import {
  atomicWriteFile,
  deriveCompanyInitials,
  deriveProjectShortCode,
  ensureWorkspaceStructure,
  resolveSafeWorkspacePath,
  WORKSPACE_SUBDIRS,
} from './workspace.ts';
import type { AppSettings } from './types.ts';
import { DEFAULT_SOLAR_TAX_SRO } from '../src/lib/solarQuotation.ts';

export const DATA_DIR = path.resolve(
  process.env.OFFICE_DATA_DIR && process.env.OFFICE_DATA_DIR.trim()
    ? process.env.OFFICE_DATA_DIR.trim()
    : path.resolve(process.cwd(), 'data')
);
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

export const DB_FILE_PATH = path.join(DATA_DIR, 'office_management.sqlite');

function isSqliteFileHealthy(filePath: string): boolean {
  let checkDb: DatabaseSync | null = null;
  try {
    checkDb = new DatabaseSync(filePath, { readOnly: true });
    const row = checkDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    return row?.integrity_check === 'ok';
  } catch {
    return false;
  } finally {
    try {
      checkDb?.close();
    } catch {
      // ignore close error
    }
  }
}

function findNewestHealthySnapshot(): string | null {
  const candidatesDirs = [
    process.env.OFFICE_WORKSPACE_DIR?.trim(),
    path.resolve(process.cwd(), 'Office Management'),
    path.resolve(process.cwd(), 'office_workspace'),
  ].filter((d): d is string => Boolean(d && d.trim()));

  const candidates: Array<{ filePath: string; score: number; mtimeMs: number }> = [];
  for (const base of candidatesDirs) {
    const snapDir = path.join(path.resolve(base), WORKSPACE_SUBDIRS.snapshots);
    if (!fs.existsSync(snapDir)) continue;
    let entries: string[] = [];
    try {
      entries = fs.readdirSync(snapDir);
    } catch {
      continue;
    }
    for (const name of entries) {
      if (!/^office_management_(?:\d{4}-\d{2}-\d{2}|latest)\.sqlite$/.test(name)) continue;
      const fullPath = path.join(snapDir, name);
      let snapDb: DatabaseSync | null = null;
      try {
        snapDb = new DatabaseSync(fullPath, { readOnly: true });
        const chk = snapDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
        if (chk?.integrity_check !== 'ok') continue;
        let score = 0;
        for (const tbl of ['companies', 'court_cases', 'projects', 'project_sites', 'audit_logs']) {
          try {
            const r = snapDb.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c?: number } | undefined;
            score += Number(r?.c || 0) * (tbl === 'audit_logs' ? 1 : 100);
          } catch {
            // table may not exist in older snapshots
          }
        }
        const stat = fs.statSync(fullPath);
        candidates.push({ filePath: fullPath, score, mtimeMs: stat.mtimeMs });
      } catch {
        // skip unreadable/corrupt snapshot
      } finally {
        try {
          snapDb?.close();
        } catch {
          // ignore
        }
      }
    }
  }

  candidates.sort((a, b) => (b.score !== a.score ? b.score - a.score : b.mtimeMs - a.mtimeMs));
  return candidates[0]?.filePath || null;
}

function openDatabaseWithAutoRecovery(dbPath: string): DatabaseSync {
  if (fs.existsSync(dbPath) && !isSqliteFileHealthy(dbPath)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backupDir = path.join(DATA_DIR, 'corrupt_backups');
    if (!fs.existsSync(backupDir)) fs.mkdirSync(backupDir, { recursive: true });
    for (const suffix of ['', '-wal', '-shm']) {
      const src = `${dbPath}${suffix}`;
      if (fs.existsSync(src)) {
        const dest = path.join(backupDir, `${path.basename(dbPath)}.${stamp}${suffix}.corrupt`);
        try {
          fs.renameSync(src, dest);
        } catch {
          try {
            fs.copyFileSync(src, dest);
            fs.unlinkSync(src);
          } catch {
            // ignore cleanup error
          }
        }
      }
    }

    const healthySnap = findNewestHealthySnapshot();
    if (healthySnap) {
      fs.copyFileSync(healthySnap, dbPath);
      console.warn(`[DB Recovery] Corrupted SQLite database replaced cleanly from snapshot: ${healthySnap}`);
    } else {
      console.warn('[DB Recovery] Corrupted SQLite database moved aside; initialized fresh database.');
    }
  }
  return new DatabaseSync(dbPath);
}

export const db = openDatabaseWithAutoRecovery(DB_FILE_PATH);

export function initDatabase(): void {
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;

    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      created_at TEXT NOT NULL,
      module TEXT NOT NULL,
      action TEXT NOT NULL,
      entity_type TEXT NOT NULL,
      entity_id TEXT NOT NULL,
      summary TEXT NOT NULL,
      details_json TEXT
    );

    CREATE TABLE IF NOT EXISTS companies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_code TEXT NOT NULL,
      name TEXT NOT NULL,
      company_type TEXT NOT NULL CHECK(company_type IN ('limited', 'proprietorship')),
      registration_no TEXT DEFAULT '',
      incorporation_date TEXT DEFAULT '',
      etin TEXT DEFAULT '',
      bin TEXT DEFAULT '',
      bank_name TEXT DEFAULT '',
      bank_account_no TEXT DEFAULT '',
      bank_branch TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      contact_number TEXT DEFAULT '',
      email TEXT DEFAULT '',
      address TEXT DEFAULT '',
      last_agm_date TEXT DEFAULT '',
      next_agm_due_date TEXT DEFAULT '',
      audit_year_end TEXT DEFAULT '',
      audit_report_due_date TEXT DEFAULT '',
      corp_tax_due_date TEXT DEFAULT '',
      aoa_tenure_years INTEGER DEFAULT 3,
      form_xii_last_updated TEXT DEFAULT '',
      form_xii_due_date TEXT DEFAULT '',
      schedule_x_last_agm_date TEXT DEFAULT '',
      vat_last_return_month TEXT DEFAULT '',
      trade_license_no TEXT DEFAULT '',
      trade_license_expiry TEXT DEFAULT '',
      personal_tax_due_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_compliance_slots (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      slot_key TEXT NOT NULL,
      title TEXT NOT NULL,
      is_core INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'pending',
      due_date TEXT DEFAULT '',
      last_updated TEXT DEFAULT '',
      reference_note TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS company_compliance_fees (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
      fee_type TEXT NOT NULL DEFAULT 'other',
      title TEXT NOT NULL,
      fiscal_year TEXT DEFAULT '',
      govt_fee_bdt REAL NOT NULL DEFAULT 0,
      professional_fee_bdt REAL NOT NULL DEFAULT 0,
      penalty_bdt REAL NOT NULL DEFAULT 0,
      total_bdt REAL NOT NULL DEFAULT 0,
      paid_amount_bdt REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'paid' CHECK(status IN ('paid', 'partial', 'unpaid')),
      due_date TEXT DEFAULT '',
      paid_date TEXT DEFAULT '',
      payment_method TEXT DEFAULT '',
      challan_ref TEXT DEFAULT '',
      receipt_no TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS court_cases (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no TEXT NOT NULL,
      case_no TEXT NOT NULL,
      case_year INTEGER NOT NULL,
      court_no TEXT NOT NULL,
      case_name TEXT NOT NULL,
      represented_side TEXT NOT NULL CHECK(represented_side IN ('badi', 'bibadi', 'both')),
      represented_party_names TEXT NOT NULL DEFAULT '',
      entry_date TEXT DEFAULT '',
      next_hearing_date TEXT DEFAULT '',
      assigned_person TEXT DEFAULT '',
      assigned_contact TEXT DEFAULT '',
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'ongoing' CHECK(status IN ('ongoing', 'stayed', 'disposed')),
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS court_case_parties (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES court_cases(id) ON DELETE CASCADE,
      role TEXT NOT NULL CHECK(role IN ('badi', 'bibadi')),
      party_name TEXT NOT NULL,
      contact_number TEXT DEFAULT '',
      is_our_client INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS court_case_hearings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES court_cases(id) ON DELETE CASCADE,
      hearing_date TEXT NOT NULL,
      task_update TEXT NOT NULL,
      next_hearing_date TEXT DEFAULT '',
      is_backfilled INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS court_case_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES court_cases(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK(category IN ('certified_copy', 'witness_notice', 'client_presence', 'court_documents', 'emergent')),
      title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'applied', 'collected', 'done')),
      due_date TEXT DEFAULT '',
      assigned_to TEXT DEFAULT '',
      contact_number TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS projects (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_code TEXT NOT NULL,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      client_name TEXT NOT NULL,
      client_contact TEXT DEFAULT '',
      company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High', 'Medium', 'Low')),
      due_date TEXT DEFAULT '',
      has_multiple_sites INTEGER NOT NULL DEFAULT 0,
      site_count INTEGER NOT NULL DEFAULT 0,
      structure_finalized INTEGER NOT NULL DEFAULT 0,
      backfill_locked INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active', 'on_hold', 'completed')),
      team_roles_json TEXT NOT NULL DEFAULT '[]',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_sites (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_code TEXT NOT NULL,
      site_name TEXT NOT NULL,
      location TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      contact_number TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS project_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_id INTEGER REFERENCES project_sites(id) ON DELETE CASCADE,
      sequence_order INTEGER NOT NULL,
      title TEXT NOT NULL,
      description TEXT DEFAULT '',
      assigned_to TEXT DEFAULT '',
      assigned_contact TEXT DEFAULT '',
      scheduled_date TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'completed')),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS task_progress_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES project_tasks(id) ON DELETE CASCADE,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_id INTEGER REFERENCES project_sites(id) ON DELETE SET NULL,
      log_date TEXT NOT NULL,
      note TEXT NOT NULL,
      outcome TEXT NOT NULL DEFAULT 'partial' CHECK(outcome IN ('partial', 'completed', 'blocked')),
      logged_by TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS instant_tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL CHECK(category IN ('office_demand', 'bank_visit', 'office_visit', 'instant')),
      requested_by TEXT DEFAULT '',
      contact_number TEXT DEFAULT '',
      assigned_to TEXT DEFAULT '',
      assigned_contact TEXT DEFAULT '',
      work_date TEXT NOT NULL,
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK(priority IN ('High', 'Medium', 'Low')),
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'completed')),
      findings TEXT DEFAULT '',
      next_step TEXT DEFAULT '',
      carry_forward_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS instant_task_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      task_id INTEGER NOT NULL REFERENCES instant_tasks(id) ON DELETE CASCADE,
      log_date TEXT NOT NULL,
      findings TEXT NOT NULL,
      next_step TEXT DEFAULT '',
      outcome TEXT NOT NULL DEFAULT 'in_progress' CHECK(outcome IN ('in_progress', 'carried_forward', 'completed')),
      next_concern_date TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS holidays (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      holiday_date TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      title_bn TEXT DEFAULT '',
      type TEXT NOT NULL DEFAULT 'govt' CHECK(type IN ('govt', 'custom')),
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS day_close_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      close_date TEXT NOT NULL,
      next_working_date TEXT NOT NULL,
      completed_items_json TEXT NOT NULL,
      partial_items_json TEXT NOT NULL,
      tomorrow_plan_json TEXT NOT NULL,
      formatted_text TEXT NOT NULL,
      image_filename TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_type TEXT NOT NULL CHECK(entity_type IN ('project', 'court_case', 'company', 'instant', 'general')),
      entity_id INTEGER NOT NULL DEFAULT 0,
      site_id INTEGER REFERENCES project_sites(id) ON DELETE SET NULL,
      doc_category TEXT NOT NULL DEFAULT 'general',
      raw_name TEXT NOT NULL,
      formatted_filename TEXT NOT NULL,
      relative_path TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      original_size_bytes INTEGER NOT NULL,
      optimized_size_bytes INTEGER NOT NULL,
      paper_target TEXT NOT NULL DEFAULT 'A4' CHECK(paper_target IN ('A4', 'Legal', 'Original')),
      optimization_mode TEXT NOT NULL DEFAULT 'print_safe_crisp',
      fallback_used INTEGER NOT NULL DEFAULT 0,
      notes TEXT DEFAULT '',
      uploaded_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS document_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entity_scope TEXT NOT NULL DEFAULT 'general',
      kind TEXT NOT NULL CHECK(kind IN ('doc_name', 'doc_category')),
      label TEXT NOT NULL,
      usage_count INTEGER NOT NULL DEFAULT 1,
      last_used_at TEXT NOT NULL,
      UNIQUE(entity_scope, kind, label)
    );

    CREATE TABLE IF NOT EXISTS court_case_transfers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES court_cases(id) ON DELETE CASCADE,
      transfer_date TEXT NOT NULL,
      from_court_level TEXT DEFAULT '',
      from_court_no TEXT DEFAULT '',
      from_case_no TEXT DEFAULT '',
      to_court_level TEXT DEFAULT '',
      to_court_no TEXT DEFAULT '',
      to_case_no TEXT DEFAULT '',
      reason TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS court_case_higher_refs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      case_id INTEGER NOT NULL REFERENCES court_cases(id) ON DELETE CASCADE,
      ref_type TEXT NOT NULL DEFAULT 'hc_stay_ref' CHECK(ref_type IN ('appeal', 'revision', 'hc_stay_ref', 'transfer_petition', 'writ')),
      higher_court_name TEXT NOT NULL DEFAULT '',
      higher_case_no TEXT NOT NULL DEFAULT '',
      filed_date TEXT DEFAULT '',
      stay_status TEXT NOT NULL DEFAULT 'none' CHECK(stay_status IN ('none', 'ad_interim_stay', 'rule_nisi', 'vacated', 'disposed', 'resumed_lower_court')),
      stay_expiry_date TEXT DEFAULT '',
      judge_wait_dates INTEGER NOT NULL DEFAULT 0,
      last_wait_date TEXT DEFAULT '',
      notes TEXT DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS legal_suggestions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      kind TEXT NOT NULL CHECK(kind IN ('case_prefix', 'court_forum', 'court_no', 'law_section')),
      code TEXT NOT NULL,
      title_en TEXT DEFAULT '',
      title_bn TEXT DEFAULT '',
      act_name TEXT DEFAULT '',
      court_forum TEXT DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      usage_count INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      UNIQUE(kind, act_name, code)
    );

    CREATE INDEX IF NOT EXISTS idx_court_cases_next_hearing ON court_cases(next_hearing_date);
    CREATE INDEX IF NOT EXISTS idx_project_tasks_project_seq ON project_tasks(project_id, sequence_order);
    CREATE INDEX IF NOT EXISTS idx_documents_entity ON documents(entity_type, entity_id);
    CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_case_transfers_case ON court_case_transfers(case_id);
    CREATE INDEX IF NOT EXISTS idx_case_higher_refs_case ON court_case_higher_refs(case_id);
    CREATE INDEX IF NOT EXISTS idx_legal_suggestions_kind ON legal_suggestions(kind, usage_count DESC);
    CREATE INDEX IF NOT EXISTS idx_compliance_fees_company ON company_compliance_fees(company_id);
  `);

  applySafeMigrations();
  tryAutoRestoreFromWorkspaceSnapshot();
  seedDefaults();
}

function ensureColumn(tableName: string, columnName: string, definitionSql: string): void {
  const tblExists = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tableName);
  if (!tblExists) return;
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{ name: string }>;
  if (!cols.some((c) => c.name === columnName)) {
    db.exec(`ALTER TABLE ${tableName} ADD COLUMN ${columnName} ${definitionSql}`);
  }
}

function applySafeMigrations(): void {
  // Lifecycle stages (upcoming -> in_progress -> completed, plus closed)
  ensureColumn('projects', 'lifecycle_stage', "TEXT NOT NULL DEFAULT 'in_progress'");
  ensureColumn('projects', 'closed_reason', "TEXT DEFAULT ''");
  db.exec(`UPDATE projects SET lifecycle_stage = 'completed' WHERE status = 'completed' AND lifecycle_stage = 'in_progress'`);

  ensureColumn('court_cases', 'lifecycle_stage', "TEXT NOT NULL DEFAULT 'in_progress'");
  ensureColumn('court_cases', 'closed_reason', "TEXT DEFAULT ''");
  db.exec(`UPDATE court_cases SET lifecycle_stage = 'completed' WHERE status = 'disposed' AND lifecycle_stage = 'in_progress'`);

  // Combined vs Site-Specific independent task scope
  ensureColumn('project_tasks', 'task_scope', "TEXT NOT NULL DEFAULT 'combined'");
  db.exec(`UPDATE project_tasks SET task_scope = 'site' WHERE site_id IS NOT NULL AND task_scope = 'combined'`);

  // Delegation & follow-up notes on progress logs
  ensureColumn('task_progress_logs', 'handover_to', "TEXT DEFAULT ''");
  ensureColumn('task_progress_logs', 'handover_contact', "TEXT DEFAULT ''");
  ensureColumn('task_progress_logs', 'followup_feedback', "TEXT DEFAULT ''");

  // Short details, Docs receipt date, Counsel Designation (Advocate/Barrister), & Support team fields on court_cases
  ensureColumn('court_cases', 'short_details', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'docs_receipt_date', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'counsel_type', "TEXT DEFAULT 'Advocate'");
  ensureColumn('court_cases', 'assistant_role', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'assistant_name', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'assistant_contact', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'assistants_json', "TEXT DEFAULT '[]'");

  // Instant Task: findings/output, next step, carry-forward concern date, and optional Case/Project link
  ensureColumn('instant_tasks', 'findings', "TEXT DEFAULT ''");
  ensureColumn('instant_tasks', 'next_step', "TEXT DEFAULT ''");
  ensureColumn('instant_tasks', 'carry_forward_date', "TEXT DEFAULT ''");
  ensureColumn('instant_tasks', 'linked_type', "TEXT NOT NULL DEFAULT 'general'");
  ensureColumn('instant_tasks', 'linked_id', 'INTEGER DEFAULT NULL');
  ensureColumn('instant_tasks', 'linked_case_task_id', 'INTEGER DEFAULT NULL');

  // Ongoing Case Tasks: custom task type label + optional link to Instant Task
  ensureColumn('court_case_tasks', 'task_type', "TEXT DEFAULT ''");
  ensureColumn('court_case_tasks', 'linked_instant_id', 'INTEGER DEFAULT NULL');

  // Migrate document_suggestions to scope-aware UNIQUE(entity_scope, kind, label) safely
  const sugCols = db.prepare('PRAGMA table_info(document_suggestions)').all() as Array<{ name: string }>;
  if (!sugCols.some((c) => c.name === 'entity_scope')) {
    const existingRows = db
      .prepare('SELECT kind, label, usage_count, last_used_at FROM document_suggestions')
      .all() as Array<{ kind: string; label: string; usage_count: number; last_used_at: string }>;

    const inferScope = (label: string): 'court_case' | 'project' | 'company' | 'instant' | 'general' => {
      const l = label.toLowerCase();
      if (
        l.includes('order') ||
        l.includes('rg ') ||
        l.includes('plaint') ||
        l.includes('petition') ||
        l.includes('written statement') ||
        l.includes('exhibit') ||
        l.includes('certified') ||
        l.includes('court') ||
        l.includes('vakalat') ||
        l.includes('bail') ||
        l.includes('decree')
      ) {
        return 'court_case';
      }
      if (
        l.includes('ppa') ||
        l.includes('mou') ||
        l.includes('clearance') ||
        l.includes('boq') ||
        l.includes('drawing') ||
        l.includes('survey') ||
        l.includes('soil') ||
        l.includes('work order') ||
        l.includes('invoice')
      ) {
        return 'project';
      }
      if (
        l.includes('incorporation') ||
        l.includes('moa') ||
        l.includes('aoa') ||
        l.includes('form xii') ||
        l.includes('schedule x') ||
        l.includes('audit') ||
        l.includes('agm') ||
        l.includes('vat') ||
        l.includes('tax') ||
        l.includes('trade license') ||
        l.includes('etin') ||
        l.includes('bin') ||
        l.includes('bank') ||
        l.includes('company') ||
        l.includes('license')
      ) {
        return 'company';
      }
      return 'general';
    };

    db.exec(`
      CREATE TABLE document_suggestions_v2 (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        entity_scope TEXT NOT NULL DEFAULT 'general',
        kind TEXT NOT NULL CHECK(kind IN ('doc_name', 'doc_category')),
        label TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 1,
        last_used_at TEXT NOT NULL,
        UNIQUE(entity_scope, kind, label)
      );
    `);
    const ins = db.prepare(
      `INSERT OR IGNORE INTO document_suggestions_v2 (entity_scope, kind, label, usage_count, last_used_at)
       VALUES (?, ?, ?, ?, ?)`
    );
    for (const r of existingRows) {
      ins.run(inferScope(r.label), r.kind, r.label, r.usage_count, r.last_used_at);
    }
    db.exec(`
      DROP TABLE document_suggestions;
      ALTER TABLE document_suggestions_v2 RENAME TO document_suggestions;
    `);
  }

  // Sync any historical task handovers where assigned_to was not yet updated on the task row
  db.exec(`
    UPDATE project_tasks
    SET
      assigned_to = COALESCE((
        SELECT tpl.handover_to FROM task_progress_logs tpl
        WHERE tpl.task_id = project_tasks.id AND tpl.handover_to != ''
        ORDER BY tpl.log_date DESC, tpl.id DESC LIMIT 1
      ), assigned_to),
      assigned_contact = COALESCE((
        SELECT tpl.handover_contact FROM task_progress_logs tpl
        WHERE tpl.task_id = project_tasks.id AND tpl.handover_to != ''
        ORDER BY tpl.log_date DESC, tpl.id DESC LIMIT 1
      ), assigned_contact)
    WHERE EXISTS (
      SELECT 1 FROM task_progress_logs tpl
      WHERE tpl.task_id = project_tasks.id AND tpl.handover_to != ''
        AND tpl.created_at >= project_tasks.updated_at
    )
  `);

  // Bangladesh court prefixes, court levels, Thana FIR fields, and High Court Company Matter AGM steps
  ensureColumn('court_cases', 'case_prefix', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'court_level', "TEXT DEFAULT 'magistrate'");
  ensureColumn('court_cases', 'thana_name', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'thana_case_no', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'thana_case_date', "TEXT DEFAULT ''");
  ensureColumn('court_cases', 'company_matter_steps_json', "TEXT DEFAULT '{}'");
  ensureColumn('court_cases', 'ni_act_steps_json', "TEXT DEFAULT '{}'");

  // Company upgrades: proprietor name + multiple bank accounts JSON
  ensureColumn('companies', 'proprietor_name', "TEXT DEFAULT ''");
  ensureColumn('companies', 'bank_accounts_json', "TEXT DEFAULT '[]'");

  // Backfill bank_accounts_json from legacy single bank columns when empty
  const legacyBankCompanies = db
    .prepare(
      `SELECT id, bank_name, bank_account_no, bank_branch, bank_accounts_json
       FROM companies
       WHERE (bank_accounts_json IS NULL OR bank_accounts_json = '' OR bank_accounts_json = '[]')
         AND (bank_name != '' OR bank_account_no != '' OR bank_branch != '')`
    )
    .all() as Array<{ id: number; bank_name: string; bank_account_no: string; bank_branch: string }>;
  if (legacyBankCompanies.length > 0) {
    const updBank = db.prepare('UPDATE companies SET bank_accounts_json = ? WHERE id = ?');
    for (const c of legacyBankCompanies) {
      updBank.run(
        JSON.stringify([
          {
            bank_name: c.bank_name || '',
            account_no: c.bank_account_no || '',
            branch: c.bank_branch || '',
            account_type: 'Current',
            is_primary: true,
          },
        ]),
        c.id
      );
    }
  }

  // Internal app-only task origin flag ('normal' vs 'urgent_order') - never printed in reports
  ensureColumn('project_tasks', 'task_origin', "TEXT NOT NULL DEFAULT 'normal'");
  ensureColumn('court_case_tasks', 'task_origin', "TEXT NOT NULL DEFAULT 'normal'");

  // Applied Laws / Sections JSON on court_cases
  ensureColumn('court_cases', 'legal_sections_json', "TEXT DEFAULT '[]'");

  // Human-readable document identifiers, RJSC Schedule X / Audited Accounts / 15m AGM ceiling, PSR, & Manual Override audit map
  ensureColumn('projects', 'short_code', "TEXT DEFAULT ''");
  ensureColumn('projects', 'solar_type', "TEXT DEFAULT ''");
  ensureColumn('projects', 'title_bn', "TEXT DEFAULT ''");
  ensureColumn('projects', 'client_name_bn', "TEXT DEFAULT ''");
  ensureColumn('projects', 'manual_overrides_json', "TEXT DEFAULT '{}'");
  ensureColumn('companies', 'name_bn', "TEXT DEFAULT ''");
  ensureColumn('companies', 'company_short_code', "TEXT DEFAULT ''");
  ensureColumn('companies', 'schedule_x_due_date', "TEXT DEFAULT ''");
  ensureColumn('companies', 'rjsc_audit_filing_due_date', "TEXT DEFAULT ''");
  ensureColumn('companies', 'agm_outer_ceiling_date', "TEXT DEFAULT ''");
  ensureColumn('companies', 'psr_verified_fy', "TEXT DEFAULT ''");
  ensureColumn('companies', 'manual_overrides_json', "TEXT DEFAULT '{}'");
  ensureColumn('court_cases', 'manual_overrides_json', "TEXT DEFAULT '{}'");

  // Bilingual Document names (English primary, optional Bangla) + Validity Year & Archive preservation
  ensureColumn('documents', 'doc_name_bn', "TEXT DEFAULT ''");
  ensureColumn('documents', 'valid_until_year', "TEXT DEFAULT ''");
  ensureColumn('documents', 'valid_until_date', "TEXT DEFAULT ''");
  ensureColumn('documents', 'is_archived', 'INTEGER NOT NULL DEFAULT 0');

  // Structured Field / Site Visit & Survey Forms (Solar, Compliance, Tax/VAT/Audit, EPC, General Meeting)
  db.exec(`
    CREATE TABLE IF NOT EXISTS project_visit_forms (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_id INTEGER REFERENCES project_sites(id) ON DELETE SET NULL,
      form_type TEXT NOT NULL DEFAULT 'solar_site_visit',
      title TEXT NOT NULL DEFAULT '',
      visit_date TEXT NOT NULL DEFAULT '',
      visited_by TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      contact_number TEXT DEFAULT '',
      location_summary TEXT DEFAULT '',
      status TEXT NOT NULL DEFAULT 'draft' CHECK(status IN ('draft', 'completed', 'approved')),
      summary TEXT DEFAULT '',
      data_json TEXT NOT NULL DEFAULT '{}',
      action_items_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_project_visit_forms_project ON project_visit_forms(project_id, visit_date DESC);
  `);

  // Solar PV Architect extensions (non-destructive additive columns & tables)
  ensureColumn('projects', 'solar_assumptions_json', "TEXT DEFAULT '{}'");
  ensureColumn('projects', 'report_ref', "TEXT DEFAULT ''");
  ensureColumn('project_sites', 'division', "TEXT DEFAULT ''");
  ensureColumn('project_sites', 'gps_coords', "TEXT DEFAULT ''");

  db.exec(`
    CREATE TABLE IF NOT EXISTS solar_buildings (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL REFERENCES project_sites(id) ON DELETE CASCADE,
      building_code TEXT DEFAULT '',
      building_name TEXT NOT NULL DEFAULT '',
      survey_date TEXT DEFAULT '',
      contact_person TEXT DEFAULT '',
      contact_mobile TEXT DEFAULT '',
      gps_coords TEXT DEFAULT '',
      building_height_ft REAL,
      num_floors INTEGER,
      roof_type TEXT NOT NULL DEFAULT 'RCC',
      roof_access TEXT DEFAULT 'Stair',
      roof_surface TEXT DEFAULT 'Flat',
      roof_condition TEXT DEFAULT 'Good',
      waterproofing TEXT DEFAULT 'Unsure',
      obstacles_json TEXT NOT NULL DEFAULT '[]',
      obstacles_other TEXT DEFAULT '',
      photos_json TEXT NOT NULL DEFAULT '[]',
      roof_blocks_json TEXT NOT NULL DEFAULT '[]',
      total_usable_area_sqft REAL NOT NULL DEFAULT 0,
      data_status TEXT NOT NULL DEFAULT 'Measured',
      electrical_json TEXT NOT NULL DEFAULT '{}',
      mccb_rows_json TEXT NOT NULL DEFAULT '[]',
      new_power_line_json TEXT NOT NULL DEFAULT '{}',
      sketch_notes TEXT DEFAULT '',
      surveyor_name TEXT DEFAULT '',
      signature_note TEXT DEFAULT '',
      remarks TEXT DEFAULT '',
      revision_status TEXT NOT NULL DEFAULT 'Survey Draft',
      revision_note TEXT DEFAULT '',
      revision_history_json TEXT NOT NULL DEFAULT '[]',
      cluster_group TEXT DEFAULT '',
      manual_opex_override INTEGER NOT NULL DEFAULT 0,
      override_note TEXT DEFAULT '',
      net_metering_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_solar_buildings_project ON solar_buildings(project_id, site_id, id);
    CREATE INDEX IF NOT EXISTS idx_solar_buildings_site ON solar_buildings(site_id);

    CREATE TABLE IF NOT EXISTS solar_site_progress (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      site_id INTEGER NOT NULL UNIQUE REFERENCES project_sites(id) ON DELETE CASCADE,
      stages_json TEXT NOT NULL DEFAULT '[]',
      verified_dc_kwp REAL,
      verified_ac_kw REAL,
      maintenance_logs_json TEXT NOT NULL DEFAULT '[]',
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_solar_site_progress_project ON solar_site_progress(project_id);

    -- Active Bangladesh Net Metering Policy & Auto-Amendment Tracker
    CREATE TABLE IF NOT EXISTS solar_policy_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      policy_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      version TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      sanctioned_load_cap_pct REAL NOT NULL DEFAULT 100,
      single_phase_eligible INTEGER NOT NULL DEFAULT 1,
      prepaid_meter_eligible INTEGER NOT NULL DEFAULT 1,
      mandatory_roof_sqft REAL NOT NULL DEFAULT 1000,
      mandatory_min_years INTEGER NOT NULL DEFAULT 20,
      maintenance_deduction_pct REAL NOT NULL DEFAULT 10,
      settlement_cycle TEXT NOT NULL DEFAULT 'Quarterly (every 3 months)',
      battery_incentive_rate_bdt REAL NOT NULL DEFAULT 10.5,
      battery_incentive_cod_deadline TEXT NOT NULL DEFAULT '2027-02-28',
      battery_incentive_valid_until TEXT NOT NULL DEFAULT '2030-02-28',
      berc_avg_retail_tariff_bdt REAL NOT NULL DEFAULT 10.63,
      equipment_standard TEXT NOT NULL,
      summary_points_json TEXT NOT NULL,
      sources_json TEXT NOT NULL DEFAULT '[]',
      last_checked_at TEXT,
      last_updated_at TEXT NOT NULL,
      auto_check_enabled INTEGER NOT NULL DEFAULT 1,
      check_status TEXT NOT NULL DEFAULT 'current',
      last_amendment_note TEXT NOT NULL DEFAULT ''
    );

    -- Pre-Survey / Google Earth Initial Desk Feasibility (kept separate from Physical Site Survey)
    CREATE TABLE IF NOT EXISTS solar_desk_feasibility_rows (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      project_id INTEGER NOT NULL,
      division TEXT NOT NULL DEFAULT '',
      district TEXT NOT NULL DEFAULT '',
      site_name TEXT NOT NULL DEFAULT '',
      building_name TEXT NOT NULL DEFAULT '',
      roof_area_sqft REAL NOT NULL DEFAULT 0,
      existing_solar TEXT NOT NULL DEFAULT 'No',
      existing_solar_condition TEXT NOT NULL DEFAULT '',
      avg_monthly_bill_bdt REAL,
      remarks TEXT NOT NULL DEFAULT '',
      source_order INTEGER NOT NULL DEFAULT 0,
      promoted_site_id INTEGER,
      promoted_building_id INTEGER,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_solar_desk_rows_proj
      ON solar_desk_feasibility_rows(project_id, source_order);

    CREATE TABLE IF NOT EXISTS solar_desk_assumptions (
      project_id INTEGER PRIMARY KEY,
      usable_pct REAL NOT NULL DEFAULT 70,
      sqft_per_kw_dc REAL NOT NULL DEFAULT 70,
      dc_ac_ratio REAL NOT NULL DEFAULT 1.2,
      gen_kwh_per_kw_yr REAL NOT NULL DEFAULT 1100,
      panel_watt REAL NOT NULL DEFAULT 650,
      opex_min_kw REAL NOT NULL DEFAULT 17,
      special_upper_kw REAL NOT NULL DEFAULT 20,
      opex_priority_kw REAL NOT NULL DEFAULT 50,
      tariff_bdt_per_kwh REAL NOT NULL DEFAULT 9.5,
      default_monthly_bill_bdt REAL,
      hq_combined_billing_below_kw REAL,
      title_override TEXT NOT NULL DEFAULT '',
      memo_note TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS solar_desk_gate (
      project_id INTEGER PRIMARY KEY,
      stage TEXT NOT NULL DEFAULT 'Desk Study',
      mou_date TEXT NOT NULL DEFAULT '',
      mou_ref TEXT NOT NULL DEFAULT '',
      ppa_date TEXT NOT NULL DEFAULT '',
      ppa_ref TEXT NOT NULL DEFAULT '',
      internal_notes TEXT NOT NULL DEFAULT '',
      is_confidential INTEGER NOT NULL DEFAULT 1,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS solar_feasibility_report_drafts (
      project_id INTEGER PRIMARY KEY,
      config_json TEXT NOT NULL DEFAULT '{}',
      sections_json TEXT NOT NULL DEFAULT '{}',
      last_ai_prompt TEXT NOT NULL DEFAULT '',
      last_audit_json TEXT NOT NULL DEFAULT '{}',
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE CASCADE
    );

    CREATE TABLE IF NOT EXISTS solar_report_learning_memory (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      rule_category TEXT NOT NULL DEFAULT 'style',
      rule_title TEXT NOT NULL,
      rule_instruction TEXT NOT NULL,
      source_filename TEXT NOT NULL DEFAULT '',
      source_project_title TEXT NOT NULL DEFAULT '',
      confidence INTEGER NOT NULL DEFAULT 100,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    -- Bangladesh Solar Tax / VAT / Import Duty SRO Registry (auto-updated separately from Net Metering)
    CREATE TABLE IF NOT EXISTS solar_tax_sro_rules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sro_key TEXT NOT NULL UNIQUE,
      sro_no TEXT NOT NULL,
      title TEXT NOT NULL,
      effective_date TEXT NOT NULL,
      hs_codes TEXT NOT NULL DEFAULT '',
      govt_duty_exempted_pct REAL NOT NULL DEFAULT 2,
      commercial_duty_pct REAL NOT NULL DEFAULT 68,
      local_supply_vat_pct REAL NOT NULL DEFAULT 7.5,
      service_install_vat_pct REAL NOT NULL DEFAULT 15,
      ait_pct REAL NOT NULL DEFAULT 5,
      summary_points_json TEXT NOT NULL DEFAULT '[]',
      sources_json TEXT NOT NULL DEFAULT '[]',
      last_checked_at TEXT,
      last_updated_at TEXT NOT NULL,
      auto_check_enabled INTEGER NOT NULL DEFAULT 1,
      check_status TEXT NOT NULL DEFAULT 'current',
      last_amendment_note TEXT NOT NULL DEFAULT ''
    );

    -- Reusable Solar Product Catalog (auto-populated from quotations for fast auto-fill & price guardrails)
    CREATE TABLE IF NOT EXISTS solar_product_catalog (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      normalized_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Equipment',
      brand_origin TEXT NOT NULL DEFAULT '',
      spec TEXT NOT NULL DEFAULT '',
      unit TEXT NOT NULL DEFAULT 'Pc',
      currency TEXT NOT NULL DEFAULT 'BDT',
      default_part TEXT NOT NULL DEFAULT 'local',
      last_unit_price REAL NOT NULL DEFAULT 0,
      default_warranty TEXT NOT NULL DEFAULT '',
      last_company_id INTEGER,
      last_company_name TEXT NOT NULL DEFAULT '',
      last_quotation_ref TEXT NOT NULL DEFAULT '',
      price_history_json TEXT NOT NULL DEFAULT '[]',
      usage_count INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_solar_prod_cat_norm
      ON solar_product_catalog(normalized_name, currency);

    -- Solar Price Quotations (supports standalone OR project-linked, 3 modes, locked SRO/FX snapshots)
    CREATE TABLE IF NOT EXISTS solar_quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      ref_no TEXT NOT NULL,
      quote_date TEXT NOT NULL,
      revision_no INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Draft',
      mode TEXT NOT NULL DEFAULT 'foreign_local',
      project_id INTEGER,
      company_id INTEGER,
      company_snapshot_json TEXT NOT NULL DEFAULT '{}',
      client_name TEXT NOT NULL DEFAULT '',
      client_designation TEXT NOT NULL DEFAULT '',
      client_org TEXT NOT NULL DEFAULT '',
      client_address TEXT NOT NULL DEFAULT '',
      client_phone TEXT NOT NULL DEFAULT '',
      client_email TEXT NOT NULL DEFAULT '',
      project_address TEXT NOT NULL DEFAULT '',
      subject TEXT NOT NULL DEFAULT '',
      intro_text TEXT NOT NULL DEFAULT '',
      capacity_kwp REAL NOT NULL DEFAULT 0,
      fx_rate_usd_bdt REAL NOT NULL DEFAULT 125,
      govt_duty_pct REAL NOT NULL DEFAULT 2,
      commercial_duty_pct REAL NOT NULL DEFAULT 68,
      show_dual_duty INTEGER NOT NULL DEFAULT 1,
      tax_mode TEXT NOT NULL DEFAULT 'exclusive',
      equipment_vat_pct REAL NOT NULL DEFAULT 7.5,
      service_vat_pct REAL NOT NULL DEFAULT 15,
      ait_pct REAL NOT NULL DEFAULT 5,
      sro_ref_no TEXT NOT NULL DEFAULT '',
      sro_snapshot_json TEXT NOT NULL DEFAULT '{}',
      options_json TEXT NOT NULL DEFAULT '[]',
      packages_json TEXT NOT NULL DEFAULT '[]',
      optional_items_json TEXT NOT NULL DEFAULT '[]',
      terms_json TEXT NOT NULL DEFAULT '{}',
      warnings_json TEXT NOT NULL DEFAULT '[]',
      export_show_company_header INTEGER NOT NULL DEFAULT 0,
      export_top_margin_mm REAL NOT NULL DEFAULT 38,
      export_bottom_margin_mm REAL NOT NULL DEFAULT 24,
      export_footer_note TEXT NOT NULL DEFAULT '',
      total_summary_bdt REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_by TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES projects(id) ON DELETE SET NULL,
      FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE SET NULL
    );

    CREATE INDEX IF NOT EXISTS idx_solar_quotations_status
      ON solar_quotations(status, updated_at);
    CREATE INDEX IF NOT EXISTS idx_solar_quotations_project
      ON solar_quotations(project_id);

    -- Immutable Quotation Revision History (R0 -> R1 -> R2...)
    CREATE TABLE IF NOT EXISTS solar_quotation_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL,
      revision_no INTEGER NOT NULL,
      revision_label TEXT NOT NULL,
      revision_reason TEXT NOT NULL DEFAULT '',
      revised_by TEXT NOT NULL DEFAULT '',
      total_summary_bdt REAL NOT NULL DEFAULT 0,
      snapshot_json TEXT NOT NULL,
      diff_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL,
      FOREIGN KEY (quotation_id) REFERENCES solar_quotations(id) ON DELETE CASCADE
    );

    CREATE INDEX IF NOT EXISTS idx_solar_quote_rev_qid
      ON solar_quotation_revisions(quotation_id, revision_no DESC);
  `);

  // Seed default active Bangladesh Solar Tax/VAT/Duty SRO baseline if missing
  const existingSro = db
    .prepare('SELECT id FROM solar_tax_sro_rules WHERE sro_key = ?')
    .get(DEFAULT_SOLAR_TAX_SRO.sro_key);
  if (!existingSro) {
    db.prepare(`
      INSERT INTO solar_tax_sro_rules (
        sro_key, sro_no, title, effective_date, hs_codes,
        govt_duty_exempted_pct, commercial_duty_pct, local_supply_vat_pct, service_install_vat_pct, ait_pct,
        summary_points_json, sources_json, last_checked_at, last_updated_at,
        auto_check_enabled, check_status, last_amendment_note
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      DEFAULT_SOLAR_TAX_SRO.sro_key,
      DEFAULT_SOLAR_TAX_SRO.sro_no,
      DEFAULT_SOLAR_TAX_SRO.title,
      DEFAULT_SOLAR_TAX_SRO.effective_date,
      DEFAULT_SOLAR_TAX_SRO.hs_codes,
      DEFAULT_SOLAR_TAX_SRO.govt_duty_exempted_pct,
      DEFAULT_SOLAR_TAX_SRO.commercial_duty_pct,
      DEFAULT_SOLAR_TAX_SRO.local_supply_vat_pct,
      DEFAULT_SOLAR_TAX_SRO.service_install_vat_pct,
      DEFAULT_SOLAR_TAX_SRO.ait_pct,
      DEFAULT_SOLAR_TAX_SRO.summary_points_json,
      DEFAULT_SOLAR_TAX_SRO.sources_json,
      null,
      new Date().toISOString(),
      DEFAULT_SOLAR_TAX_SRO.auto_check_enabled,
      DEFAULT_SOLAR_TAX_SRO.check_status,
      DEFAULT_SOLAR_TAX_SRO.last_amendment_note
    );
  }

  // Additive smart solar extensions (multiple contacts, surveyor team, custom panel size, row-gap note)
  ensureColumn('project_sites', 'contacts_json', "TEXT DEFAULT '[]'");
  ensureColumn('project_sites', 'panel_config_json', "TEXT DEFAULT '{}'");
  ensureColumn('solar_buildings', 'contacts_json', "TEXT DEFAULT '[]'");
  ensureColumn('solar_buildings', 'surveyor_mobile', "TEXT DEFAULT ''");
  ensureColumn('solar_buildings', 'surveyor_team_json', "TEXT DEFAULT '[]'");
  ensureColumn('solar_buildings', 'panel_config_json', "TEXT DEFAULT '{}'");
  ensureColumn('solar_buildings', 'row_gap_note', "TEXT DEFAULT ''");
  ensureColumn('solar_buildings', 'same_design_group', "TEXT DEFAULT ''");
  ensureColumn('solar_buildings', 'same_design_source_id', 'INTEGER');
  ensureColumn('project_sites', 'site_common_profile_json', "TEXT DEFAULT '{}'");
  ensureColumn('project_sites', 'district', "TEXT DEFAULT ''");
  ensureColumn('project_sites', 'survey_removed_at', "TEXT DEFAULT ''");
  ensureColumn('project_sites', 'survey_removed_reason', "TEXT DEFAULT ''");
  ensureColumn('solar_desk_gate', 'custom_stages_json', "TEXT DEFAULT '[]'");
  ensureColumn('solar_desk_gate', 'sample_mou_note', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'contract_type', "TEXT NOT NULL DEFAULT 'PPA'");
  ensureColumn('solar_desk_gate', 'work_order_ref', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'cod_or_handover_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'initial_study_closed', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_desk_gate', 'initial_closed_at', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'calibration_snapshot_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('solar_desk_gate', 'tracks_json', "TEXT NOT NULL DEFAULT '{}'");
  ensureColumn('solar_desk_gate', 'ppa_tenure_years', 'INTEGER');
  ensureColumn('solar_desk_gate', 'ppa_tariff_bdt', 'REAL');
  ensureColumn('solar_desk_gate', 'wo_together_with_ppa', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_desk_gate', 'capex_include_presteps', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_desk_gate', 'quotation_ref', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'quotation_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'quotation_amount_bdt', 'REAL');
  ensureColumn('solar_desk_gate', 'payment_status', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'payment_received_date', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_gate', 'payment_received_bdt', 'REAL');
  ensureColumn('solar_desk_gate', 'ppa_batches_json', "TEXT NOT NULL DEFAULT '[]'");
  ensureColumn('solar_desk_assumptions', 'hq_combined_billing_below_kw', 'REAL');
  ensureColumn('solar_desk_feasibility_rows', 'is_excluded', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_desk_feasibility_rows', 'excluded_reason', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('solar_desk_feasibility_rows', 'visit_mode', "TEXT NOT NULL DEFAULT 'desk'");
  ensureColumn('solar_desk_feasibility_rows', 'physical_visit_done', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_desk_feasibility_rows', 'baseline_dc_kw', 'REAL');
  ensureColumn('solar_desk_feasibility_rows', 'baseline_usable_pct', 'REAL');
  ensureColumn('solar_desk_feasibility_rows', 'linked_visit_form_id', 'INTEGER');
  ensureColumn('solar_desk_feasibility_rows', 'track', "TEXT NOT NULL DEFAULT 'OPEX'");
  ensureColumn('solar_desk_feasibility_rows', 'ppa_selected', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn('solar_desk_feasibility_rows', 'ppa_status', "TEXT NOT NULL DEFAULT 'pending'");
  ensureColumn('solar_desk_feasibility_rows', 'ppa_batch_id', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('documents', 'stage_key', "TEXT NOT NULL DEFAULT ''");
  ensureColumn('projects', 'sites_locked', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_buildings', 'assigned_substation_id', "TEXT DEFAULT ''");
  ensureColumn('solar_buildings', 'assigned_generator_ids_json', "TEXT DEFAULT '[]'");
  ensureColumn('solar_site_progress', 'capacity_manual_override', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('solar_site_progress', 'ac_override_note', "TEXT DEFAULT ''");

  // Additive statutory compliance workflow, submission-year & lawyer/consultant feedback columns
  ensureColumn('company_compliance_slots', 'section_group', "TEXT DEFAULT 'other'");
  ensureColumn('company_compliance_slots', 'cycle_type', "TEXT DEFAULT 'annual_submission'");
  ensureColumn('company_compliance_slots', 'submission_year', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'period_start_date', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'submitted_date', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'assigned_name', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'assigned_role', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'assigned_mobile', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'last_feedback', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'feedback_date', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'next_followup_date', "TEXT DEFAULT ''");
  ensureColumn('company_compliance_slots', 'workflow_step', "TEXT DEFAULT 'Not Started'");
  ensureColumn('company_compliance_slots', 'history_json', "TEXT DEFAULT '[]'");

  // Live synced solar summary columns on main projects table
  ensureColumn('projects', 'solar_dc_kwp', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('projects', 'solar_ac_kw', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('projects', 'solar_panel_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn('projects', 'solar_area_sqft', 'REAL NOT NULL DEFAULT 0');
  ensureColumn('projects', 'solar_building_count', 'INTEGER NOT NULL DEFAULT 0');

  // Real-world Solar Panel Catalog / Library (selectable dropdown across all projects & buildings)
  db.exec(`
    CREATE TABLE IF NOT EXISTS solar_panels (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      brand TEXT NOT NULL,
      model TEXT NOT NULL,
      label TEXT NOT NULL,
      technology TEXT DEFAULT '',
      watt REAL NOT NULL,
      length_mm REAL NOT NULL,
      width_mm REAL NOT NULL,
      thickness_mm REAL DEFAULT 30,
      length_ft REAL NOT NULL,
      width_in REAL NOT NULL,
      joint_gap_in REAL NOT NULL DEFAULT 0,
      efficiency_pct REAL,
      is_builtin INTEGER NOT NULL DEFAULT 0,
      is_default INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
  `);

  const builtinPanels: Array<{
    code: string;
    brand: string;
    model: string;
    label: string;
    technology: string;
    watt: number;
    length_mm: number;
    width_mm: number;
    thickness_mm: number;
    length_ft: number;
    width_in: number;
    joint_gap_in: number;
    efficiency_pct: number | null;
    is_default: number;
  }> = [
    {
      code: 'EXCEL-REF-650',
      brand: 'Standard Reference',
      model: 'Excel Sheet 650W (8 ft × 46 in)',
      label: 'Standard 650W Reference (8 ft × 46 in)',
      technology: 'Mono PERC (Excel Preview spec)',
      watt: 650,
      length_mm: 2438,
      width_mm: 1168,
      thickness_mm: 35,
      length_ft: 8.0,
      width_in: 46.0,
      joint_gap_in: 0,
      efficiency_pct: 21.0,
      is_default: 1,
    },
    {
      code: 'LONGI-LR5-72HTH-585',
      brand: 'LONGi',
      model: 'Hi-MO 6 LR5-72HTH-585M',
      label: 'LONGi Hi-MO 6 585W',
      technology: 'HPBC Mono (144-cell)',
      watt: 585,
      length_mm: 2278,
      width_mm: 1134,
      thickness_mm: 35,
      length_ft: 7.47,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 22.6,
      is_default: 0,
    },
    {
      code: 'LONGI-LR7-72HGD-600',
      brand: 'LONGi',
      model: 'Hi-MO 7 LR7-72HGD-600M',
      label: 'LONGi Hi-MO 7 600W Bifacial',
      technology: 'HPDC/TOPCon Bifacial (144-cell)',
      watt: 600,
      length_mm: 2382,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 7.81,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 22.9,
      is_default: 0,
    },
    {
      code: 'JINKO-JKM585N-72HL4',
      brand: 'Jinko Solar',
      model: 'Tiger Neo JKM585N-72HL4',
      label: 'Jinko Tiger Neo 585W',
      technology: 'N-type TOPCon (144-cell)',
      watt: 585,
      length_mm: 2278,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 7.47,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 22.65,
      is_default: 0,
    },
    {
      code: 'JINKO-JKM610N-78HL4',
      brand: 'Jinko Solar',
      model: 'Tiger Neo JKM610N-78HL4',
      label: 'Jinko Tiger Neo 610W',
      technology: 'N-type TOPCon (156-cell)',
      watt: 610,
      length_mm: 2466,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 8.09,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 22.9,
      is_default: 0,
    },
    {
      code: 'JA-JAM72D40-585',
      brand: 'JA Solar',
      model: 'DeepBlue 4.0 Pro JAM72D40-585/MB',
      label: 'JA Solar DeepBlue 4.0 585W',
      technology: 'N-type Bifacial (144-cell)',
      watt: 585,
      length_mm: 2278,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 7.47,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 22.6,
      is_default: 0,
    },
    {
      code: 'JA-JAM72D40-600',
      brand: 'JA Solar',
      model: 'DeepBlue 4.0 Pro JAM72D40-600/MB',
      label: 'JA Solar DeepBlue 4.0 600W',
      technology: 'N-type Bifacial (144-cell)',
      watt: 600,
      length_mm: 2278,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 7.47,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 23.2,
      is_default: 0,
    },
    {
      code: 'JA-JAM66D45-630',
      brand: 'JA Solar',
      model: 'DeepBlue 4.0 Pro JAM66D45-630/LB',
      label: 'JA Solar DeepBlue 4.0 630W',
      technology: 'N-type Bifacial (132-cell)',
      watt: 630,
      length_mm: 2382,
      width_mm: 1134,
      thickness_mm: 30,
      length_ft: 7.81,
      width_in: 44.65,
      joint_gap_in: 0,
      efficiency_pct: 23.3,
      is_default: 0,
    },
    {
      code: 'CSI-CS7N-650MS',
      brand: 'Canadian Solar',
      model: 'HiKu7 CS7N-650MS',
      label: 'Canadian Solar HiKu7 650W',
      technology: 'Mono PERC (132-cell)',
      watt: 650,
      length_mm: 2384,
      width_mm: 1303,
      thickness_mm: 35,
      length_ft: 7.82,
      width_in: 51.3,
      joint_gap_in: 0,
      efficiency_pct: 20.9,
      is_default: 0,
    },
    {
      code: 'CSI-CS7N-650MB-AG',
      brand: 'Canadian Solar',
      model: 'BiHiKu7 CS7N-650MB-AG',
      label: 'Canadian Solar BiHiKu7 650W Bifacial',
      technology: 'Bifacial Dual-Glass (132-cell)',
      watt: 650,
      length_mm: 2384,
      width_mm: 1303,
      thickness_mm: 35,
      length_ft: 7.82,
      width_in: 51.3,
      joint_gap_in: 0,
      efficiency_pct: 20.9,
      is_default: 0,
    },
    {
      code: 'TRINA-NEG21C-700',
      brand: 'Trina Solar',
      model: 'Vertex N TSM-NEG21C.20-700W',
      label: 'Trina Vertex N 700W Bifacial',
      technology: 'N-type i-TOPCon (132-cell)',
      watt: 700,
      length_mm: 2384,
      width_mm: 1303,
      thickness_mm: 33,
      length_ft: 7.82,
      width_in: 51.3,
      joint_gap_in: 0,
      efficiency_pct: 22.5,
      is_default: 0,
    },
    {
      code: 'TRINA-NEG21C-720',
      brand: 'Trina Solar',
      model: 'Vertex N TSM-NEG21C.20-720W',
      label: 'Trina Vertex N 720W Bifacial',
      technology: 'N-type i-TOPCon (132-cell)',
      watt: 720,
      length_mm: 2384,
      width_mm: 1303,
      thickness_mm: 33,
      length_ft: 7.82,
      width_in: 51.3,
      joint_gap_in: 0,
      efficiency_pct: 23.2,
      is_default: 0,
    },
  ];

  const insPanelStmt = db.prepare(`
    INSERT OR IGNORE INTO solar_panels (
      code, brand, model, label, technology, watt, length_mm, width_mm, thickness_mm,
      length_ft, width_in, joint_gap_in, efficiency_pct, is_builtin, is_default, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const seedNow = new Date().toISOString();
  for (const p of builtinPanels) {
    insPanelStmt.run(
      p.code,
      p.brand,
      p.model,
      p.label,
      p.technology,
      p.watt,
      p.length_mm,
      p.width_mm,
      p.thickness_mm,
      p.length_ft,
      p.width_in,
      p.joint_gap_in,
      p.efficiency_pct,
      p.is_default,
      seedNow
    );
  }

  const defaultPolicyPoints = [
    'Inverter AC capacity cap expanded from 70% to 100% of sanctioned load (higher allowed with special-capacity committee approval).',
    'Single-phase LT consumers and prepaid/smart-meter accounts are now eligible for Net Metering.',
    'Mandatory rooftop solar (Dec 2025 circular): New electricity connections with >= 1,000 sq ft usable roof area must install net-metered solar for min. 20 years.',
    'Quarterly settlement of surplus energy exports (with applicable 10% distribution/maintenance deduction per current utility framework).',
    'Optional battery-backed export incentive: Tk 10.50/kWh for surplus exported energy on qualifying systems commissioned by 28 Feb 2027 (valid through 28 Feb 2030, quarterly bank payout).',
    'All modules, inverters, and batteries must be SREDA & BSTI approved (IEC compliant) and consumer accounts must have zero unpaid electricity dues.',
    'Under OPEX model, consumer-investor PPA must be executed before filing net metering application; utility net meter cost borne by applicant/OPEX provider.',
  ];
  const defaultPolicySources = [
    { title: 'Power Division — Bangladesh', url: 'https://powerdivision.gov.bd' },
    { title: 'SREDA — Sustainable & Renewable Energy Development Authority', url: 'https://sreda.gov.bd' },
    { title: 'BERC — Bangladesh Energy Regulatory Commission', url: 'https://berc.org.bd' },
  ];
  db.prepare(`
    INSERT OR IGNORE INTO solar_policy_rules (
      policy_key, title, version, effective_date,
      sanctioned_load_cap_pct, single_phase_eligible, prepaid_meter_eligible,
      mandatory_roof_sqft, mandatory_min_years, maintenance_deduction_pct,
      settlement_cycle, battery_incentive_rate_bdt, battery_incentive_cod_deadline,
      battery_incentive_valid_until, berc_avg_retail_tariff_bdt,
      equipment_standard, summary_points_json, sources_json,
      last_checked_at, last_updated_at, auto_check_enabled, check_status, last_amendment_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'current', ?)
  `).run(
    'bd_nem_active',
    'Bangladesh Net Metering Guidelines 2025',
    'NEM-2025.12 (Rev. Dec 2025)',
    '2025-12-31',
    100,
    1,
    1,
    1000,
    20,
    10,
    'Quarterly (every 3 months)',
    10.5,
    '2027-02-28',
    '2030-02-28',
    10.63,
    'SREDA & BSTI approved modules, inverters, and batteries (IEC compliant)',
    JSON.stringify(defaultPolicyPoints),
    JSON.stringify(defaultPolicySources),
    null,
    seedNow,
    'Seeded with Power Division / SREDA Net Metering Guidelines 2025 & Dec 2025 mandatory rooftop solar circular.'
  );

  // Backfill company_short_code & project short_code where blank so existing records have readable document identifiers immediately
  const blankCompanies = db.prepare("SELECT id, name FROM companies WHERE company_short_code = '' OR company_short_code IS NULL").all() as Array<{ id: number; name: string }>;
  if (blankCompanies.length > 0) {
    const upd = db.prepare('UPDATE companies SET company_short_code = ? WHERE id = ?');
    for (const c of blankCompanies) {
      upd.run(deriveCompanyInitials(c.name), c.id);
    }
  }
  const blankProjects = db.prepare("SELECT id, title, project_code FROM projects WHERE short_code = '' OR short_code IS NULL").all() as Array<{ id: number; title: string; project_code: string }>;
  if (blankProjects.length > 0) {
    const updP = db.prepare('UPDATE projects SET short_code = ? WHERE id = ?');
    for (const p of blankProjects) {
      updP.run(deriveProjectShortCode(p.title, p.project_code), p.id);
    }
  }
}

export function generateAutoCode(prefix: 'PRJ' | 'CMP' | 'REF', table: 'projects' | 'companies' | 'court_cases', column: string): string {
  const now = new Date();
  const ym = `${String(now.getFullYear()).slice(-2)}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const base = `${prefix}-${ym}-`;
  const row = db.prepare(`SELECT COUNT(*) as cnt FROM ${table}`).get() as { cnt: number };
  let seq = (row?.cnt || 0) + 1;
  for (let i = 0; i < 500; i++) {
    const candidate = `${base}${String(seq).padStart(3, '0')}`;
    const exists = db.prepare(`SELECT 1 FROM ${table} WHERE ${column} = ?`).get(candidate);
    if (!exists) return candidate;
    seq++;
  }
  return `${base}${Date.now().toString().slice(-4)}`;
}

export function saveDocumentSuggestion(
  kind: 'doc_name' | 'doc_category',
  label: string,
  entityScope: 'project' | 'court_case' | 'company' | 'instant' | 'general' = 'general'
): void {
  const clean = (label || '').trim();
  if (!clean) return;
  const scope = ['project', 'court_case', 'company', 'instant', 'general'].includes(entityScope)
    ? entityScope
    : 'general';
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO document_suggestions (entity_scope, kind, label, usage_count, last_used_at)
     VALUES (?, ?, ?, 1, ?)
     ON CONFLICT(entity_scope, kind, label) DO UPDATE SET usage_count = usage_count + 1, last_used_at = excluded.last_used_at`
  ).run(scope, kind, clean, now);
}

export function saveLegalSuggestion(opts: {
  kind: 'case_prefix' | 'court_forum' | 'court_no' | 'law_section';
  code: string;
  titleEn?: string;
  titleBn?: string;
  actName?: string;
  courtForum?: string;
  isSystem?: boolean;
}): void {
  const cleanCode = (opts.code || '').trim();
  if (!cleanCode) return;
  const cleanAct = (opts.actName || '').trim();
  const cleanEn = (opts.titleEn || '').trim();
  const cleanBn = (opts.titleBn || '').trim();
  const cleanForum = (opts.courtForum || '').trim();
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO legal_suggestions (kind, code, title_en, title_bn, act_name, court_forum, is_system, usage_count, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
     ON CONFLICT(kind, act_name, code) DO UPDATE SET
       usage_count = usage_count + 1,
       title_en = CASE WHEN excluded.title_en != '' THEN excluded.title_en ELSE legal_suggestions.title_en END,
       title_bn = CASE WHEN excluded.title_bn != '' THEN excluded.title_bn ELSE legal_suggestions.title_bn END,
       court_forum = CASE WHEN excluded.court_forum != '' THEN excluded.court_forum ELSE legal_suggestions.court_forum END,
       updated_at = excluded.updated_at`
  ).run(opts.kind, cleanCode, cleanEn, cleanBn, cleanAct, cleanForum, opts.isSystem ? 1 : 0, now);
}

function setSettingIfMissing(key: string, value: string): void {
  db.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)').run(key, value);
}

function seedDefaults(): void {
  const defaultWorkspace = ensureWorkspaceStructure();
  setSettingIfMissing('workspaceDir', defaultWorkspace);
  setSettingIfMissing('excludeSaturday', 'false');
  setSettingIfMissing('confirmPdfOptimization', 'true');
  setSettingIfMissing('defaultPaperTarget', 'A4');
  setSettingIfMissing('defaultOptimizationMode', 'print_safe_crisp');
  setSettingIfMissing('languageDefault', 'en');
  setSettingIfMissing('defaultPriority', 'Medium');
  setSettingIfMissing('autoTransferOnHandover', 'true');
  setSettingIfMissing('showContactsInReport', 'true');
  setSettingIfMissing('showHearingSuggestions', 'true');
  setSettingIfMissing('autoCleanSpelling', 'true');
  setSettingIfMissing('nbrPersonalTaxMonthDay', '11-30');
  setSettingIfMissing('lastSnapshotAt', '');
  setSettingIfMissing('lastSnapshotPath', '');
  setSettingIfMissing('lastSnapshotStatus', '');

  // Seed key Bangladesh Government Holidays for 2026 & 2027 if empty
  const countRow = db.prepare('SELECT COUNT(*) as cnt FROM holidays').get() as { cnt: number };
  if (countRow.cnt === 0) {
    const bdHolidays: Array<[string, string, string]> = [
      ['2026-02-21', 'Shaheed Day & International Mother Language Day', 'শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস'],
      ['2026-03-26', 'Independence & National Day', 'স্বাধীনতা ও জাতীয় দিবস'],
      ['2026-04-14', 'Pohela Boishakh (Bengali New Year)', 'পহেলা বৈশাখ'],
      ['2026-05-01', 'May Day', 'মে দিবস'],
      ['2026-08-05', 'July Mass Uprising Day', 'জুলাই গণঅভ্যুত্থান দিবস'],
      ['2026-12-16', 'Victory Day', 'বিজয় দিবস'],
      ['2026-12-25', 'Christmas Day', 'বড়দিন'],
      ['2027-02-21', 'Shaheed Day & International Mother Language Day', 'শহীদ দিবস ও আন্তর্জাতিক মাতৃভাষা দিবস'],
      ['2027-03-26', 'Independence & National Day', 'স্বাধীনতা ও জাতীয় দিবস'],
      ['2027-04-14', 'Pohela Boishakh (Bengali New Year)', 'পহেলা বৈশাখ'],
      ['2027-05-01', 'May Day', 'মে দিবস'],
      ['2027-12-16', 'Victory Day', 'বিজয় দিবস'],
      ['2027-12-25', 'Christmas Day', 'বড়দিন'],
    ];
    const now = new Date().toISOString();
    const insertHoliday = db.prepare(
      'INSERT OR IGNORE INTO holidays (holiday_date, title, title_bn, type, created_at) VALUES (?, ?, ?, ?, ?)'
    );
    for (const [d, en, bn] of bdHolidays) {
      insertHoliday.run(d, en, bn, 'govt', now);
    }
  }

  // Seed distinct, module-scoped document name & category suggestions non-destructively
  const now = new Date().toISOString();
  const insertSug = db.prepare(
    'INSERT OR IGNORE INTO document_suggestions (entity_scope, kind, label, usage_count, last_used_at) VALUES (?, ?, ?, 1, ?)'
  );
  const scopedSeeds: Array<{
    scope: 'court_case' | 'project' | 'company' | 'instant' | 'general';
    names: string[];
    categories: string[];
  }> = [
    {
      scope: 'court_case',
      names: [
        'Order Copy',
        'RG Copy',
        'Plaint / Arzi',
        'Written Statement (WS)',
        'Vakalatnama',
        'Hearing Certified Copy',
        'Exhibit / Evidence',
        'Hazira / Time Petition',
        'Legal Notice',
        'Affidavit',
        'Judgment / Decree',
      ],
      categories: [
        'Court Order Copy',
        'RG Copy',
        'Petition / Plaint / WS',
        'Certified Copy',
        'Exhibit / Evidence',
        'Legal Notice',
        'Judgment & Decree',
      ],
    },
    {
      scope: 'project',
      names: [
        'PPA Agreement',
        'MoU Agreement',
        'Security Clearance',
        'Site Survey Report',
        'Soil Test Report',
        'BOQ & Cost Estimate',
        'Technical Drawing',
        'Work Order',
        'Progress Invoice',
        'Completion Certificate',
      ],
      categories: [
        'PPA / MoU / Agreement',
        'Clearance & Approval',
        'Engineering & Survey',
        'BOQ & Drawing',
        'Work Order & Billing',
        'Completion & Handover',
      ],
    },
    {
      scope: 'company',
      names: [
        'Certificate of Incorporation',
        'MOA',
        'AOA',
        'Form XII',
        'Schedule X',
        'Audit Report',
        'AGM Minutes',
        'Monthly VAT Return',
        'Corporate Tax Return',
        'Trade License',
        'eTIN Certificate',
        'BIN Certificate',
        'Bank Solvency Certificate',
      ],
      categories: [
        'Company Registration',
        'Tax / VAT Return',
        'License & Renewal',
        'Audit & AGM',
        'Bank & Finance',
      ],
    },
    {
      scope: 'instant',
      names: [
        'Desk Verification Slip',
        'Bank Pay Order Receipt',
        'Field Inspection Note',
        'Acknowledgment Receipt',
      ],
      categories: [
        'Verification & Slip',
        'Bank & Payment Receipt',
        'Field Note',
      ],
    },
    {
      scope: 'general',
      names: ['Office Memo', 'Authorization Letter', 'Meeting Minutes', 'General Agreement'],
      categories: ['General Document', 'Correspondence', 'Agreement & Memo'],
    },
  ];

  for (const grp of scopedSeeds) {
    const existingScopeCount = db
      .prepare('SELECT COUNT(*) as cnt FROM document_suggestions WHERE entity_scope = ?')
      .get(grp.scope) as { cnt: number };
    if (existingScopeCount.cnt === 0) {
      for (const n of grp.names) insertSug.run(grp.scope, 'doc_name', n, now);
      for (const c of grp.categories) insertSug.run(grp.scope, 'doc_category', c, now);
    }
  }
}

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as Array<{ key: string; value: string }>;
  const map = new Map<string, string>();
  for (const r of rows) map.set(r.key, r.value);

  const workspaceDir = ensureWorkspaceStructure(map.get('workspaceDir'));
  return {
    workspaceDir,
    excludeSaturday: map.get('excludeSaturday') === 'true',
    confirmPdfOptimization: map.get('confirmPdfOptimization') !== 'false',
    defaultPaperTarget: (map.get('defaultPaperTarget') as AppSettings['defaultPaperTarget']) || 'A4',
    defaultOptimizationMode:
      (map.get('defaultOptimizationMode') as AppSettings['defaultOptimizationMode']) || 'print_safe_crisp',
    languageDefault: map.get('languageDefault') === 'bn' ? 'bn' : 'en',
    defaultPriority: (['High', 'Medium', 'Low'].includes(map.get('defaultPriority') || '')
      ? map.get('defaultPriority')
      : 'Medium') as AppSettings['defaultPriority'],
    autoTransferOnHandover: map.get('autoTransferOnHandover') !== 'false',
    showContactsInReport: map.get('showContactsInReport') !== 'false',
    showHearingSuggestions: map.get('showHearingSuggestions') !== 'false',
    autoCleanSpelling: map.get('autoCleanSpelling') !== 'false',
    nbrPersonalTaxMonthDay: /^\d{2}-\d{2}$/.test(map.get('nbrPersonalTaxMonthDay') || '')
      ? (map.get('nbrPersonalTaxMonthDay') as string)
      : '11-30',
    lastSnapshotAt: map.get('lastSnapshotAt') || null,
    lastSnapshotPath: map.get('lastSnapshotPath') || null,
    lastSnapshotStatus: map.get('lastSnapshotStatus') || null,
  };
}

export function updateSetting(key: string, value: string): void {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function verifyWorkspaceDocuments(): {
  totalDocs: number;
  presentOnDisk: number;
  missingFiles: Array<{ id: number; formatted_filename: string; relative_path: string }>;
} {
  const settings = getSettings();
  const docs = db.prepare('SELECT id, formatted_filename, relative_path FROM documents').all() as Array<{
    id: number;
    formatted_filename: string;
    relative_path: string;
  }>;
  let presentOnDisk = 0;
  const missingFiles: Array<{ id: number; formatted_filename: string; relative_path: string }> = [];
  for (const d of docs) {
    try {
      const fullPath = resolveSafeWorkspacePath(settings.workspaceDir, d.relative_path);
      if (fs.existsSync(fullPath)) {
        presentOnDisk++;
      } else {
        missingFiles.push(d);
      }
    } catch {
      missingFiles.push(d);
    }
  }
  return { totalDocs: docs.length, presentOnDisk, missingFiles };
}

export function createDriveSnapshot(reason = 'manual'): {
  sqlitePath: string;
  jsonPath: string;
  manifestPath: string;
  timestamp: string;
} {
  const settings = getSettings();
  const snapshotsDir = path.join(settings.workspaceDir, WORKSPACE_SUBDIRS.snapshots);
  if (!fs.existsSync(snapshotsDir)) {
    fs.mkdirSync(snapshotsDir, { recursive: true });
  }

  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const dateOnly = now.toISOString().slice(0, 10);

  // Flush WAL frames cleanly before creating portable atomic SQLite snapshot
  try {
    db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  } catch {
    // Non-fatal if another reader holds transient lock; VACUUM INTO still isolates consistent snapshot
  }

  // 1. Clean atomic SQLite snapshot via VACUUM INTO (writes tmp then renames so Google Drive never sees half-written DB)
  const tmpSqlite = path.join(snapshotsDir, `.tmp_snapshot_${process.pid}_${Date.now()}.sqlite`);
  const dailySqlite = path.join(snapshotsDir, `office_management_${dateOnly}.sqlite`);
  const latestSqlite = path.join(snapshotsDir, 'office_management_latest.sqlite');

  const escapedTmp = tmpSqlite.replace(/'/g, "''");
  db.exec(`VACUUM INTO '${escapedTmp}'`);
  fs.copyFileSync(tmpSqlite, dailySqlite);
  fs.renameSync(tmpSqlite, latestSqlite);

  // 2. Clean structured JSON export (human/cloud-inspectable backup without passwords/hashes)
  const exportPayload = {
    application: 'Office Management',
    exportedAt: now.toISOString(),
    reason,
    snapshotStamp: stamp,
    companies: db.prepare('SELECT * FROM companies').all(),
    companyComplianceSlots: db.prepare('SELECT * FROM company_compliance_slots').all(),
    companyComplianceFees: db.prepare('SELECT * FROM company_compliance_fees').all(),
    courtCases: db.prepare('SELECT * FROM court_cases').all(),
    courtCaseParties: db.prepare('SELECT * FROM court_case_parties').all(),
    courtCaseHearings: db.prepare('SELECT * FROM court_case_hearings').all(),
    courtCaseTasks: db.prepare('SELECT * FROM court_case_tasks').all(),
    courtCaseTransfers: db.prepare('SELECT * FROM court_case_transfers').all(),
    courtCaseHigherRefs: db.prepare('SELECT * FROM court_case_higher_refs').all(),
    projects: db.prepare('SELECT * FROM projects').all(),
    projectSites: db.prepare('SELECT * FROM project_sites').all(),
    projectTasks: db.prepare('SELECT * FROM project_tasks').all(),
    projectVisitForms: db.prepare('SELECT * FROM project_visit_forms').all(),
    solarBuildings: db.prepare('SELECT * FROM solar_buildings').all(),
    solarSiteProgress: db.prepare('SELECT * FROM solar_site_progress').all(),
    solarDeskRows: db.prepare('SELECT * FROM solar_desk_feasibility_rows').all(),
    solarDeskAssumptions: db.prepare('SELECT * FROM solar_desk_assumptions').all(),
    solarDeskGate: db.prepare('SELECT * FROM solar_desk_gate').all(),
    taskProgressLogs: db.prepare('SELECT * FROM task_progress_logs').all(),
    instantTasks: db.prepare('SELECT * FROM instant_tasks').all(),
    instantTaskLogs: db.prepare('SELECT * FROM instant_task_logs').all(),
    holidays: db.prepare('SELECT * FROM holidays').all(),
    dayCloseLogs: db.prepare('SELECT * FROM day_close_logs').all(),
    documents: db.prepare('SELECT * FROM documents').all(),
    documentSuggestions: db.prepare('SELECT * FROM document_suggestions').all(),
    legalSuggestions: db.prepare('SELECT * FROM legal_suggestions').all(),
    auditLogs: db.prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT 500').all(),
  };

  const jsonPath = path.join(snapshotsDir, 'office_management_latest.json');
  atomicWriteFile(jsonPath, JSON.stringify(exportPayload, null, 2));

  // 3. Workspace Integrity Manifest (tracks counts + file availability for crash recovery)
  const docHealth = verifyWorkspaceDocuments();
  const manifestPayload = {
    application: 'Office Management',
    exportedAt: now.toISOString(),
    reason,
    workspaceDir: settings.workspaceDir,
    counts: {
      companies: exportPayload.companies.length,
      courtCases: exportPayload.courtCases.length,
      projects: exportPayload.projects.length,
      instantTasks: exportPayload.instantTasks.length,
      documents: docHealth.totalDocs,
      documentsPresentOnDisk: docHealth.presentOnDisk,
      missingDocuments: docHealth.missingFiles.length,
    },
    missingFiles: docHealth.missingFiles,
  };
  const manifestPath = path.join(snapshotsDir, 'workspace_manifest.json');
  atomicWriteFile(manifestPath, JSON.stringify(manifestPayload, null, 2));

  updateSetting('lastSnapshotAt', now.toISOString());
  updateSetting('lastSnapshotPath', latestSqlite);
  updateSetting('lastSnapshotStatus', `Synced (${reason})`);

  return {
    sqlitePath: latestSqlite,
    jsonPath,
    manifestPath,
    timestamp: now.toISOString(),
  };
}

export function isLocalDatabaseEmpty(): boolean {
  const pw = db.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get() as { value?: string } | undefined;
  if (pw?.value && pw.value.trim()) return false;
  for (const tbl of ['companies', 'court_cases', 'projects', 'instant_tasks', 'documents']) {
    const row = db.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number };
    if ((row?.c || 0) > 0) return false;
  }
  return true;
}

export function findBestWorkspaceSnapshot(workspaceDir: string): string | null {
  if (!workspaceDir || !workspaceDir.trim()) return null;
  const baseDir = path.resolve(workspaceDir.trim());
  const snapDir = path.join(baseDir, WORKSPACE_SUBDIRS.snapshots);
  if (!fs.existsSync(snapDir)) return null;

  const latestPath = path.join(snapDir, 'office_management_latest.sqlite');
  if (fs.existsSync(latestPath)) return latestPath;

  try {
    const dated = fs
      .readdirSync(snapDir)
      .filter((f) => /^office_management_\d{4}-\d{2}-\d{2}\.sqlite$/.test(f))
      .sort()
      .reverse();
    if (dated.length > 0) return path.join(snapDir, dated[0]);
  } catch {
    // ignore unreadable snapshot dir
  }
  return null;
}

export function inspectSnapshotFile(snapshotPath: string): {
  valid: boolean;
  snapshotPath: string;
  modifiedAt: string;
  hasPassword: boolean;
  counts: { companies: number; courtCases: number; projects: number; instantTasks: number; documents: number };
  error?: string;
} {
  const resolvedSnap = path.resolve(snapshotPath);
  if (!fs.existsSync(resolvedSnap)) {
    return {
      valid: false,
      snapshotPath: resolvedSnap,
      modifiedAt: '',
      hasPassword: false,
      counts: { companies: 0, courtCases: 0, projects: 0, instantTasks: 0, documents: 0 },
      error: 'Snapshot file not found.',
    };
  }
  const stat = fs.statSync(resolvedSnap);
  let snapDb: DatabaseSync | null = null;
  try {
    snapDb = new DatabaseSync(resolvedSnap, { readOnly: true });
    const check = snapDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    if (check?.integrity_check !== 'ok') {
      return {
        valid: false,
        snapshotPath: resolvedSnap,
        modifiedAt: stat.mtime.toISOString(),
        hasPassword: false,
        counts: { companies: 0, courtCases: 0, projects: 0, instantTasks: 0, documents: 0 },
        error: `Integrity check failed: ${check?.integrity_check || 'corrupted'}`,
      };
    }
    const safeCount = (tbl: string) => {
      try {
        const exists = snapDb!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(tbl);
        if (!exists) return 0;
        const r = snapDb!.prepare(`SELECT COUNT(*) as c FROM ${tbl}`).get() as { c: number };
        return r?.c || 0;
      } catch {
        return 0;
      }
    };
    let hasPassword = false;
    try {
      const pw = snapDb.prepare("SELECT value FROM settings WHERE key = 'master_password_hash'").get() as { value?: string } | undefined;
      hasPassword = Boolean(pw?.value && pw.value.trim());
    } catch {
      hasPassword = false;
    }
    return {
      valid: true,
      snapshotPath: resolvedSnap,
      modifiedAt: stat.mtime.toISOString(),
      hasPassword,
      counts: {
        companies: safeCount('companies'),
        courtCases: safeCount('court_cases'),
        projects: safeCount('projects'),
        instantTasks: safeCount('instant_tasks'),
        documents: safeCount('documents'),
      },
    };
  } catch (err) {
    return {
      valid: false,
      snapshotPath: resolvedSnap,
      modifiedAt: stat.mtime.toISOString(),
      hasPassword: false,
      counts: { companies: 0, courtCases: 0, projects: 0, instantTasks: 0, documents: 0 },
      error: err instanceof Error ? err.message : 'Unable to read snapshot.',
    };
  } finally {
    if (snapDb) snapDb.close();
  }
}

let lastAutoRestoreInfo: {
  restored: boolean;
  restoredFrom: string;
  timestamp: string;
  counts: { companies: number; courtCases: number; projects: number; documents: number };
} | null = null;

export function getLastAutoRestoreInfo() {
  return lastAutoRestoreInfo;
}

export function tryAutoRestoreFromWorkspaceSnapshot(workspaceDirOverride?: string): boolean {
  try {
    if (!isLocalDatabaseEmpty()) return false;
    const candidateDir =
      (workspaceDirOverride && workspaceDirOverride.trim()) ||
      (process.env.OFFICE_WORKSPACE_DIR && process.env.OFFICE_WORKSPACE_DIR.trim()) ||
      '';
    if (!candidateDir) return false;
    const snapPath = findBestWorkspaceSnapshot(candidateDir);
    if (!snapPath) return false;
    const info = inspectSnapshotFile(snapPath);
    if (!info.valid) return false;
    const total =
      info.counts.companies + info.counts.courtCases + info.counts.projects + info.counts.instantTasks + info.counts.documents;
    if (total === 0 && !info.hasPassword) return false;

    const restored = restoreFromSqliteSnapshot(snapPath, {
      includeSettings: true,
      includeAuditLogs: true,
      preserveWorkspaceDir: path.resolve(candidateDir),
    });
    lastAutoRestoreInfo = {
      restored: true,
      restoredFrom: restored.restoredFrom,
      timestamp: new Date().toISOString(),
      counts: restored.counts,
    };
    console.log(
      `[Auto-Restore] Restored ${restored.counts.courtCases} cases, ${restored.counts.projects} projects, ${restored.counts.companies} companies from ${snapPath}`
    );
    return true;
  } catch (err) {
    console.error('[Auto-Restore] Skipped:', err instanceof Error ? err.message : err);
    return false;
  }
}

export function restoreFromSqliteSnapshot(
  snapshotPath: string,
  options?: {
    includeSettings?: boolean;
    includeAuditLogs?: boolean;
    preserveWorkspaceDir?: string;
    skipEmergencyBackup?: boolean;
  }
): {
  restoredFrom: string;
  preRestoreBackupPath: string;
  counts: { companies: number; courtCases: number; projects: number; documents: number };
} {
  const resolvedSnap = path.resolve(snapshotPath);
  if (!fs.existsSync(resolvedSnap)) {
    throw new Error('Selected snapshot file does not exist on disk.');
  }

  // Verify snapshot integrity before touching live data
  const snapDb = new DatabaseSync(resolvedSnap, { readOnly: true });
  try {
    const check = snapDb.prepare('PRAGMA integrity_check').get() as { integrity_check?: string } | undefined;
    if (check?.integrity_check !== 'ok') {
      throw new Error(`Snapshot integrity check failed: ${check?.integrity_check || 'corrupted'}`);
    }
  } finally {
    snapDb.close();
  }

  // Save emergency pre-restore copy (skip only when restoring into a brand-new empty DB)
  let emergencyPath = '';
  if (!options?.skipEmergencyBackup && !isLocalDatabaseEmpty()) {
    const settings = getSettings();
    const snapshotsDir = path.join(settings.workspaceDir, WORKSPACE_SUBDIRS.snapshots);
    if (!fs.existsSync(snapshotsDir)) fs.mkdirSync(snapshotsDir, { recursive: true });
    emergencyPath = path.join(
      snapshotsDir,
      `pre_restore_backup_${new Date().toISOString().replace(/[:.]/g, '-')}.sqlite`
    );
    try {
      db.exec('PRAGMA wal_checkpoint(TRUNCATE);');
    } catch {
      // proceed
    }
    db.exec(`VACUUM INTO '${emergencyPath.replace(/'/g, "''")}'`);
  }

  const preserveDir = options?.preserveWorkspaceDir
    ? ensureWorkspaceStructure(options.preserveWorkspaceDir)
    : (() => {
        const row = db.prepare("SELECT value FROM settings WHERE key = 'workspaceDir'").get() as { value?: string } | undefined;
        return row?.value ? ensureWorkspaceStructure(row.value) : ensureWorkspaceStructure();
      })();

  // Restore every application table cleanly inside a single atomic transaction while preserving active DB handle
  const tablesToCopy = [
    'companies',
    'company_compliance_slots',
    'company_compliance_fees',
    'court_cases',
    'court_case_parties',
    'court_case_hearings',
    'court_case_tasks',
    'court_case_transfers',
    'court_case_higher_refs',
    'projects',
    'project_sites',
    'project_tasks',
    'project_visit_forms',
    'solar_buildings',
    'solar_site_progress',
    'solar_panels',
    'solar_policy_rules',
    'solar_desk_feasibility_rows',
    'solar_desk_assumptions',
    'solar_desk_gate',
    'solar_feasibility_report_drafts',
    'solar_report_learning_memory',
    'solar_tax_sro_rules',
    'solar_product_catalog',
    'solar_quotations',
    'solar_quotation_revisions',
    'task_progress_logs',
    'instant_tasks',
    'instant_task_logs',
    'holidays',
    'day_close_logs',
    'documents',
    'document_suggestions',
    'legal_suggestions',
  ];
  if (options?.includeAuditLogs) {
    tablesToCopy.push('audit_logs');
  }

  const escapedSnap = resolvedSnap.replace(/'/g, "''");
  db.exec(`ATTACH DATABASE '${escapedSnap}' AS restore_src;`);
  try {
    db.exec('PRAGMA foreign_keys = OFF;');
    db.exec('BEGIN IMMEDIATE;');
    for (let i = tablesToCopy.length - 1; i >= 0; i--) {
      const tbl = tablesToCopy[i];
      const mainExists = db.prepare("SELECT 1 FROM main.sqlite_master WHERE type='table' AND name=?").get(tbl);
      if (mainExists) {
        db.exec(`DELETE FROM main.${tbl};`);
      }
    }
    for (const tbl of tablesToCopy) {
      const srcExists = db
        .prepare("SELECT 1 FROM restore_src.sqlite_master WHERE type='table' AND name=?")
        .get(tbl);
      if (!srcExists) continue;
      const mainCols = (db.prepare(`PRAGMA main.table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name);
      const srcCols = new Set(
        (db.prepare(`PRAGMA restore_src.table_info(${tbl})`).all() as Array<{ name: string }>).map((c) => c.name)
      );
      const sharedCols = mainCols.filter((c) => srcCols.has(c));
      if (sharedCols.length === 0) continue;
      const colList = sharedCols.join(', ');
      db.exec(`INSERT INTO main.${tbl} (${colList}) SELECT ${colList} FROM restore_src.${tbl};`);
    }

    if (options?.includeSettings) {
      const srcSettingsExists = db
        .prepare("SELECT 1 FROM restore_src.sqlite_master WHERE type='table' AND name='settings'")
        .get();
      if (srcSettingsExists) {
        const srcRows = db.prepare('SELECT key, value FROM restore_src.settings').all() as Array<{
          key: string;
          value: string;
        }>;
        const upsert = db.prepare(
          'INSERT INTO main.settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
        );
        for (const r of srcRows) {
          if (r.key === 'workspaceDir' || r.key === 'lastSnapshotPath') continue;
          upsert.run(r.key, r.value);
        }
      }
    }

    // Always bind workspaceDir to the active machine's selected Management folder
    db.prepare(
      "INSERT INTO main.settings (key, value) VALUES ('workspaceDir', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
    ).run(preserveDir);

    db.exec('COMMIT;');
  } catch (err) {
    try {
      db.exec('ROLLBACK;');
    } catch {
      // ignore
    }
    throw err;
  } finally {
    try {
      db.exec('PRAGMA foreign_keys = ON;');
      db.exec('DETACH DATABASE restore_src;');
    } catch {
      // ignore
    }
  }

  applySafeMigrations();

  const counts = {
    companies: (db.prepare('SELECT COUNT(*) as c FROM companies').get() as { c: number }).c,
    courtCases: (db.prepare('SELECT COUNT(*) as c FROM court_cases').get() as { c: number }).c,
    projects: (db.prepare('SELECT COUNT(*) as c FROM projects').get() as { c: number }).c,
    documents: (db.prepare('SELECT COUNT(*) as c FROM documents').get() as { c: number }).c,
  };

  return {
    restoredFrom: resolvedSnap,
    preRestoreBackupPath: emergencyPath,
    counts,
  };
}
