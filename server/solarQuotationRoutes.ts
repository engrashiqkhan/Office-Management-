import type { Express, Request, Response } from 'express';
import multer from 'multer';
import { db, getSettings, updateSetting } from './db.ts';
import { logAudit } from './auth.ts';
import {
  buildDefaultTermsAndConditions,
  companyToSnapshot,
  computeQuotationSummary,
  createFlexibleStarter,
  deriveQuotationMode,
  detectQuotationWarnings,
  diffQuotationRevisions,
  normalizeProductKey,
  safeParseJson,
} from '../src/lib/solarQuotation.ts';
import {
  checkAndUpdateSolarTaxSroOnline,
  getActiveSolarTaxSro,
  updateSolarTaxSroManual,
} from './solarTaxSroUpdater.ts';
import {
  buildQuotationExcelTemplateBuffer,
  parseQuotationSpreadsheetWithAi,
  runQuotationAiAssistant,
} from './solarQuotationAi.ts';
import { generateSolarQuotationDocx, generateSolarQuotationPdf } from './solarQuotationReports.ts';
import { applyGitFastForwardUpdate, checkAppUpdateStatus } from './appUpdater.ts';
import type {
  Company,
  SolarProductCatalogItem,
  SolarQuotation,
  SolarQuotationCompanySnapshot,
  SolarQuotationMode,
  SolarQuotationOption,
  SolarQuotationOptionalItem,
  SolarQuotationPackage,
  SolarQuotationStatus,
  SolarQuotationTerms,
} from '../src/types/office.ts';

function sanitizeDownloadName(raw: string): string {
  return String(raw || 'Solar_Quotation')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 64) || 'Solar_Quotation';
}

function generateNextRefNo(prefix = 'QT'): string {
  const year = new Date().getFullYear();
  const row = db
    .prepare(`SELECT COUNT(*) as cnt FROM solar_quotations WHERE ref_no LIKE ?`)
    .get(`%${year}%`) as { cnt?: number } | undefined;
  const seq = String((row?.cnt || 0) + 1).padStart(3, '0');
  return `${prefix}-${year}-${seq}`;
}

function getAllCatalogItems(): SolarProductCatalogItem[] {
  return db
    .prepare('SELECT * FROM solar_product_catalog ORDER BY usage_count DESC, updated_at DESC')
    .all() as unknown as SolarProductCatalogItem[];
}

function syncCatalogFromQuotation(
  options: SolarQuotationOption[],
  companyId: number | null,
  companyName: string,
  refNo: string
) {
  const now = new Date().toISOString();
  const findStmt = db.prepare(
    `SELECT * FROM solar_product_catalog WHERE normalized_name = ? AND currency = ? LIMIT 1`
  );
  const insertStmt = db.prepare(`
    INSERT INTO solar_product_catalog (
      name, normalized_name, category, brand_origin, spec, unit, currency, default_part,
      last_unit_price, default_warranty, last_company_id, last_company_name, last_quotation_ref,
      price_history_json, usage_count, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
  `);
  const updateStmt = db.prepare(`
    UPDATE solar_product_catalog SET
      brand_origin = COALESCE(NULLIF(?, ''), brand_origin),
      spec = COALESCE(NULLIF(?, ''), spec),
      unit = COALESCE(NULLIF(?, ''), unit),
      default_part = ?,
      last_unit_price = ?,
      default_warranty = COALESCE(NULLIF(?, ''), default_warranty),
      last_company_id = ?,
      last_company_name = ?,
      last_quotation_ref = ?,
      price_history_json = ?,
      usage_count = usage_count + 1,
      updated_at = ?
    WHERE id = ?
  `);

  for (const opt of options || []) {
    for (const item of opt.items || []) {
      const name = String(item.description || '').trim();
      if (!name || item.price_flag !== 'normal') continue;
      const price = Number(item.unit_price);
      if (!Number.isFinite(price) || price <= 0) continue;

      const currency: 'BDT' | 'USD' = item.part === 'local' ? 'BDT' : 'USD';
      const norm = normalizeProductKey(name, item.brand_origin || '');
      const existing = findStmt.get(norm, currency) as SolarProductCatalogItem | undefined;

      const category = /panel|pv/i.test(name)
        ? 'Solar Panel'
        : /inverter/i.test(name)
          ? 'Inverter'
          : /battery|ess|ems/i.test(name)
            ? 'Battery / ESS'
            : /cable|wire/i.test(name)
              ? 'Cable'
              : /mccb|breaker|mdb|ats|busbar/i.test(name)
                ? 'Switchgear / Protection'
                : /structure|civil|mounting/i.test(name)
                  ? 'Structure / Civil'
                  : /install|freight|transport|loading/i.test(name)
                    ? 'Service / Logistics'
                    : 'Accessories';

      if (!existing) {
        const hist = [{ date: now.slice(0, 10), price, currency, refNo, companyName }];
        insertStmt.run(
          name.slice(0, 200),
          norm,
          category,
          String(item.brand_origin || '').trim().slice(0, 120),
          String(item.spec || '').trim().slice(0, 200),
          String(item.unit || 'Pc').trim().slice(0, 24),
          currency,
          item.part,
          price,
          String(item.warranty || '').trim().slice(0, 60),
          companyId,
          companyName.slice(0, 120),
          refNo.slice(0, 80),
          JSON.stringify(hist),
          now,
          now
        );
      } else {
        const hist = safeParseJson<Array<{ date: string; price: number; currency: string; refNo: string; companyName: string }>>(
          existing.price_history_json,
          []
        );
        const last = hist[0];
        if (!last || last.price !== price || last.refNo !== refNo) {
          hist.unshift({ date: now.slice(0, 10), price, currency, refNo, companyName });
        }
        updateStmt.run(
          String(item.brand_origin || '').trim().slice(0, 120),
          String(item.spec || '').trim().slice(0, 200),
          String(item.unit || '').trim().slice(0, 24),
          item.part,
          price,
          String(item.warranty || '').trim().slice(0, 60),
          companyId,
          companyName.slice(0, 120),
          refNo.slice(0, 80),
          JSON.stringify(hist.slice(0, 20)),
          now,
          existing.id
        );
      }
    }
  }
}

