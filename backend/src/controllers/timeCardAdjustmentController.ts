import { Request, Response } from 'express';
import crypto from 'crypto';
import prisma from '../config/prisma';
import { resolveStrictProjectId, ProjectContextError } from '../utils/tenantHelper';
import { round2 } from '../utils/timeCalculationHelper';
import {
  computeEffectiveOtAdjustment,
  computeNormalOtRate15x,
  isPrismaTableMissingError,
  isValidYearMonth,
  parsePositiveTwoDecimals,
  serializeTimeCardAdjustment,
  validateAdjustmentCategory,
  type AdjustmentCategory,
  type AdjustmentDirection,
  type AdjustmentType,
} from '../utils/timeCardCalculationHelper';
import { buildTimeCardsForProject, type CompiledTimeCard } from '../services/timeCardService';

const MAX_BULK_EMPLOYEES = 500;

interface ParsedAdjustmentPayload {
  month: string;
  employeeIds: string[];
  adjustmentType: AdjustmentType;
  direction: AdjustmentDirection;
  category: AdjustmentCategory;
  value: number;
  overrideOtRate: number | null;
  selectedSlabDailyRate: number | null;
  reason: string;
  idempotencyKey: string | null;
}

function parseAdjustmentBody(
  body: any,
  requireReason: boolean
): { data?: ParsedAdjustmentPayload; error?: string } {
  const month = typeof body?.month === 'string' ? body.month.trim() : '';
  if (!isValidYearMonth(month)) {
    return { error: 'Valid month in YYYY-MM format is required.' };
  }

  const rawIds = Array.isArray(body?.employeeIds) ? body.employeeIds : [];
  const employeeIds = Array.from(
    new Set(
      rawIds
        .map((id: unknown) => (typeof id === 'string' ? id.trim() : ''))
        .filter((id: string) => id.length > 0)
    )
  ) as string[];

  if (employeeIds.length === 0) {
    return { error: 'Select at least one worker.' };
  }
  if (employeeIds.length > MAX_BULK_EMPLOYEES) {
    return { error: `Cannot adjust more than ${MAX_BULK_EMPLOYEES} workers in one batch.` };
  }

  const adjustmentType =
    body?.adjustmentType === 'OT_HOURS' || body?.adjustmentType === 'AMOUNT'
      ? (body.adjustmentType as AdjustmentType)
      : null;
  if (!adjustmentType) {
    return { error: 'Adjustment type must be OT_HOURS or AMOUNT.' };
  }

  const direction =
    body?.direction === 'ADD' || body?.direction === 'DEDUCT'
      ? (body.direction as AdjustmentDirection)
      : null;
  if (!direction) {
    return { error: 'Direction must be ADD or DEDUCT.' };
  }

  const category = validateAdjustmentCategory(adjustmentType, direction, body?.category);
  if (!category) {
    return { error: `Invalid category for ${adjustmentType} (${direction}).` };
  }

  const value = parsePositiveTwoDecimals(body?.value);
  if (value === null) {
    return { error: 'Value must be a positive number with at most 2 decimal places.' };
  }

  if (adjustmentType === 'OT_HOURS' && value > 744) {
    return { error: 'OT hour adjustment cannot exceed 744 hours in a single month.' };
  }
  if (adjustmentType === 'AMOUNT' && value > 10_000_000) {
    return { error: 'Monetary adjustment exceeds maximum limit (LKR 10,000,000.00).' };
  }

  let overrideOtRate: number | null = null;
  if (
    adjustmentType === 'OT_HOURS' &&
    body?.overrideOtRate !== undefined &&
    body?.overrideOtRate !== null &&
    String(body.overrideOtRate).trim() !== ''
  ) {
    const parsedRate = parsePositiveTwoDecimals(body.overrideOtRate);
    if (parsedRate === null) {
      return { error: 'Custom OT rate must be a positive number with at most 2 decimal places.' };
    }
    if (parsedRate > 100_000) {
      return { error: 'Custom OT rate exceeds safety limit (LKR 100,000.00/hr).' };
    }
    overrideOtRate = parsedRate;
  }

  let selectedSlabDailyRate: number | null = null;
  if (
    adjustmentType === 'OT_HOURS' &&
    overrideOtRate === null &&
    body?.selectedSlabDailyRate !== undefined &&
    body?.selectedSlabDailyRate !== null &&
    String(body.selectedSlabDailyRate).trim() !== ''
  ) {
    const parsedSlab = parsePositiveTwoDecimals(body.selectedSlabDailyRate);
    if (parsedSlab === null) {
      return { error: 'Selected daily rate slab must be a valid positive number.' };
    }
    selectedSlabDailyRate = parsedSlab;
  }

  const reason = typeof body?.reason === 'string' ? body.reason.trim() : '';
  if (requireReason && reason.length < 3) {
    return { error: 'A clear reason / PM reference (min 3 characters) is required.' };
  }
  if (reason.length > 500) {
    return { error: 'Reason cannot exceed 500 characters.' };
  }

  const rawKey = typeof body?.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  const idempotencyKey = rawKey ? rawKey.slice(0, 128) : null;

  return {
    data: {
      month,
      employeeIds,
      adjustmentType,
      direction,
      category,
      value,
      overrideOtRate,
      selectedSlabDailyRate,
      reason,
      idempotencyKey,
    },
  };
}

