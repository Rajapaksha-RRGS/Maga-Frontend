import { Request, Response } from 'express';
import { EmployeeType } from '@prisma/client';
import prisma from '../config/prisma';
import { getColomboTodayUtc, syncDueScheduledTransfers } from '../utils/transferEffectiveHelper';

export interface SiteAdminNotificationPayload {
  id: string;
  title: string;
  message: string;
  type: 'warning' | 'info' | 'success' | 'error';
  timestamp: string;
  read: boolean;
  link?: string;
  actionText?: string;
  priority: 1 | 2 | 3 | 4;
}

/**
 * GET /api/notifications/site-admin
 * Aggregates live, batched, actionable notifications for a Site Admin directly from
 * operational tables (no separate notifications table required; resolved items auto-clear).
 */
export const getSiteAdminNotifications = async (req: Request, res: Response): Promise<void> => {
  try {
    const projectId = req.resolvedProjectId || req.resolvedTenantId || req.user?.tenantId;
    if (!projectId || projectId === 'GLOBAL' || projectId === 'superadmin') {
      res.json({ items: [], total: 0, generatedAt: new Date().toISOString() });
      return;
    }

    await syncDueScheduledTransfers();

    const todayColombo = getColomboTodayUtc();
    const tomorrowColombo = new Date(todayColombo.getTime() + 24 * 60 * 60 * 1000);
    const nowIso = new Date().toISOString();

    // Fetch all live counts in parallel to keep response latency minimal.
    const [
      pendingSheetsCount,
      inboundReleasesCount,
      zeroRateCount,
      openCheckoutsCount,
      unsentHoWorkersCount,
      unsentHoPartnersCount,
      unsentHrTransfersCount,
      tmpCodesCount,
      scheduledTransfersCount,
      activeEmployeesCount,
      assignedTodayRows,
      specialDayPendingCount,
      unsubmittedEquipmentLogsCount,
    ] = await Promise.all([
      // Priority 1: Submitted daily sheets awaiting approval
      prisma.mF_OP_DailySheet.count({
        where: {
          projectId,
          OR: [
            { status: 'submitted' },
            { laborStatus: 'submitted' },
            { operatorStatus: 'submitted' },
            { equipmentStatus: 'submitted' },
          ],
        },
      }),
      // Priority 1: Inbound inter-site employee release requests
      prisma.mF_G_EmployeeTransfer.count({
        where: {
          fromProjectId: projectId,
          status: 'pending_approval',
        },
      }),
      // Priority 1: Active employees missing a configured daily rate (blocks time entry approval)
      prisma.mF_P_Employee.count({
        where: {
          projectId,
          status: 'active',
          dailyRate: { lte: 0 },
        },
      }),
      // Priority 1: Past time entries still missing clock-out time
      prisma.mF_OP_TimeEntry.count({
        where: {
          projectId,
          date: { lt: todayColombo },
          inTime: { not: null },
          OR: [{ outTime: null }, { outTime: '' }],
        },
      }),
      // Priority 2: Direct-registered workers not yet emailed to Head Office
      prisma.mF_P_Employee.count({
        where: {
          projectId,
          corporateEmployee: {
            isDirectRegistered: true,
            hoEmailSentAt: null,
          },
        },
      }),
      // Priority 2: Direct-registered business partners not yet emailed to Head Office
      prisma.mF_G_BusinessPartner.count({
        where: {
          registeredProjectId: projectId,
          isDirectRegistered: true,
          hoEmailSentAt: null,
        },
      }),
      // Priority 2: Approved inbound internal transfers not yet emailed to HR
      prisma.mF_G_EmployeeTransfer.count({
        where: {
          toProjectId: projectId,
          fromProjectId: { not: null },
          status: { in: ['scheduled', 'active', 'transferred'] },
          hrEmailSentAt: null,
          corporateEmployee: {
            tradeGroup: { employeeType: EmployeeType.INTERNAL },
          },
        },
      }),
      // Priority 2: Temporary (-TMP-) codes waiting for permanent HO code replacement
      prisma.mF_P_Employee.count({
        where: {
          projectId,
          status: 'active',
          corporateEmployee: {
            employeeCode: { contains: '-TMP-' },
          },
        },
      }),
      // Priority 3: Scheduled transfers taking effect today or tomorrow
      prisma.mF_G_EmployeeTransfer.count({
        where: {
          status: 'scheduled',
          startDate: { lte: tomorrowColombo },
          OR: [{ toProjectId: projectId }, { fromProjectId: projectId }],
        },
      }),
      // Priority 3: Active employees for unassigned-today calculation
      prisma.mF_P_Employee.count({
        where: {
          projectId,
          status: 'active',
        },
      }),
      // Distinct employees already assigned today (labour or operator)
      prisma.mF_OP_DailyAssignment.findMany({
        where: {
          dailySheet: {
            projectId,
            date: todayColombo,
          },
        },
        select: { employeeId: true },
        distinct: ['employeeId'],
      }),
      // Priority 1: Submitted Sunday / Poya / Holiday entries needing OT verification
      prisma.mF_OP_TimeEntry.count({
        where: {
          projectId,
          status: 'submitted',
          effectiveDayType: {
            code: { in: ['SUNDAY', 'POYA', 'PUBLIC_HOLIDAY', 'HOLIDAY'] },
          },
        },
      }),
      // Priority 3: Today's assigned equipment missing a daily running log
      prisma.mF_OP_DailyEquipmentAssignment.count({
        where: {
          dailySheet: {
            projectId,
            date: todayColombo,
          },
          dailyLog: null,
        },
      }),
    ]);

    const items: SiteAdminNotificationPayload[] = [];
    const unassignedCount = Math.max(0, activeEmployeesCount - assignedTodayRows.length);

    if (pendingSheetsCount > 0) {
      items.push({
        id: `live-pending-sheets-${pendingSheetsCount}`,
        title: `${pendingSheetsCount} Daily Sheet${pendingSheetsCount !== 1 ? 's' : ''} Pending Approval`,
        message: 'Supervisor logs have been submitted and are awaiting your verification.',
        type: 'warning',
        timestamp: 'Live',
        read: false,
        link: '/admin/approvals',
        actionText: 'Review Approvals',
        priority: 1,
      });
    }

    if (specialDayPendingCount > 0) {
      items.push({
        id: `live-special-day-${specialDayPendingCount}`,
        title: `${specialDayPendingCount} Holiday / Sunday Entr${specialDayPendingCount !== 1 ? 'ies' : 'y'} Pending`,
        message: 'Special-day time entries require OT multiplier verification before approval.',
        type: 'warning',
        timestamp: 'Live',
        read: false,
        link: '/admin/approvals',
        actionText: 'Verify Special Days',
        priority: 1,
      });
    }

    if (inboundReleasesCount > 0) {
      items.push({
        id: `live-inbound-releases-${inboundReleasesCount}`,
        title: `${inboundReleasesCount} Transfer Release Request${inboundReleasesCount !== 1 ? 's' : ''}`,
        message: 'Another project site requested release of your internal employee(s).',
        type: 'warning',
        timestamp: 'Live',
        read: false,
        link: '/admin/employees',
        actionText: 'Review Transfers',
        priority: 1,
      });
    }

    if (zeroRateCount > 0) {
      items.push({
        id: `live-zero-rate-${zeroRateCount}`,
        title: `${zeroRateCount} Employee${zeroRateCount !== 1 ? 's' : ''} Missing Daily Rate`,
        message: 'Active workers have a 0.00 daily rate. Time entry approval is blocked until rates are set.',
        type: 'error',
        timestamp: 'Live',
        read: false,
        link: '/admin/employees',
        actionText: 'Update Rates',
        priority: 1,
      });
    }

    if (openCheckoutsCount > 0) {
      items.push({
        id: `live-open-checkouts-${openCheckoutsCount}`,
        title: `${openCheckoutsCount} Missing Check-Out${openCheckoutsCount !== 1 ? 's' : ''}`,
        message: 'Previous-day time entries have a check-in time without a recorded check-out.',
        type: 'warning',
        timestamp: 'Live',
        read: false,
        link: '/admin/approvals',
        actionText: 'Fix Check-Outs',
        priority: 1,
      });
    }

    if (unsentHoWorkersCount > 0) {
      items.push({
        id: `live-unsent-ho-workers-${unsentHoWorkersCount}`,
        title: `${unsentHoWorkersCount} Direct Worker${unsentHoWorkersCount !== 1 ? 's' : ''} Unsent to HO`,
        message: 'Site-registered workers are active and waiting to be emailed to Head Office.',
        type: 'info',
        timestamp: 'Pending HO',
        read: false,
        link: '/admin/employees',
        actionText: 'Send to Head Office',
        priority: 2,
      });
    }

    if (unsentHoPartnersCount > 0) {
      items.push({
        id: `live-unsent-ho-partners-${unsentHoPartnersCount}`,
        title: `${unsentHoPartnersCount} Business Partner${unsentHoPartnersCount !== 1 ? 's' : ''} Unsent to HO`,
        message: 'New site-registered subcontractor details have not been emailed to Head Office yet.',
        type: 'info',
        timestamp: 'Pending HO',
        read: false,
        link: '/admin/business-partners',
        actionText: 'View Partners',
        priority: 2,
      });
    }

    if (unsentHrTransfersCount > 0) {
      items.push({
        id: `live-unsent-hr-transfers-${unsentHrTransfersCount}`,
        title: `${unsentHrTransfersCount} Transfer${unsentHrTransfersCount !== 1 ? 's' : ''} Pending HR Email`,
        message: 'Approved internal transfers received by your site are ready to send to HR as Excel.',
        type: 'info',
        timestamp: 'Pending HR',
        read: false,
        link: '/admin/employees',
        actionText: 'Send to HR',
        priority: 2,
      });
    }

    if (tmpCodesCount > 0) {
      items.push({
        id: `live-tmp-codes-${tmpCodesCount}`,
        title: `${tmpCodesCount} Temporary Code${tmpCodesCount !== 1 ? 's' : ''} Active`,
        message: 'Replace -TMP- codes with official Head Office codes once received.',
        type: 'warning',
        timestamp: 'Action Needed',
        read: false,
        link: '/admin/employees',
        actionText: 'View TMP Workers',
        priority: 2,
      });
    }

    if (unassignedCount > 0 && activeEmployeesCount > 0) {
      items.push({
        id: `live-unassigned-${unassignedCount}`,
        title: `${unassignedCount} Unassigned Worker${unassignedCount !== 1 ? 's' : ''} Today`,
        message: 'Active site employees are not yet assigned to a supervisor for today.',
        type: 'warning',
        timestamp: 'Today',
        read: false,
        link: '/admin/assignments/labour',
        actionText: 'View Labour Assign',
        priority: 3,
      });
    }

    if (scheduledTransfersCount > 0) {
      items.push({
        id: `live-scheduled-transfers-${scheduledTransfersCount}`,
        title: `${scheduledTransfersCount} Scheduled Transfer${scheduledTransfersCount !== 1 ? 's' : ''} Due Soon`,
        message: 'Internal employee transfer(s) are scheduled to take effect today or tomorrow.',
        type: 'info',
        timestamp: 'Upcoming',
        read: false,
        link: '/admin/employees',
        actionText: 'View Transfers',
        priority: 3,
      });
    }

    if (unsubmittedEquipmentLogsCount > 0) {
      items.push({
        id: `live-eq-logs-${unsubmittedEquipmentLogsCount}`,
        title: `${unsubmittedEquipmentLogsCount} Equipment Log${unsubmittedEquipmentLogsCount !== 1 ? 's' : ''} Pending Today`,
        message: 'Assigned equipment items do not have a daily running log entered for today yet.',
        type: 'info',
        timestamp: 'Today',
        read: false,
        link: '/admin/assignments/equipment',
        actionText: 'View Equipment',
        priority: 3,
      });
    }

    items.sort((a, b) => a.priority - b.priority);

    res.json({
      items,
      total: items.length,
      generatedAt: nowIso,
    });
  } catch (error: any) {
    console.error('Error fetching site admin notifications:', error);
    res.status(500).json({ error: error?.message || 'Failed to fetch notifications' });
  }
};