function parseQuotationId(req: Request): number | null {
  const id = Number.parseInt(String(req.params.id || ''), 10);
  return Number.isFinite(id) && id > 0 ? id : null;
}

export function registerSolarQuotationRoutes(app: Express) {
  // ---------- TAX / VAT / DUTY SRO REGISTRY ----------
  app.get('/api/solar-tax-sro', (_req: Request, res: Response) => {
    res.json({ sro: getActiveSolarTaxSro() });
  });

  app.put('/api/solar-tax-sro', (req: Request, res: Response) => {
    const updated = updateSolarTaxSroManual(req.body || {});
    if (!updated) {
      res.status(404).json({ error: 'Tax SRO record not found.' });
      return;
    }
    logAudit('solar', 'update_tax_sro', 'solar_tax_sro', updated.id || 1, `Updated Tax/VAT/Duty SRO: ${updated.sro_no}`);
    res.json({ sro: updated });
  });

  app.post('/api/solar-tax-sro/check-online', async (req: Request, res: Response) => {
    const result = await checkAndUpdateSolarTaxSroOnline({ force: Boolean(req.body?.force) });
    if (result.updated) {
      logAudit('solar', 'auto_update_tax_sro', 'solar_tax_sro', 1, `Online SRO update: ${result.message}`);
    }
    res.json(result);
  });

  // ---------- PRODUCT CATALOG ----------
  app.get('/api/solar-product-catalog', (req: Request, res: Response) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    let items = getAllCatalogItems();
    if (q) {
      items = items.filter(
        (i) =>
          i.name.toLowerCase().includes(q) ||
          i.brand_origin.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q)
      );
    }
    res.json({ items });
  });

  app.post('/api/solar-product-catalog', (req: Request, res: Response) => {
    const body = req.body || {};
    const name = String(body.name || '').trim();
    if (!name) {
      res.status(400).json({ error: 'Product name is required.' });
      return;
    }
    const currency: 'BDT' | 'USD' = body.currency === 'USD' ? 'USD' : 'BDT';
    const part = body.default_part === 'foreign_dutiable' || body.default_part === 'foreign_service' ? body.default_part : 'local';
    const price = Number.isFinite(Number(body.last_unit_price)) ? Math.max(0, Number(body.last_unit_price)) : 0;
    const brand = String(body.brand_origin || '').trim();
    const now = new Date().toISOString();
    const hist = price > 0 ? [{ date: now.slice(0, 10), price, currency, refNo: 'Manual', companyName: String(body.last_company_name || '') }] : [];

    const info = db
      .prepare(`
        INSERT INTO solar_product_catalog (
          name, normalized_name, category, brand_origin, spec, unit, currency, default_part,
          last_unit_price, default_warranty, last_company_id, last_company_name, last_quotation_ref,
          price_history_json, usage_count, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?)
      `)
      .run(
        name.slice(0, 200),
        normalizeProductKey(name, brand),
        String(body.category || 'Equipment').trim().slice(0, 80),
        brand.slice(0, 120),
        String(body.spec || '').trim().slice(0, 200),
        String(body.unit || 'Pc').trim().slice(0, 24),
        currency,
        part,
        price,
        String(body.default_warranty || '').trim().slice(0, 60),
        body.last_company_id ? Number(body.last_company_id) : null,
        String(body.last_company_name || '').trim().slice(0, 120),
        'Manual',
        JSON.stringify(hist),
        now,
        now
      );

    const created = db.prepare('SELECT * FROM solar_product_catalog WHERE id = ?').get(Number(info.lastInsertRowid));
    res.status(201).json({ item: created });
  });

  app.put('/api/solar-product-catalog/:id', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid catalog ID.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM solar_product_catalog WHERE id = ?').get(id) as SolarProductCatalogItem | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Catalog item not found.' });
      return;
    }
    const b = req.body || {};
    const name = String(b.name ?? existing.name).trim();
    const brand = String(b.brand_origin ?? existing.brand_origin).trim();
    const price = Number.isFinite(Number(b.last_unit_price)) ? Math.max(0, Number(b.last_unit_price)) : existing.last_unit_price;
    const currency: 'BDT' | 'USD' = b.currency === 'USD' ? 'USD' : b.currency === 'BDT' ? 'BDT' : existing.currency;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE solar_product_catalog SET
        name = ?, normalized_name = ?, category = ?, brand_origin = ?, spec = ?, unit = ?,
        currency = ?, default_part = ?, last_unit_price = ?, default_warranty = ?, updated_at = ?
      WHERE id = ?
    `).run(
      name.slice(0, 200),
      normalizeProductKey(name, brand),
      String(b.category ?? existing.category).trim().slice(0, 80),
      brand.slice(0, 120),
      String(b.spec ?? existing.spec).trim().slice(0, 200),
      String(b.unit ?? existing.unit).trim().slice(0, 24),
      currency,
      b.default_part === 'foreign_dutiable' || b.default_part === 'foreign_service' || b.default_part === 'local'
        ? b.default_part
        : existing.default_part,
      price,
      String(b.default_warranty ?? existing.default_warranty).trim().slice(0, 60),
      now,
      id
    );
    const updated = db.prepare('SELECT * FROM solar_product_catalog WHERE id = ?').get(id);
    res.json({ item: updated });
  });

  app.delete('/api/solar-product-catalog/:id', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid catalog ID.' });
      return;
    }
    db.prepare('DELETE FROM solar_product_catalog WHERE id = ?').run(id);
    res.json({ ok: true });
  });

  // ---------- QUOTATIONS CRUD ----------
  app.get('/api/solar-quotations', (_req: Request, res: Response) => {
    const rows = db
      .prepare(`
        SELECT q.*, p.title as project_title
        FROM solar_quotations q
        LEFT JOIN projects p ON p.id = q.project_id
        ORDER BY q.updated_at DESC, q.id DESC
      `)
      .all() as unknown as SolarQuotation[];
    res.json({ quotations: rows, sro: getActiveSolarTaxSro() });
  });

  // Download blank Excel quotation starter template (registered before /:id)
  app.get('/api/solar-quotations/excel-template', async (_req: Request, res: Response) => {
    try {
      const buf = await buildQuotationExcelTemplateBuffer();
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', 'attachment; filename="Solar_Quotation_Template.xlsx"');
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to build template.' });
    }
  });

  // Built-in AI Quotation Assistant
  app.post('/api/solar-quotations/ai-assist', async (req: Request, res: Response) => {
    const b = req.body || {};
    const instruction = String(b.instruction || '').trim();
    if (!instruction) {
      res.status(400).json({ error: 'Instruction text is required.' });
      return;
    }
    const result = await runQuotationAiAssistant({
      instruction,
      quotationSummary: b.quotationSummary || {},
    });
    res.json(result);
  });

  // Smart Excel / CSV Quotation Import + AI Verification & Mapping (preview only until user confirms)
  const excelUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
  });

  app.post('/api/solar-quotations/import-excel', excelUpload.single('file'), async (req: Request, res: Response) => {
    const file = (req as Request & { file?: Express.Multer.File }).file;
    if (!file) {
      res.status(400).json({ ok: false, error: 'Please upload an .xlsx or .csv file.' });
      return;
    }
    const companyId = req.body?.company_id ? Number(req.body.company_id) : null;
    const companyName = String(req.body?.company_name || '').trim();
    const activeSro = getActiveSolarTaxSro();
    const defaults = {
      fx: 125,
      govtDuty: activeSro?.govt_duty_exempted_pct ?? 2,
      commDuty: activeSro?.commercial_duty_pct ?? 68,
      eqVat: activeSro?.local_supply_vat_pct ?? 7.5,
      srvVat: activeSro?.service_install_vat_pct ?? 15,
      ait: activeSro?.ait_pct ?? 5,
    };

    const result = await parseQuotationSpreadsheetWithAi({
      buffer: file.buffer,
      filename: file.originalname || 'quotation.xlsx',
      companyName,
      defaults,
    });
    if (!result.ok || !result.preview) {
      res.status(422).json({ ok: false, error: result.error || 'Could not parse uploaded spreadsheet.' });
      return;
    }

    const p = result.preview;
    const derivedMode = deriveQuotationMode(p.options, p.packages);
    const hasForeign = p.options.some((o) => o.include_foreign_part || o.items.some((i) => i.part !== 'local'));
    const hasBattery = p.options.some((o) => o.include_battery);
    const summary = computeQuotationSummary({
      mode: derivedMode,
      capacityKwp: p.capacity_kwp,
      fxRateUsdBdt: p.fx_rate_usd_bdt,
      govtDutyPct: p.govt_duty_pct,
      commercialDutyPct: p.commercial_duty_pct,
      taxMode: p.tax_mode,
      equipmentVatPct: p.equipment_vat_pct,
      serviceVatPct: p.service_vat_pct,
      aitPct: p.ait_pct,
      options: p.options,
      packages: p.packages,
      optionalItems: p.optional_items,
      paymentLocalMilestones: p.terms_hints.payment_local_milestones,
    });

    const baseTerms = buildDefaultTermsAndConditions(
      derivedMode,
      (p.terms_hints.governing_law_type ?? 'govt_ppr') === 'govt_ppr',
      {
        taxMode: p.tax_mode,
        equipmentVatPct: p.equipment_vat_pct,
        serviceVatPct: p.service_vat_pct,
        aitPct: p.ait_pct,
        hasForeign,
        hasBattery,
        clientScopeItems: summary.clientScopeItems,
      }
    );
    const mergedTerms: SolarQuotationTerms = {
      ...baseTerms,
      ...(p.terms_hints.validity_days ? { validity_days: p.terms_hints.validity_days } : {}),
      ...(p.terms_hints.warranty_inverter_years !== undefined ? { warranty_inverter_years: p.terms_hints.warranty_inverter_years } : {}),
      ...(p.terms_hints.warranty_battery_years !== undefined ? { warranty_battery_years: p.terms_hints.warranty_battery_years } : {}),
      ...(p.terms_hints.warranty_panel_years !== undefined ? { warranty_panel_years: p.terms_hints.warranty_panel_years } : {}),
      ...(p.terms_hints.work_duration_text ? { work_duration_text: p.terms_hints.work_duration_text } : {}),
      ...(p.terms_hints.delivery_local_text ? { delivery_local_text: p.terms_hints.delivery_local_text } : {}),
      ...(p.terms_hints.delivery_foreign_text ? { delivery_foreign_text: p.terms_hints.delivery_foreign_text } : {}),
      ...(p.terms_hints.payment_foreign_text ? { payment_foreign_text: p.terms_hints.payment_foreign_text } : {}),
      ...(p.terms_hints.payment_local_milestones ? { payment_local_milestones: p.terms_hints.payment_local_milestones } : {}),
      ...(p.terms_hints.extra_notes ? { extra_notes: p.terms_hints.extra_notes } : {}),
    };

    const catalog = getAllCatalogItems();
    const recentQuotations = db
      .prepare('SELECT id, ref_no, company_id, options_json FROM solar_quotations ORDER BY updated_at DESC LIMIT 30')
      .all() as Array<{ id: number; ref_no: string; company_id: number | null; options_json: string }>;
    const warnings = detectQuotationWarnings({
      companyId,
      mode: derivedMode,
      options: p.options,
      terms: mergedTerms,
      catalog,
      recentQuotations,
    });

    res.json({
      ok: true,
      filename: file.originalname,
      sheetsSummary: result.sheetsSummary || [],
      preview: { ...p, terms: mergedTerms },
      derivedMode,
      headlineTotalBdt: summary.headlineTotalBdt,
      warnings,
    });
  });

  app.get('/api/solar-quotations/:id', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid quotation ID.' });
      return;
    }
    const row = db
      .prepare(`
        SELECT q.*, p.title as project_title
        FROM solar_quotations q
        LEFT JOIN projects p ON p.id = q.project_id
        WHERE q.id = ?
      `)
      .get(id) as SolarQuotation | undefined;
    if (!row) {
      res.status(404).json({ error: 'Quotation not found.' });
      return;
    }
    const revisions = db
      .prepare('SELECT * FROM solar_quotation_revisions WHERE quotation_id = ? ORDER BY revision_no DESC')
      .all(id);
    res.json({ quotation: row, revisions });
  });

  app.post('/api/solar-quotations', (req: Request, res: Response) => {
    const b = req.body || {};
    const companyId = b.company_id ? Number(b.company_id) : null;
    const companyRow = companyId
      ? (db.prepare('SELECT * FROM companies WHERE id = ?').get(companyId) as Company | undefined)
      : undefined;
    const companySnap: SolarQuotationCompanySnapshot = b.company_snapshot
      ? { ...companyToSnapshot(companyRow), ...b.company_snapshot }
      : companyToSnapshot(companyRow);

    const activeSro = getActiveSolarTaxSro();
    const capacityKwp = Number.isFinite(Number(b.capacity_kwp)) ? Math.max(0, Number(b.capacity_kwp)) : 0;
    const starter = createFlexibleStarter(capacityKwp);
    const options: SolarQuotationOption[] = Array.isArray(b.options) && b.options.length > 0 ? b.options : starter.options;
    const packages: SolarQuotationPackage[] = Array.isArray(b.packages) ? b.packages : starter.packages;
    const mode: SolarQuotationMode = deriveQuotationMode(options, packages);
    const optionalItems: SolarQuotationOptionalItem[] = Array.isArray(b.optional_items) ? b.optional_items : [];
    const hasForeign = options.some(
      (o) => o.include_foreign_part || (o.items || []).some((i) => i.part !== 'local')
    );
    const taxMode = b.tax_mode === 'inclusive' || b.tax_mode === 'custom' ? b.tax_mode : 'exclusive';
    const govtDutyPct = Number.isFinite(Number(b.govt_duty_pct))
      ? Number(b.govt_duty_pct)
      : activeSro?.govt_duty_exempted_pct ?? 2;
    const commercialDutyPct = Number.isFinite(Number(b.commercial_duty_pct))
      ? Number(b.commercial_duty_pct)
      : activeSro?.commercial_duty_pct ?? 68;
    const eqVatPct = Number.isFinite(Number(b.equipment_vat_pct))
      ? Number(b.equipment_vat_pct)
      : activeSro?.local_supply_vat_pct ?? 7.5;
    const srvVatPct = Number.isFinite(Number(b.service_vat_pct))
      ? Number(b.service_vat_pct)
      : activeSro?.service_install_vat_pct ?? 15;
    const aitPct = Number.isFinite(Number(b.ait_pct)) ? Number(b.ait_pct) : activeSro?.ait_pct ?? 5;
    const fx = Number.isFinite(Number(b.fx_rate_usd_bdt)) && Number(b.fx_rate_usd_bdt) > 0 ? Number(b.fx_rate_usd_bdt) : 125;

    const terms: SolarQuotationTerms =
      b.terms && typeof b.terms === 'object'
        ? b.terms
        : buildDefaultTermsAndConditions(mode, Boolean(b.is_govt ?? true), {
            taxMode,
            equipmentVatPct: eqVatPct,
            serviceVatPct: srvVatPct,
            aitPct,
            hasForeign,
          });

    const summary = computeQuotationSummary({
      mode,
      capacityKwp,
      fxRateUsdBdt: fx,
      govtDutyPct,
      commercialDutyPct,
      taxMode,
      equipmentVatPct: eqVatPct,
      serviceVatPct: srvVatPct,
      aitPct,
      options,
      packages,
      optionalItems,
      paymentLocalMilestones: terms.payment_local_milestones,
    });

    const catalog = getAllCatalogItems();
    const recentQuotations = db
      .prepare('SELECT id, ref_no, company_id, options_json FROM solar_quotations ORDER BY updated_at DESC LIMIT 30')
      .all() as Array<{ id: number; ref_no: string; company_id: number | null; options_json: string }>;
    const warnings = detectQuotationWarnings({
      companyId,
      mode,
      options,
      terms,
      catalog,
      recentQuotations,
    });

    const refNo = String(b.ref_no || '').trim() || generateNextRefNo('SQ');
    const quoteDate = String(b.quote_date || new Date().toISOString().slice(0, 10)).slice(0, 20);
    const now = new Date().toISOString();
    const defaultSubject =
      mode === 'local_packages'
        ? `Quotation for Supply, Installation, Testing & Commissioning of ${capacityKwp || ''} kWp Solar PV System`.replace(/\s+/g, ' ')
        : mode === 'multi_option'
          ? 'Quotation for Supply, Installation, Testing & Commissioning of Solar Hybrid / On-Grid System (Multiple Options)'
          : 'Quotation for Supply, Installation, Testing & Commissioning of Hybrid Solar EMS/ESS System';

    const info = db
      .prepare(`
        INSERT INTO solar_quotations (
          ref_no, quote_date, revision_no, status, mode, project_id, company_id, company_snapshot_json,
          client_name, client_designation, client_org, client_address, client_phone, client_email, project_address,
          subject, intro_text, capacity_kwp, fx_rate_usd_bdt, govt_duty_pct, commercial_duty_pct, show_dual_duty,
          tax_mode, equipment_vat_pct, service_vat_pct, ait_pct, sro_ref_no, sro_snapshot_json,
          options_json, packages_json, optional_items_json, terms_json, warnings_json,
          export_show_company_header, export_top_margin_mm, export_bottom_margin_mm, export_footer_note,
          total_summary_bdt, notes, created_by, created_at, updated_at
        ) VALUES (
          ?, ?, 0, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?, ?,
          ?, ?, ?, ?, ?,
          ?, ?, ?, ?,
          ?, ?, ?, ?, ?
        )
      `)
      .run(
        refNo.slice(0, 80),
        quoteDate,
        'Draft',
        mode,
        b.project_id ? Number(b.project_id) : null,
        companyId,
        JSON.stringify(companySnap),
        String(b.client_name || '').trim(),
        String(b.client_designation || '').trim(),
        String(b.client_org || '').trim(),
        String(b.client_address || '').trim(),
        String(b.client_phone || '').trim(),
        String(b.client_email || '').trim(),
        String(b.project_address || '').trim(),
        String(b.subject || defaultSubject).trim(),
        String(
          b.intro_text ||
            'With reference to our discussion and requirement review, we are pleased to submit our technical and commercial quotation for the following solar system.'
        ).trim(),
        capacityKwp,
        fx,
        govtDutyPct,
        commercialDutyPct,
        b.show_dual_duty === 0 || b.show_dual_duty === false ? 0 : 1,
        taxMode,
        eqVatPct,
        srvVatPct,
        aitPct,
        activeSro?.sro_no || '',
        JSON.stringify(activeSro || {}),
        JSON.stringify(options),
        JSON.stringify(packages),
        JSON.stringify(optionalItems),
        JSON.stringify(terms),
        JSON.stringify(warnings),
        b.export_show_company_header ? 1 : 0,
        Number.isFinite(Number(b.export_top_margin_mm)) ? Number(b.export_top_margin_mm) : 38,
        Number.isFinite(Number(b.export_bottom_margin_mm)) ? Number(b.export_bottom_margin_mm) : 24,
        String(b.export_footer_note || '').trim(),
        summary.headlineTotalBdt,
        String(b.notes || '').trim(),
        String(b.created_by || companySnap.signatory_name || 'User').trim(),
        now,
        now
      );

    const id = Number(info.lastInsertRowid);
    const created = db.prepare('SELECT * FROM solar_quotations WHERE id = ?').get(id) as unknown as SolarQuotation;

    // Record initial immutable R0 snapshot
    db.prepare(`
      INSERT INTO solar_quotation_revisions (
        quotation_id, revision_no, revision_label, revision_reason, revised_by,
        total_summary_bdt, snapshot_json, diff_json, created_at
      ) VALUES (?, 0, 'R0', 'Initial quotation created', ?, ?, ?, ?, ?)
    `).run(
      id,
      created.created_by,
      created.total_summary_bdt,
      JSON.stringify(created),
      JSON.stringify([{ field: 'Revision', before: '—', after: 'Initial quotation created' }]),
      now
    );

    syncCatalogFromQuotation(options, companyId, companySnap.name || '', refNo);
    logAudit('solar', 'create_quotation', 'solar_quotation', id, `Created Solar Quotation ${refNo} (${mode}) for ${companySnap.name || 'Company'}`);
    res.status(201).json({ quotation: created, warnings });
  });

  app.put('/api/solar-quotations/:id', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid quotation ID.' });
      return;
    }
    const existing = db.prepare('SELECT * FROM solar_quotations WHERE id = ?').get(id) as SolarQuotation | undefined;
    if (!existing) {
      res.status(404).json({ error: 'Quotation not found.' });
      return;
    }
    const b = req.body || {};
    const saveAsRevision = Boolean(b.save_as_revision);
    const revisionReason = String(b.revision_reason || '').trim();

    const companyId = b.company_id !== undefined ? (b.company_id ? Number(b.company_id) : null) : existing.company_id;
    const companySnap =
      b.company_snapshot_json && typeof b.company_snapshot_json === 'string'
        ? b.company_snapshot_json
        : b.company_snapshot
          ? JSON.stringify(b.company_snapshot)
          : existing.company_snapshot_json;
    const parsedCompany = safeParseJson<SolarQuotationCompanySnapshot>(companySnap, {
      company_id: companyId, name: '', company_type: '', address: '', phone: '', email: '', tin: '', bin: '',
      signatory_name: '', signatory_designation: '', signatory_cell: '',
    });

    const options: SolarQuotationOption[] = Array.isArray(b.options)
      ? b.options
      : typeof b.options_json === 'string'
        ? safeParseJson(b.options_json, [])
        : safeParseJson(existing.options_json, []);
    const packages: SolarQuotationPackage[] = Array.isArray(b.packages)
      ? b.packages
      : typeof b.packages_json === 'string'
        ? safeParseJson(b.packages_json, [])
        : safeParseJson(existing.packages_json, []);
    const mode: SolarQuotationMode = deriveQuotationMode(options, packages);
    const optionalItems: SolarQuotationOptionalItem[] = Array.isArray(b.optional_items)
      ? b.optional_items
      : typeof b.optional_items_json === 'string'
        ? safeParseJson(b.optional_items_json, [])
        : safeParseJson(existing.optional_items_json, []);
    const terms: SolarQuotationTerms =
      b.terms && typeof b.terms === 'object'
        ? b.terms
        : typeof b.terms_json === 'string'
          ? safeParseJson(b.terms_json, {} as SolarQuotationTerms)
          : safeParseJson(existing.terms_json, {} as SolarQuotationTerms);

    const capacityKwp = Number.isFinite(Number(b.capacity_kwp)) ? Math.max(0, Number(b.capacity_kwp)) : existing.capacity_kwp;
    const fx = Number.isFinite(Number(b.fx_rate_usd_bdt)) && Number(b.fx_rate_usd_bdt) > 0 ? Number(b.fx_rate_usd_bdt) : existing.fx_rate_usd_bdt;
    const govtDutyPct = Number.isFinite(Number(b.govt_duty_pct)) ? Math.max(0, Number(b.govt_duty_pct)) : existing.govt_duty_pct;
    const commercialDutyPct = Number.isFinite(Number(b.commercial_duty_pct)) ? Math.max(0, Number(b.commercial_duty_pct)) : existing.commercial_duty_pct;
    const taxMode = b.tax_mode === 'inclusive' || b.tax_mode === 'custom' || b.tax_mode === 'exclusive' ? b.tax_mode : existing.tax_mode;
    const eqVatPct = Number.isFinite(Number(b.equipment_vat_pct)) ? Math.max(0, Number(b.equipment_vat_pct)) : existing.equipment_vat_pct;
    const srvVatPct = Number.isFinite(Number(b.service_vat_pct)) ? Math.max(0, Number(b.service_vat_pct)) : existing.service_vat_pct;
    const aitPct = Number.isFinite(Number(b.ait_pct)) ? Math.max(0, Number(b.ait_pct)) : existing.ait_pct;

    const summary = computeQuotationSummary({
      mode,
      capacityKwp,
      fxRateUsdBdt: fx,
      govtDutyPct,
      commercialDutyPct,
      taxMode,
      equipmentVatPct: eqVatPct,
      serviceVatPct: srvVatPct,
      aitPct,
      options,
      packages,
      optionalItems,
      paymentLocalMilestones: terms.payment_local_milestones,
    });

    const catalog = getAllCatalogItems();
    const recentQuotations = db
      .prepare('SELECT id, ref_no, company_id, options_json FROM solar_quotations WHERE id != ? ORDER BY updated_at DESC LIMIT 30')
      .all(id) as Array<{ id: number; ref_no: string; company_id: number | null; options_json: string }>;
    const warnings = detectQuotationWarnings({
      quotationId: id,
      companyId,
      mode,
      options,
      terms,
      catalog,
      recentQuotations,
    });

    const nextRevNo = saveAsRevision ? existing.revision_no + 1 : existing.revision_no;
    const validStatuses: SolarQuotationStatus[] = ['Draft', 'Sent', 'Revised', 'Under Negotiation', 'Accepted', 'Lost', 'Expired'];
    const nextStatus: SolarQuotationStatus = saveAsRevision
      ? 'Revised'
      : validStatuses.includes(b.status)
        ? b.status
        : existing.status;

    const now = new Date().toISOString();
    const refNo = String(b.ref_no ?? existing.ref_no).trim().slice(0, 80);

    db.prepare(`
      UPDATE solar_quotations SET
        ref_no = ?, quote_date = ?, revision_no = ?, status = ?, mode = ?, project_id = ?, company_id = ?, company_snapshot_json = ?,
        client_name = ?, client_designation = ?, client_org = ?, client_address = ?, client_phone = ?, client_email = ?, project_address = ?,
        subject = ?, intro_text = ?, capacity_kwp = ?, fx_rate_usd_bdt = ?, govt_duty_pct = ?, commercial_duty_pct = ?, show_dual_duty = ?,
        tax_mode = ?, equipment_vat_pct = ?, service_vat_pct = ?, ait_pct = ?, sro_ref_no = ?, sro_snapshot_json = ?,
        options_json = ?, packages_json = ?, optional_items_json = ?, terms_json = ?, warnings_json = ?,
        export_show_company_header = ?, export_top_margin_mm = ?, export_bottom_margin_mm = ?, export_footer_note = ?,
        total_summary_bdt = ?, notes = ?, updated_at = ?
      WHERE id = ?
    `).run(
      refNo,
      String(b.quote_date ?? existing.quote_date).slice(0, 20),
      nextRevNo,
      nextStatus,
      mode,
      b.project_id !== undefined ? (b.project_id ? Number(b.project_id) : null) : existing.project_id,
      companyId,
      companySnap,
      String(b.client_name ?? existing.client_name).trim(),
      String(b.client_designation ?? existing.client_designation).trim(),
      String(b.client_org ?? existing.client_org).trim(),
      String(b.client_address ?? existing.client_address).trim(),
      String(b.client_phone ?? existing.client_phone).trim(),
      String(b.client_email ?? existing.client_email).trim(),
      String(b.project_address ?? existing.project_address).trim(),
      String(b.subject ?? existing.subject).trim(),
      String(b.intro_text ?? existing.intro_text).trim(),
      capacityKwp,
      fx,
      govtDutyPct,
      commercialDutyPct,
      b.show_dual_duty !== undefined ? (b.show_dual_duty ? 1 : 0) : existing.show_dual_duty,
      taxMode,
      eqVatPct,
      srvVatPct,
      aitPct,
      String(b.sro_ref_no ?? existing.sro_ref_no).trim(),
      typeof b.sro_snapshot_json === 'string' ? b.sro_snapshot_json : existing.sro_snapshot_json,
      JSON.stringify(options),
      JSON.stringify(packages),
      JSON.stringify(optionalItems),
      JSON.stringify(terms),
      JSON.stringify(warnings),
      b.export_show_company_header !== undefined ? (b.export_show_company_header ? 1 : 0) : existing.export_show_company_header,
      Number.isFinite(Number(b.export_top_margin_mm)) ? Number(b.export_top_margin_mm) : existing.export_top_margin_mm,
      Number.isFinite(Number(b.export_bottom_margin_mm)) ? Number(b.export_bottom_margin_mm) : existing.export_bottom_margin_mm,
      String(b.export_footer_note ?? existing.export_footer_note).trim(),
      summary.headlineTotalBdt,
      String(b.notes ?? existing.notes).trim(),
      now,
      id
    );

    const updated = db.prepare('SELECT * FROM solar_quotations WHERE id = ?').get(id) as unknown as SolarQuotation;

    if (saveAsRevision) {
      const diffs = diffQuotationRevisions(existing, updated);
      db.prepare(`
        INSERT INTO solar_quotation_revisions (
          quotation_id, revision_no, revision_label, revision_reason, revised_by,
          total_summary_bdt, snapshot_json, diff_json, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id,
        nextRevNo,
        `R${nextRevNo}`,
        revisionReason || 'Updated quotation rates / scope',
        String(b.revised_by || parsedCompany.signatory_name || 'User'),
        updated.total_summary_bdt,
        JSON.stringify(updated),
        JSON.stringify(diffs),
        now
      );
      logAudit('solar', 'revise_quotation', 'solar_quotation', id, `Saved Revision R${nextRevNo} of ${refNo}: ${revisionReason || 'Updated'}`);
    }

    syncCatalogFromQuotation(options, companyId, parsedCompany.name || '', refNo);
    const revisions = db
      .prepare('SELECT * FROM solar_quotation_revisions WHERE quotation_id = ? ORDER BY revision_no DESC')
      .all(id);
    res.json({ quotation: updated, warnings, revisions });
  });

  app.delete('/api/solar-quotations/:id', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid quotation ID.' });
      return;
    }
    const existing = db.prepare('SELECT ref_no FROM solar_quotations WHERE id = ?').get(id) as { ref_no?: string } | undefined;
    db.prepare('DELETE FROM solar_quotations WHERE id = ?').run(id);
    logAudit('solar', 'delete_quotation', 'solar_quotation', id, `Deleted Solar Quotation ${existing?.ref_no || id}`);
    res.json({ ok: true });
  });

  // 1-Click Convert Standalone Quotation -> Solar Project
  app.post('/api/solar-quotations/:id/convert-to-project', (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    if (!id) {
      res.status(400).json({ error: 'Invalid quotation ID.' });
      return;
    }
    const q = db.prepare('SELECT * FROM solar_quotations WHERE id = ?').get(id) as SolarQuotation | undefined;
    if (!q) {
      res.status(404).json({ error: 'Quotation not found.' });
      return;
    }
    if (q.project_id) {
      res.json({ project_id: q.project_id, alreadyLinked: true });
      return;
    }

    const now = new Date().toISOString();
    const code = `SOL-Q${q.id}`;
    const title = `${q.client_org || q.client_name || 'Client'} — ${q.capacity_kwp ? `${q.capacity_kwp} kWp ` : ''}Solar Project`;
    const info = db
      .prepare(`
        INSERT INTO projects (
          code, company_id, category, title, client_name, solar_type, stage, status,
          start_date, description, created_at, updated_at
        ) VALUES (?, ?, 'Solar Rooftop', ?, ?, 'CAPEX', 'Work Order', 'Active', ?, ?, ?, ?)
      `)
      .run(
        code,
        q.company_id || null,
        title.slice(0, 180),
        (q.client_org || q.client_name || 'Client').slice(0, 120),
        now.slice(0, 10),
        `Converted from Price Quotation ${q.ref_no} (R${q.revision_no}). ${q.subject}`.slice(0, 600),
        now,
        now
      );
    const projectId = Number(info.lastInsertRowid);
    db.prepare(`UPDATE solar_quotations SET project_id = ?, status = 'Accepted', updated_at = ? WHERE id = ?`).run(
      projectId,
      now,
      id
    );
    logAudit('solar', 'convert_quotation_to_project', 'solar_quotation', id, `Converted ${q.ref_no} to Solar Project #${projectId}`);
    res.status(201).json({ project_id: projectId, title });
  });

  // Exports: Word (.docx) & PDF
  app.get('/api/solar-quotations/:id/export/:format', async (req: Request, res: Response) => {
    const id = parseQuotationId(req);
    const format = req.params.format === 'docx' ? 'docx' : req.params.format === 'pdf' ? 'pdf' : null;
    if (!id || !format) {
      res.status(400).json({ error: 'Invalid quotation export request.' });
      return;
    }
    const q = db.prepare('SELECT * FROM solar_quotations WHERE id = ?').get(id) as SolarQuotation | undefined;
    if (!q) {
      res.status(404).json({ error: 'Quotation not found.' });
      return;
    }
    try {
      const buf = format === 'docx' ? await generateSolarQuotationDocx(q) : await generateSolarQuotationPdf(q);
      const revSuffix = q.revision_no > 0 ? `_R${q.revision_no}` : '';
      const filename = `${sanitizeDownloadName(q.ref_no)}${revSuffix}.${format}`;
      res.setHeader(
        'Content-Type',
        format === 'docx'
          ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
          : 'application/pdf'
      );
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buf);
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : 'Export failed.' });
    }
  });

  // ---------- GITHUB AUTO-UPDATE SYSTEM ----------
  app.get('/api/system/update-status', async (_req: Request, res: Response) => {
    const settings = getSettings() as unknown as Record<string, unknown>;
    const configuredRepoUrl = String(settings.githubRepoUrl || '');
    const status = await checkAppUpdateStatus({ configuredRepoUrl, fetchRemote: false });
    res.json(status);
  });

  app.post('/api/system/check-update', async (req: Request, res: Response) => {
    const repoUrl = typeof req.body?.repoUrl === 'string' ? req.body.repoUrl.trim() : '';
    if (repoUrl) {
      updateSetting('githubRepoUrl', repoUrl);
    }
    const settings = getSettings() as unknown as Record<string, unknown>;
    const status = await checkAppUpdateStatus({
      configuredRepoUrl: repoUrl || String(settings.githubRepoUrl || ''),
      fetchRemote: true,
    });
    res.json(status);
  });

  app.post('/api/system/apply-update', async (_req: Request, res: Response) => {
    const result = await applyGitFastForwardUpdate();
    if (result.ok) {
      logAudit('system', 'apply_github_update', 'system', 1, result.message);
    }
    res.json(result);
  });
}