async function resolveActorInfo(req: Request): Promise<{
  createdById: string | null;
  createdByName: string;
}> {
  const userId = req.user?.userId || null;
  const role = req.user?.role || '';

  if (role === 'super_admin') {
    const sa = userId
      ? await prisma.mF_G_SuperAdmin.findUnique({
          where: { id: userId },
          select: { fullName: true, username: true },
        })
      : null;
    // SuperAdmin lives in MF_G_SuperAdmin, not MF_L_USER, so keep FK null and store snapshot name
    return {
      createdById: null,
      createdByName: sa?.fullName || sa?.username || 'Super Admin',
    };
  }

  if (userId) {
    const user = await prisma.mF_P_User.findUnique({
      where: { id: userId },
      select: { id: true, fullName: true, username: true },
    });
    if (user) {
      return {
        createdById: user.id,
        createdByName: user.fullName || user.username || 'Admin',
      };
    }
  }

  return { createdById: null, createdByName: 'Admin' };
}

function evaluateAdjustmentForCard(card: CompiledTimeCard, payload: ParsedAdjustmentPayload) {
  const beforeOtHours = card.totals.totalOtHours;
  const beforeOtPay = card.totals.otPay;
  const beforeGrossPay = card.totals.grossPay;
  const beforeDeductions = card.totals.deductions.total;
  const beforeNetPay = card.totals.netPay;

  if (payload.adjustmentType === 'OT_HOURS') {
    let baseDailyRate = card.dailyRate;
    let appliedRate = card.hourlyOtRate;
    let isFlatRateOverride = false;

    if (payload.overrideOtRate !== null) {
      appliedRate = payload.overrideOtRate;
      isFlatRateOverride = true;
    } else if (payload.selectedSlabDailyRate !== null) {
      const matchingSlab = card.rateBreakdown.find(
        (s) => Math.abs(s.dailyRate - payload.selectedSlabDailyRate!) < 0.01
      );
      if (matchingSlab) {
        baseDailyRate = matchingSlab.dailyRate;
        appliedRate = matchingSlab.otRate15x;
      } else {
        baseDailyRate = card.dailyRate;
        appliedRate = computeNormalOtRate15x(card.dailyRate);
      }
    }

    const eff = computeEffectiveOtAdjustment(
      payload.direction,
      payload.value,
      beforeOtHours,
      appliedRate
    );

    const willSkip = eff.appliedHours <= 0;

    const deltaOtHours = payload.direction === 'ADD' ? eff.appliedHours : -eff.appliedHours;
    const deltaOtPay = payload.direction === 'ADD' ? eff.computedAmount : -eff.computedAmount;

    const afterOtHours = round2(Math.max(0, beforeOtHours + deltaOtHours));
    const afterOtPay = round2(Math.max(0, beforeOtPay + deltaOtPay));
    const effectiveOtPayDelta = round2(afterOtPay - beforeOtPay);

    const afterGrossPay = round2(beforeGrossPay + effectiveOtPayDelta);
    const rawAfterNetPay = round2(afterGrossPay - beforeDeductions);
    const afterNetPay = rawAfterNetPay < 0 ? 0 : rawAfterNetPay;
    const excessDeduction = rawAfterNetPay < 0 ? round2(Math.abs(rawAfterNetPay)) : 0;

    return {
      employeeId: card.employeeId,
      employeeCode: card.employeeCode,
      fullName: card.fullName,
      callingName: card.callingName,
      trade: card.trade,
      businessPartner: card.businessPartner,
      hasMultipleRates: card.hasMultipleRates,
      rateBreakdown: card.rateBreakdown,
      primaryDailyRate: card.dailyRate,
      baseRateSource: baseDailyRate > 0 ? baseDailyRate : null,
      appliedOtRate: appliedRate,
      isFlatRateOverride,
      requestedValue: eff.requestedHours,
      appliedValue: eff.appliedHours,
      skippedValue: eff.skippedHours,
      wasCapped: eff.wasCapped,
      computedAmount: eff.computedAmount,
      beforeOtHours,
      afterOtHours,
      beforeGrossPay,
      afterGrossPay,
      beforeDeductions,
      afterDeductions: beforeDeductions,
      beforeNetPay,
      afterNetPay,
      amountImpact: round2(afterNetPay - beforeNetPay),
      otHoursDelta: round2(afterOtHours - beforeOtHours),
      excessDeduction,
      willSkip,
      skipReason: willSkip ? '0.00h OT available — no deduction applied.' : null,
      rateWarning: !willSkip && appliedRate <= 0 ? 'Daily rate is 0.00 — LKR impact will be 0.00.' : null,
    };
  }

  // AMOUNT adjustment (ADD Allowance/Other Earning, or DEDUCT into LESS: buckets)
  const amount = payload.value;
  const afterGrossPay =
    payload.direction === 'ADD' ? round2(beforeGrossPay + amount) : beforeGrossPay;
  const afterDeductions =
    payload.direction === 'DEDUCT' ? round2(beforeDeductions + amount) : beforeDeductions;
  const rawAfterNetPay = round2(afterGrossPay - afterDeductions);
  const afterNetPay = rawAfterNetPay < 0 ? 0 : rawAfterNetPay;
  const excessDeduction = rawAfterNetPay < 0 ? round2(Math.abs(rawAfterNetPay)) : 0;

  return {
    employeeId: card.employeeId,
    employeeCode: card.employeeCode,
    fullName: card.fullName,
    callingName: card.callingName,
    trade: card.trade,
    businessPartner: card.businessPartner,
    hasMultipleRates: card.hasMultipleRates,
    rateBreakdown: card.rateBreakdown,
    primaryDailyRate: card.dailyRate,
    baseRateSource: null,
    appliedOtRate: null,
    isFlatRateOverride: false,
    requestedValue: amount,
    appliedValue: amount,
    skippedValue: 0,
    wasCapped: false,
    computedAmount: amount,
    beforeOtHours,
    afterOtHours: beforeOtHours,
    beforeGrossPay,
    afterGrossPay,
    beforeDeductions,
    afterDeductions,
    beforeNetPay,
    afterNetPay,
    amountImpact: round2(afterNetPay - beforeNetPay),
    otHoursDelta: 0,
    excessDeduction,
    willSkip: false,
    skipReason: null,
    rateWarning: null,
  };
}

function handleControllerError(res: Response, err: unknown, fallbackMsg: string): void {
  if (err instanceof ProjectContextError) {
    res.status(err.statusCode).json({ error: err.message });
    return;
  }
  if (isPrismaTableMissingError(err)) {
    res.status(503).json({
      error:
        'Database migration pending: MF_L_TIME_CARD_ADJUSTMENT table does not exist yet. Apply migration 20261221093500_add_time_card_adjustments.',
    });
    return;
  }
  console.error(fallbackMsg, err);
  res.status(500).json({ error: fallbackMsg });
}

/**
 * POST /api/time-cards/adjustments/preview
 * Dry-run before/after preview for Single or Bulk Time Card adjustments.
 */
export const previewTimeCardAdjustments = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);
    const parsed = parseAdjustmentBody(req.body, false);
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Invalid adjustment payload.' });
      return;
    }
    const payload = parsed.data;

    const compiled = await buildTimeCardsForProject({
      projectId,
      month: payload.month,
      employeeIds: payload.employeeIds,
      includeEmpty: true,
    });

    const rows = compiled.cards.map((card) => evaluateAdjustmentForCard(card, payload));

    let appliedCount = 0;
    let cappedCount = 0;
    let skippedCount = 0;
    let negativeNetWarningCount = 0;
    let zeroRateWarningCount = 0;
    let totalAmountImpact = 0;
    let totalOtHoursDelta = 0;

    for (const r of rows) {
      if (r.willSkip) {
        skippedCount++;
        continue;
      }
      appliedCount++;
      if (r.wasCapped) cappedCount++;
      if (r.excessDeduction > 0) negativeNetWarningCount++;
      if (r.rateWarning) zeroRateWarningCount++;
      totalAmountImpact = round2(totalAmountImpact + r.amountImpact);
      totalOtHoursDelta = round2(totalOtHoursDelta + r.otHoursDelta);
    }

    res.json({
      month: payload.month,
      migrationPending: compiled.migrationPending,
      scope: payload.employeeIds.length > 1 ? 'BULK' : 'SINGLE',
      adjustmentType: payload.adjustmentType,
      direction: payload.direction,
      category: payload.category,
      rows,
      summary: {
        targetedCount: rows.length,
        appliedCount,
        cappedCount,
        skippedCount,
        negativeNetWarningCount,
        zeroRateWarningCount,
        totalAmountImpact,
        totalOtHoursDelta,
      },
    });
  } catch (err) {
    handleControllerError(res, err, 'Failed to preview time card adjustments.');
  }
};

/**
 * POST /api/time-cards/adjustments
 * Creates Single or Bulk adjustment rows atomically inside a Prisma transaction.
 * Recomputes all caps and rates server-side. Supports idempotencyKey to guard double-submits.
 */
export const applyTimeCardAdjustments = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);
    const parsed = parseAdjustmentBody(req.body, true);
    if (parsed.error || !parsed.data) {
      res.status(400).json({ error: parsed.error || 'Invalid adjustment payload.' });
      return;
    }
    const payload = parsed.data;
    const actor = await resolveActorInfo(req);

    // Idempotency fast-check before opening write transaction
    if (payload.idempotencyKey) {
      const existing = await prisma.mF_OP_TimeCardAdjustment.findMany({
        where: { projectId, idempotencyKey: payload.idempotencyKey },
      });
      if (existing.length > 0) {
        res.status(200).json({
          duplicate: true,
          batchId: existing[0].batchId,
          createdCount: existing.length,
          skippedCount: 0,
          cappedCount: existing.filter((r) => r.wasCapped).length,
          adjustments: existing.map(serializeTimeCardAdjustment),
        });
        return;
      }
    }

    const batchId = crypto.randomUUID();
    const scope = payload.employeeIds.length > 1 ? 'BULK' : 'SINGLE';

    const result = await prisma.$transaction(
      async (tx) => {
        const compiled = await buildTimeCardsForProject({
          projectId,
          month: payload.month,
          employeeIds: payload.employeeIds,
          includeEmpty: true,
          db: tx,
        });

        if (compiled.migrationPending) {
          const err: any = new Error('Migration pending');
          err.code = 'P2021';
          throw err;
        }

        if (compiled.cards.length === 0) {
          throw new ProjectContextError(404, 'No matching employees found in this project.');
        }

        const evaluations = compiled.cards.map((card) => evaluateAdjustmentForCard(card, payload));
        const toCreate = evaluations.filter((e) => !e.willSkip);
        const skipped = evaluations
          .filter((e) => e.willSkip)
          .map((e) => ({
            employeeId: e.employeeId,
            employeeCode: e.employeeCode,
            fullName: e.fullName,
            reason: e.skipReason || 'Skipped',
          }));

        if (toCreate.length === 0) {
          throw new ProjectContextError(
            400,
            'No adjustments could be applied (selected workers have 0.00h OT remaining).'
          );
        }

        const created = [];
        for (const e of toCreate) {
          const row = await tx.mF_OP_TimeCardAdjustment.create({
            data: {
              projectId,
              month: payload.month,
              employeeId: e.employeeId,
              scope,
              batchId,
              idempotencyKey: payload.idempotencyKey,
              adjustmentType: payload.adjustmentType,
              direction: payload.direction,
              category: payload.category,
              requestedValue: e.requestedValue,
              appliedValue: e.appliedValue,
              skippedValue: e.skippedValue,
              wasCapped: e.wasCapped,
              appliedRate: e.appliedOtRate,
              computedAmount: e.computedAmount,
              baseRateSource: e.baseRateSource,
              isFlatRateOverride: e.isFlatRateOverride,
              reason: payload.reason,
              status: 'APPROVED',
              createdById: actor.createdById,
              createdByName: actor.createdByName,
            },
          });
          created.push(serializeTimeCardAdjustment(row));
        }

        return {
          batchId,
          scope,
          createdCount: created.length,
          cappedCount: created.filter((c) => c.wasCapped).length,
          skippedCount: skipped.length,
          skipped,
          adjustments: created,
        };
      },
      { timeout: 30000 }
    );

    res.status(201).json({
      duplicate: false,
      ...result,
    });
  } catch (err: any) {
    // Handle concurrent duplicate idempotencyKey race (Prisma P2002)
    if (err?.code === 'P2002' && req.body?.idempotencyKey) {
      try {
        const projectId = await resolveStrictProjectId(req);
        const existing = await prisma.mF_OP_TimeCardAdjustment.findMany({
          where: { projectId, idempotencyKey: String(req.body.idempotencyKey).trim() },
        });
        if (existing.length > 0) {
          res.status(200).json({
            duplicate: true,
            batchId: existing[0].batchId,
            createdCount: existing.length,
            skippedCount: 0,
            cappedCount: existing.filter((r) => r.wasCapped).length,
            adjustments: existing.map(serializeTimeCardAdjustment),
          });
          return;
        }
      } catch {
        // Fall through to standard error handler
      }
    }
    handleControllerError(res, err, 'Failed to apply time card adjustments.');
  }
};

/**
 * GET /api/time-cards/adjustments?month=YYYY-MM&employeeId=...
 * Returns adjustment history (APPROVED + REVERSED) for audit & undo.
 */
export const listTimeCardAdjustments = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);
    const month = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    const employeeId = typeof req.query.employeeId === 'string' ? req.query.employeeId.trim() : '';
    const batchId = typeof req.query.batchId === 'string' ? req.query.batchId.trim() : '';

    if (month && !isValidYearMonth(month)) {
      res.status(400).json({ error: 'Invalid month format. Expected YYYY-MM.' });
      return;
    }

    const rows = await prisma.mF_OP_TimeCardAdjustment.findMany({
      where: {
        projectId,
        ...(month ? { month } : {}),
        ...(employeeId ? { employeeId } : {}),
        ...(batchId ? { batchId } : {}),
      },
      include: {
        employee: {
          select: {
            callingName: true,
            corporateEmployee: { select: { employeeCode: true, fullName: true } },
          },
        },
      },
      orderBy: [{ createdAt: 'desc' }],
      take: 500,
    });

    res.json({
      items: rows.map((r) => ({
        ...serializeTimeCardAdjustment(r),
        employeeCode: r.employee.corporateEmployee.employeeCode,
        employeeName: r.employee.corporateEmployee.fullName || r.employee.callingName || '—',
      })),
    });
  } catch (err) {
    handleControllerError(res, err, 'Failed to load time card adjustments.');
  }
};

/**
 * POST /api/time-cards/adjustments/:id/reverse
 * Soft-reverses a single adjustment row atomically (preserves full audit trail).
 */
export const reverseTimeCardAdjustment = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);
    const id = String(req.params.id || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (!id) {
      res.status(400).json({ error: 'Adjustment ID is required.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'A reversal reason (min 3 characters) is required.' });
      return;
    }

    const actor = await resolveActorInfo(req);

    const updated = await prisma.mF_OP_TimeCardAdjustment.updateMany({
      where: { id, projectId, status: 'APPROVED' },
      data: {
        status: 'REVERSED',
        reversalReason: reason.slice(0, 500),
        reversedById: actor.createdById,
        reversedByName: actor.createdByName,
        reversedAt: new Date(),
      },
    });

    if (updated.count === 0) {
      res.status(404).json({ error: 'Active adjustment not found or already reversed.' });
      return;
    }

    const record = await prisma.mF_OP_TimeCardAdjustment.findUnique({ where: { id } });
    res.json({
      adjustment: record ? serializeTimeCardAdjustment(record) : null,
      reversedCount: updated.count,
    });
  } catch (err) {
    handleControllerError(res, err, 'Failed to reverse time card adjustment.');
  }
};

/**
 * POST /api/time-cards/adjustments/batch/:batchId/reverse
 * Reverses all APPROVED adjustments belonging to a bulk batch atomically.
 */
export const reverseTimeCardAdjustmentBatch = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = await resolveStrictProjectId(req);
    const batchId = String(req.params.batchId || '').trim();
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim() : '';

    if (!batchId) {
      res.status(400).json({ error: 'Batch ID is required.' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ error: 'A reversal reason (min 3 characters) is required.' });
      return;
    }

    const actor = await resolveActorInfo(req);

    const updated = await prisma.mF_OP_TimeCardAdjustment.updateMany({
      where: { batchId, projectId, status: 'APPROVED' },
      data: {
        status: 'REVERSED',
        reversalReason: reason.slice(0, 500),
        reversedById: actor.createdById,
        reversedByName: actor.createdByName,
        reversedAt: new Date(),
      },
    });

    if (updated.count === 0) {
      res.status(404).json({ error: 'No active adjustments found for this batch.' });
      return;
    }

    res.json({
      batchId,
      reversedCount: updated.count,
    });
  } catch (err) {
    handleControllerError(res, err, 'Failed to reverse adjustment batch.');
  }
};
