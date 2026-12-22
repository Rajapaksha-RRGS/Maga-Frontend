import 'dotenv/config';
import nodemailer from 'nodemailer';
import jwt from 'jsonwebtoken';

// ── JWT Magic Link Token Helpers ───────────────────────────────────────────
function getTransferJwtSecret(): string {
  const secret = process.env.JWT_SECRET?.trim();
  if (!secret) {
    throw new Error('JWT_SECRET environment variable must be configured for transfer authorization tokens.');
  }
  return secret;
}

export function generateTransferApprovalToken(transferId: string, approverEmail?: string | null): string {
  const secret = getTransferJwtSecret();
  const payload: Record<string, string> = {
    transferId,
    action: 'release_transfer',
  };
  if (approverEmail && approverEmail.trim()) {
    payload.approverEmail = approverEmail.trim().toLowerCase();
  }
  return jwt.sign(payload, secret, { expiresIn: '72h' });
}

export function verifyTransferTokenPayload(
  token: string
): { transferId: string; approverEmail?: string } | null {
  try {
    const secret = getTransferJwtSecret();
    const decoded = jwt.verify(token, secret) as any;
    if (decoded && decoded.transferId && decoded.action === 'release_transfer') {
      return {
        transferId: decoded.transferId,
        ...(decoded.approverEmail ? { approverEmail: String(decoded.approverEmail).trim().toLowerCase() } : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

// ── Transporter Helper (Dynamically Evaluated) ─────────────────────────────
function getTransporter() {
  const host = process.env.SMTP_HOST || 'smtp.gmail.com';
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const isSecure = process.env.SMTP_SECURE === 'true' || port === 465;

  if (!user || !pass) {
    return null;
  }

  return nodemailer.createTransport({
    host,
    port,
    secure: isSecure,
    auth: { user, pass },
  });
}

function getFrontendBaseUrl(): string {
  const raw = process.env.FRONTEND_URL || process.env.APP_URL || 'https://maga-labor-enty.vercel.app';
  return raw.trim().replace(/\/+$/, '');
}

/**
 * Dispatches an email or logs a rich formatted preview if SMTP is not configured.
 */
async function sendMailSafe(options: {
  to: string | string[];
  cc?: string | string[];
  subject: string;
  html: string;
  text?: string;
  attachments?: Array<{
    filename: string;
    content: Buffer;
    contentType?: string;
  }>;
  skipTestCc?: boolean;
}): Promise<{ success: boolean; messageId?: string; error?: string; mock?: boolean }> {
  try {
    const transporter = getTransporter();
    const smtpUser = process.env.SMTP_USER;

    // Sender resolution: If using a Gmail account, 'from' must match SMTP_USER to avoid Google rejection
    const fromAddress =
      smtpUser && smtpUser.includes('@gmail.com')
        ? `"MAGA Mobilization Portal" <${smtpUser}>`
        : process.env.SMTP_FROM || (smtpUser ? `"MAGA Mobilization Portal" <${smtpUser}>` : 'MAGA Mobilization Portal <no-reply@maga.lk>');

    let toRecipients = Array.isArray(options.to) ? options.to.filter(Boolean) : [options.to].filter(Boolean);
    let ccRecipients = Array.isArray(options.cc) ? options.cc.filter(Boolean) : (options.cc ? [options.cc].filter(Boolean) : []);

    // For developer testing: if project emails in DB are dummy (@maga.lk), always CC the test SMTP_USER so they see the real email
    if (!options.skipTestCc && smtpUser && !toRecipients.includes(smtpUser) && !ccRecipients.includes(smtpUser)) {
      ccRecipients.push(smtpUser);
    }

    if (toRecipients.length === 0) {
      if (smtpUser) {
        toRecipients = [smtpUser];
      } else {
        console.warn('[EMAIL SERVICE] No valid recipient specified. Skipping dispatch.');
        return { success: false, error: 'No valid recipient email specified.' };
      }
    }

    if (!transporter) {
      console.log('─────────────────────────────────────────────────────────────────');
      console.log('📧 [MAGA EMAIL SERVICE - DEV/MOCK DISPATCH]');
      console.log(`   To:      ${toRecipients.join(', ')}`);
      if (ccRecipients.length > 0) console.log(`   CC:      ${ccRecipients.join(', ')}`);
      console.log(`   Subject: ${options.subject}`);
      if (options.attachments?.length) {
        console.log(`   Files:   ${options.attachments.map((a) => `${a.filename} (${a.content.length} bytes)`).join(', ')}`);
      }
      console.log(`   Notice:  SMTP_USER is not configured in .env. To send real emails,`);
      console.log(`            set SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS in backend/.env`);
      console.log('─────────────────────────────────────────────────────────────────');
      return { success: true, mock: true, messageId: `mock-${Date.now()}` };
    }

    console.log(`[EMAIL SERVICE] Sending email to: ${toRecipients.join(', ')} (CC: ${ccRecipients.join(', ')}) ...`);

    const info = await transporter.sendMail({
      from: fromAddress,
      to: toRecipients.join(', '),
      cc: ccRecipients.length > 0 ? ccRecipients.join(', ') : undefined,
      subject: options.subject,
      text: options.text || 'Please view this message in an HTML-capable email viewer.',
      html: options.html,
      attachments: options.attachments,
    });

    console.log(`[EMAIL SERVICE] SUCCESS! Email delivered with ID: ${info.messageId}`);
    return { success: true, messageId: info.messageId };
  } catch (error: any) {
    console.error('[EMAIL SERVICE ERROR] Failed to send email:', error);
    // Return gracefully so the calling transaction does not crash due to SMTP server issues
    return { success: false, error: error?.message || 'SMTP dispatch failed.' };
  }
}

// ── Email Styling Helpers ──────────────────────────────────────────────────
function getMagaHeader(title: string, subTitle: string = 'Inter-Site Personnel Mobilization & Transfer Advisory'): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: linear-gradient(135deg, #002B49 0%, #001B30 100%); border-top-left-radius: 8px; border-top-right-radius: 8px; padding: 24px 28px; color: #FFFFFF;">
      <tr>
        <td>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td style="vertical-align: middle;">
                <div style="font-size: 20px; font-weight: 800; letter-spacing: 1.5px; color: #FFFFFF; font-family: 'Segoe UI', Helvetica, Arial, sans-serif;">
                  MAGA
                </div>
                <div style="font-size: 11px; font-weight: 600; letter-spacing: 0.5px; color: #E5A93C; text-transform: uppercase; margin-top: 2px;">
                  MAGA ENGINEERING (PVT) LTD
                </div>
                <div style="font-size: 12px; color: #B0C4DE; margin-top: 4px;">
                  ${subTitle}
                </div>
              </td>
              <td align="right" style="vertical-align: middle;">
                <span style="background: rgba(229, 169, 60, 0.15); border: 1px solid #E5A93C; color: #FFD27D; font-size: 11px; font-weight: 700; padding: 5px 12px; border-radius: 20px; text-transform: uppercase; letter-spacing: 0.5px; display: inline-block;">
                  Official Notice
                </span>
              </td>
            </tr>
          </table>
          <div style="height: 1px; background: rgba(255,255,255,0.15); margin: 18px 0 14px 0;"></div>
          <div style="font-size: 16px; font-weight: 700; color: #FFFFFF;">
            ${title}
          </div>
        </td>
      </tr>
    </table>
  `;
}

function getMagaFooter(): string {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #001B30; border-bottom-left-radius: 8px; border-bottom-right-radius: 8px; padding: 22px 28px; color: #B0C4DE; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; font-size: 11px;">
      <tr>
        <td>
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
            <tr>
              <td>
                <div style="font-size: 13px; font-weight: 700; color: #FFFFFF; letter-spacing: 0.5px;">
                  MAGA ENGINEERING (PVT) LTD
                </div>
                <div style="color: #E5A93C; font-size: 10px; font-weight: 600; text-transform: uppercase; margin-top: 2px;">
                  Central Human Resource &amp; Plant Mobilization Division
                </div>
              </td>
              <td align="right" style="vertical-align: middle;">
                <span style="border: 1px solid rgba(255,255,255,0.2); padding: 3px 8px; border-radius: 4px; color: #94A3B8; font-size: 10px;">
                  ISO 9001 &bull; 14001 &bull; 45001
                </span>
              </td>
            </tr>
          </table>

          <div style="height: 1px; background: rgba(255,255,255,0.1); margin: 14px 0 12px 0;"></div>

          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="color: #94A3B8; font-size: 11px; line-height: 1.6;">
            <tr>
              <td>
                Head Office: 200, Nawala Road, Narahenpita, Colombo 05, Sri Lanka<br/>
                Phone: +94 11 280 8835 &bull; Email: <a href="mailto:info@maga.lk" style="color: #E5A93C; text-decoration: none;">info@maga.lk</a> &bull; Web: <a href="https://www.maga.lk" style="color: #E5A93C; text-decoration: none;">www.maga.lk</a>
              </td>
            </tr>
            <tr>
              <td style="padding-top: 10px; font-size: 10px; color: #64748B; font-style: italic;">
                Confidentiality Notice: This is an automated corporate notification generated by the MAGA Central ERP. If received in error, please notify Central Administration.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  `;
}

// ── Types ──────────────────────────────────────────────────────────────────
export interface TransferNotificationPayload {
  transferId: string;
  employee: {
    fullName: string;
    employeeCode: string;
    nicNo?: string | null;
    tradeGroupName?: string | null;
  };
  fromProject: {
    projectCode: string;
    projectName: string;
    email?: string | null;
    projectManager?: string | null;
  };
  toProject: {
    projectCode: string;
    projectName: string;
    email?: string | null;
    projectManager?: string | null;
  };
  requestedDate: Date | string;
  effectiveReleaseDate?: Date | string;
  requestRemarks?: string | null;
  releaseRemarks?: string | null;
}

// ── 1. SEND TRANSFER REQUEST EMAIL (Action Required from Releasing PM) ─────
export async function sendTransferRequestedEmail(data: TransferNotificationPayload): Promise<void> {
  const reqDateStr = new Date(data.requestedDate).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const token = generateTransferApprovalToken(data.transferId, data.fromProject.email);
  const baseUrl = getFrontendBaseUrl();
  const reviewPortalUrl = `${baseUrl}/transfers/review?token=${token}`;

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Inter-Site Transfer Request</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 650px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              `ACTION REQUIRED: Inter-Site Personnel Transfer Request`,
              `Mobilization Request for ${data.employee.fullName} (${data.employee.employeeCode})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Project Manager / Site Administrator</strong> (<strong>${data.fromProject.projectName}</strong> - <code>${data.fromProject.projectCode}</code>),
              </p>
              <p style="margin: 0 0 20px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                A mobilization request has been submitted by <strong>${data.toProject.projectName} (${data.toProject.projectCode})</strong> to transfer the following employee from your project site to their station.
              </p>

              <!-- Personnel Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; margin-bottom: 20px; overflow: hidden;">
                <tr>
                  <td style="padding: 14px 18px; border-bottom: 1px solid #E2E8F0; background: #0F172A; color: #FFFFFF;">
                    <div style="font-size: 11px; text-transform: uppercase; letter-spacing: 0.8px; color: #94A3B8; font-weight: 600;">
                      Personnel Identification &amp; Trade
                    </div>
                    <div style="font-size: 16px; font-weight: 700; color: #FFFFFF; margin-top: 2px;">
                      ${data.employee.fullName}
                    </div>
                  </td>
                </tr>
                <tr>
                  <td style="padding: 16px 18px;">
                    <table role="presentation" width="100%" cellpadding="6" cellspacing="0" style="font-size: 13px; color: #334155;">
                      <tr>
                        <td width="35%" style="color: #64748B; font-weight: 500;">Employee / EPF Code:</td>
                        <td width="65%" style="font-weight: 700; font-family: monospace; color: #0F172A;">${data.employee.employeeCode}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">National Identity (NIC):</td>
                        <td style="font-weight: 600;">${data.employee.nicNo || 'N/A'}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Designation / Trade:</td>
                        <td>
                          <span style="background: #E2E8F0; color: #1E293B; font-weight: 600; padding: 2px 8px; border-radius: 4px; font-size: 12px;">
                            ${data.employee.tradeGroupName || 'General Labour'}
                          </span>
                        </td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Current Project Station:</td>
                        <td style="font-weight: 600; color: #B45309;">${data.fromProject.projectName} (${data.fromProject.projectCode})</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Requesting Project Station:</td>
                        <td style="font-weight: 600; color: #0284C7;">${data.toProject.projectName} (${data.toProject.projectCode})</td>
                      </tr>
                    </table>
                  </td>
                </tr>
              </table>

              <!-- Transfer Details Card -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #FFFBEB; border: 1px solid #FDE68A; border-radius: 6px; margin-bottom: 22px;">
                <tr>
                  <td style="padding: 14px 18px;">
                    <div style="font-size: 12px; font-weight: 700; color: #92400E; text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 8px;">
                      Requested Mobilization Timeline
                    </div>
                    <div style="font-size: 13px; color: #78350F; line-height: 1.5;">
                      <div><strong>Requested Transfer Date:</strong> <span style="background: #FEEBC8; padding: 3px 8px; border-radius: 4px; font-weight: 700; color: #744210;">${reqDateStr}</span></div>
                      ${data.requestRemarks ? `<div style="margin-top: 8px;"><strong>Request Justification / Scope:</strong> <em>"${data.requestRemarks}"</em></div>` : ''}
                    </div>
                  </td>
                </tr>
              </table>

              <!-- Action Call to Action Button -->
              <div style="text-align: center; margin: 28px 0 20px 0;">
                <a href="${reviewPortalUrl}" style="background-color: #002B49; color: #FFFFFF; font-weight: 700; font-size: 14px; text-decoration: none; padding: 12px 28px; border-radius: 6px; display: inline-block; letter-spacing: 0.5px; box-shadow: 0 2px 6px rgba(0,43,73,0.3);">
                  Review &amp; Confirm Release Date
                </a>
              </div>

              <p style="text-align: center; font-size: 11px; color: #64748B; margin: 0;">
                Alternatively, open your Site Management Portal &gt; Employees Master &gt; Pending Inter-Site Release Requests.
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const recipients = [data.fromProject.email].filter(Boolean) as string[];
  const ccRecipients = [data.toProject.email].filter(Boolean) as string[];

  await sendMailSafe({
    to: recipients.length > 0 ? recipients : ['projectmanager@maga.lk'],
    cc: ccRecipients,
    subject: `[ACTION REQUIRED] Inter-Site Transfer Request: ${data.employee.employeeCode} - ${data.employee.fullName} (${data.fromProject.projectCode} → ${data.toProject.projectCode})`,
    html,
  });
}

// ── 2. SEND TRANSFER APPROVED & AUTO-TRANSFERRED EMAIL ─────────────────────
export async function sendTransferApprovedEmail(data: TransferNotificationPayload): Promise<void> {
  const reqDateStr = new Date(data.requestedDate).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
  const actualDateStr = new Date(data.effectiveReleaseDate || data.requestedDate).toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Transfer Approved & Mobilized</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 650px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              `CONFIRMED: Personnel Mobilization & Transfer Complete`,
              `Automated Handshake Execution Completed for ${data.employee.fullName}`
            )}

            <div style="padding: 24px 28px;">
              <div style="background: #ECFDF5; border: 1px solid #A7F3D0; border-radius: 6px; padding: 14px 18px; margin-bottom: 20px;">
                <div style="font-size: 14px; font-weight: 700; color: #065F46; display: flex; align-items: center; gap: 8px;">
                  &#10004; Transfer Confirmed &amp; Auto-Executed
                </div>
                <div style="font-size: 13px; color: #047857; margin-top: 4px; line-height: 1.5;">
                  The releasing project manager has approved this transfer. The employee has been automatically deactivated at <strong>${data.fromProject.projectName}</strong> and enrolled into the active roster of <strong>${data.toProject.projectName}</strong>.
                </div>
              </div>

              <!-- Personnel & Timeline Table -->
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; margin-bottom: 20px;">
                <tr>
                  <td style="padding: 16px 18px;">
                    <table role="presentation" width="100%" cellpadding="6" cellspacing="0" style="font-size: 13px; color: #334155;">
                      <tr>
                        <td width="35%" style="color: #64748B; font-weight: 500;">Personnel Name:</td>
                        <td width="65%" style="font-weight: 700; color: #0F172A;">${data.employee.fullName} (${data.employee.employeeCode})</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Trade Group:</td>
                        <td style="font-weight: 600;">${data.employee.tradeGroupName || 'General Labour'}</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Released From:</td>
                        <td style="font-weight: 600; color: #475569;">${data.fromProject.projectName} (${data.fromProject.projectCode})</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Transferred To:</td>
                        <td style="font-weight: 700; color: #0369A1;">${data.toProject.projectName} (${data.toProject.projectCode})</td>
                      </tr>
                      <tr>
                        <td style="color: #64748B; font-weight: 500;">Originally Requested Date:</td>
                        <td style="color: #64748B;">${reqDateStr}</td>
                      </tr>
                      <tr style="background: #FEF3C7;">
                        <td style="color: #92400E; font-weight: 700; padding: 8px 6px;">Actual Effective Release Date:</td>
                        <td style="font-weight: 800; color: #78350F; padding: 8px 6px; font-size: 14px;">${actualDateStr}</td>
                      </tr>
                      ${data.releaseRemarks ? `
                      <tr>
                        <td style="color: #64748B; font-weight: 500; vertical-align: top;">Releasing Remarks:</td>
                        <td style="font-style: italic; color: #1E293B;">"${data.releaseRemarks}"</td>
                      </tr>` : ''}
                    </table>
                  </td>
                </tr>
              </table>

              <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0;">
                Both project sites may now view this updated status under their respective Daily Sheets and Employee Masters.
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const recipients = [data.toProject.email, data.fromProject.email].filter(Boolean) as string[];

  await sendMailSafe({
    to: recipients.length > 0 ? recipients : ['projectmanager@maga.lk'],
    subject: `[CONFIRMED] Personnel Transferred: ${data.employee.employeeCode} - ${data.employee.fullName} (${data.fromProject.projectCode} → ${data.toProject.projectCode})`,
    html,
  });
}

// ── 3. SEND TRANSFER REJECTED EMAIL ───────────────────────────────────────
export async function sendTransferRejectedEmail(data: TransferNotificationPayload & { reason: string }): Promise<void> {
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Transfer Request Declined</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 650px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              `NOTICE: Inter-Site Personnel Transfer Declined`,
              `Request for ${data.employee.fullName} (${data.employee.employeeCode})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Project Manager</strong> (<strong>${data.toProject.projectName}</strong>),
              </p>
              <p style="margin: 0 0 18px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                Your transfer request for <strong>${data.employee.fullName} (${data.employee.employeeCode})</strong> stationed at <strong>${data.fromProject.projectName}</strong> has been <strong>declined</strong> by the releasing station at this time.
              </p>

              <div style="background: #FEF2F2; border: 1px solid #FCA5A5; border-radius: 6px; padding: 14px 18px; margin-bottom: 20px;">
                <div style="font-size: 12px; font-weight: 700; color: #991B1B; text-transform: uppercase; letter-spacing: 0.5px;">
                  Reason / Justification Provided by Releasing Station:
                </div>
                <div style="font-size: 13px; color: #7F1D1D; margin-top: 6px; font-style: italic;">
                  "${data.reason || 'Not specified by project manager.'}"
                </div>
              </div>

              <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0;">
                If you have queries regarding labor allocation, please liaise directly with the Project Manager of ${data.fromProject.projectName} or Head Office Plant &amp; Labor Administration.
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const recipients = [data.toProject.email].filter(Boolean) as string[];

  await sendMailSafe({
    to: recipients.length > 0 ? recipients : ['projectmanager@maga.lk'],
    subject: `[DECLINED] Inter-Site Transfer Request: ${data.employee.employeeCode} - ${data.employee.fullName}`,
    html,
  });
}

// ── 3B. SEND TRANSFER CANCELLED EMAIL (Withdrawn by Requesting Site) ───────
export async function sendTransferCancelledEmail(
  data: TransferNotificationPayload & { reason?: string }
): Promise<void> {
  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Transfer Request Cancelled</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 650px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              `NOTICE: Inter-Site Transfer Request Cancelled`,
              `Request withdrawn for ${data.employee.fullName} (${data.employee.employeeCode})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 16px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Project Manager</strong> (<strong>${data.fromProject.projectName}</strong>),
              </p>
              <p style="margin: 0 0 18px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                The transfer request submitted by <strong>${data.toProject.projectName} (${data.toProject.projectCode})</strong> for <strong>${data.employee.fullName} (${data.employee.employeeCode})</strong> has been <strong>cancelled</strong> by the requesting site. No action is required from your station.
              </p>

              <div style="background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 6px; padding: 14px 18px; margin-bottom: 20px;">
                <div style="font-size: 12px; font-weight: 700; color: #334155; text-transform: uppercase; letter-spacing: 0.5px;">
                  Cancellation Remarks:
                </div>
                <div style="font-size: 13px; color: #475569; margin-top: 6px; font-style: italic;">
                  "${data.reason || 'Withdrawn by requesting project site.'}"
                </div>
              </div>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  const recipients = [data.fromProject.email].filter(Boolean) as string[];
  const ccRecipients = [data.toProject.email].filter(Boolean) as string[];

  await sendMailSafe({
    to: recipients.length > 0 ? recipients : ['projectmanager@maga.lk'],
    cc: ccRecipients,
    subject: `[CANCELLED] Inter-Site Transfer Request: ${data.employee.employeeCode} - ${data.employee.fullName}`,
    html,
  });
}

// ── 4. SEND DIRECT SITE REGISTRATION EXCEL REPORT TO HEAD OFFICE ────────────
export interface DirectRegistrationEmailPayload {
  to: string;
  category: 'INTERNAL' | 'EXTERNAL';
  projectCode: string;
  projectName: string;
  recordCount: number;
  excelFilename: string;
  excelBuffer: Buffer;
  submittedBy?: string;
  previewRows: Array<{
    employeeCode: string;
    fullName: string;
    nicNo: string;
    tradeGroupName: string;
    businessPartnerName?: string | null;
  }>;
}

export async function sendDirectRegistrationHOEmail(
  data: DirectRegistrationEmailPayload
): Promise<{ success: boolean; messageId?: string; error?: string; mock?: boolean }> {
  const isExternal = data.category === 'EXTERNAL';
  const categoryLabel = isExternal ? 'External Labors (Supply / Foreign)' : 'Internal Labors';
  const sentAtStr = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const escapeHtml = (val: string) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const maxPreview = 15;
  const shownRows = data.previewRows.slice(0, maxPreview);
  const remaining = Math.max(0, data.previewRows.length - shownRows.length);

  const tableRowsHtml = shownRows
    .map(
      (r, idx) => `
      <tr style="background: ${idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'};">
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; font-weight: 600; color: #0F172A; font-size: 12px;">${escapeHtml(r.employeeCode)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #1E293B; font-size: 12px;">${escapeHtml(r.fullName)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; color: #334155; font-size: 12px;">${escapeHtml(r.nicNo)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #334155; font-size: 12px;">${escapeHtml(r.tradeGroupName)}</td>
        ${
          isExternal
            ? `<td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #475569; font-size: 12px;">${escapeHtml(r.businessPartnerName || '—')}</td>`
            : ''
        }
      </tr>`
    )
    .join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Direct Site Registration — ${categoryLabel}</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 700px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              `Direct Site Registered ${categoryLabel}`,
              `Project Site: ${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 14px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Head Office Team</strong>,
              </p>
              <p style="margin: 0 0 18px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                Please find attached the Excel sheet containing details of <strong>${data.recordCount}</strong> newly direct-registered <strong>${categoryLabel}</strong> worker${data.recordCount === 1 ? '' : 's'} submitted from <strong>${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})</strong>.
              </p>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; margin-bottom: 20px;">
                <tr>
                  <td style="padding: 12px 16px; font-size: 12px; color: #334155; line-height: 1.7;">
                    <div><strong>Project:</strong> ${escapeHtml(data.projectCode)} — ${escapeHtml(data.projectName)}</div>
                    <div><strong>Category:</strong> ${categoryLabel}</div>
                    <div><strong>Total Workers:</strong> ${data.recordCount}</div>
                    <div><strong>Submitted At:</strong> ${sentAtStr}${data.submittedBy ? ` by ${escapeHtml(data.submittedBy)}` : ''}</div>
                    <div><strong>Attachment:</strong> <code>${escapeHtml(data.excelFilename)}</code></div>
                  </td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 6px; overflow: hidden; border-collapse: collapse; margin-bottom: 14px;">
                <thead>
                  <tr style="background: #0F172A; color: #FFFFFF; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px;">
                    <th align="left" style="padding: 9px 10px;">Code</th>
                    <th align="left" style="padding: 9px 10px;">Full Name</th>
                    <th align="left" style="padding: 9px 10px;">NIC / Passport</th>
                    <th align="left" style="padding: 9px 10px;">Trade Group</th>
                    ${isExternal ? '<th align="left" style="padding: 9px 10px;">Business Partner</th>' : ''}
                  </tr>
                </thead>
                <tbody>
                  ${tableRowsHtml}
                </tbody>
              </table>

              ${
                remaining > 0
                  ? `<p style="font-size: 12px; color: #64748B; margin: 0 0 14px 0;">...and <strong>${remaining}</strong> more record${remaining === 1 ? '' : 's'} included in the attached Excel file.</p>`
                  : ''
              }

              <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0;">
                These workers are active on the project site for daily assignment and time card recording. Full details and document links are in the attached Excel workbook (<code>${escapeHtml(data.excelFilename)}</code>).
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  return sendMailSafe({
    to: data.to,
    skipTestCc: true,
    subject: `[Direct Site Registration - ${isExternal ? 'External' : 'Internal'}] ${data.projectCode} - ${data.recordCount} Worker${data.recordCount === 1 ? '' : 's'} (${new Date().toISOString().split('T')[0]})`,
    text: `Attached is ${data.excelFilename} containing ${data.recordCount} direct-registered ${categoryLabel} record(s) from ${data.projectCode} - ${data.projectName}.`,
    html,
    attachments: [
      {
        filename: data.excelFilename,
        content: data.excelBuffer,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    ],
  });
}

// ── 5. SEND DIRECT SITE REGISTRATION BUSINESS PARTNERS EXCEL TO HEAD OFFICE ───
export interface DirectRegistrationBpEmailPayload {
  to: string;
  projectCode: string;
  projectName: string;
  recordCount: number;
  excelFilename: string;
  excelBuffer: Buffer;
  submittedBy?: string;
  previewRows: Array<{
    code: string;
    name: string;
    brNumber?: string | null;
    contactPerson?: string | null;
    phone?: string | null;
    siteWorkerCount: number;
  }>;
}

export async function sendDirectRegistrationBpHOEmail(
  data: DirectRegistrationBpEmailPayload
): Promise<{ success: boolean; messageId?: string; error?: string; mock?: boolean }> {
  const sentAtStr = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const escapeHtml = (val: string) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const maxPreview = 15;
  const shownRows = data.previewRows.slice(0, maxPreview);
  const remaining = Math.max(0, data.previewRows.length - shownRows.length);

  const tableRowsHtml = shownRows
    .map(
      (r, idx) => `
      <tr style="background: ${idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'};">
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; font-weight: 600; color: #0F172A; font-size: 12px;">${escapeHtml(r.code)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #1E293B; font-size: 12px;">${escapeHtml(r.name)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; color: #334155; font-size: 12px;">${escapeHtml(r.brNumber || '—')}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #334155; font-size: 12px;">${escapeHtml(r.contactPerson || '—')}${r.phone ? ` (${escapeHtml(r.phone)})` : ''}</td>
        <td align="center" style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #0F172A; font-size: 12px; font-weight: 600;">${r.siteWorkerCount}</td>
      </tr>`
    )
    .join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Direct Site Registration — Business Partners</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 720px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              'Direct Site Registered Business Partners / Subcontractors',
              `Project Site: ${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 14px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Head Office Team</strong>,
              </p>
              <p style="margin: 0 0 18px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                Please find attached the Excel sheet containing details of <strong>${data.recordCount}</strong> newly direct-registered <strong>Business Partner / Subcontractor</strong> entit${data.recordCount === 1 ? 'y' : 'ies'} submitted from <strong>${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})</strong>.
              </p>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; margin-bottom: 20px;">
                <tr>
                  <td style="padding: 12px 16px; font-size: 12px; color: #334155; line-height: 1.7;">
                    <div><strong>Project:</strong> ${escapeHtml(data.projectCode)} — ${escapeHtml(data.projectName)}</div>
                    <div><strong>Category:</strong> Business Partners / Subcontractors</div>
                    <div><strong>Total Partners:</strong> ${data.recordCount}</div>
                    <div><strong>Submitted At:</strong> ${sentAtStr}${data.submittedBy ? ` by ${escapeHtml(data.submittedBy)}` : ''}</div>
                    <div><strong>Attachment:</strong> <code>${escapeHtml(data.excelFilename)}</code></div>
                  </td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 6px; overflow: hidden; border-collapse: collapse; margin-bottom: 14px;">
                <thead>
                  <tr style="background: #0F172A; color: #FFFFFF; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px;">
                    <th align="left" style="padding: 9px 10px;">Temp Code</th>
                    <th align="left" style="padding: 9px 10px;">Company / Name</th>
                    <th align="left" style="padding: 9px 10px;">BR No</th>
                    <th align="left" style="padding: 9px 10px;">Contact</th>
                    <th align="center" style="padding: 9px 10px;">Workers</th>
                  </tr>
                </thead>
                <tbody>
                  ${tableRowsHtml}
                </tbody>
              </table>

              ${
                remaining > 0
                  ? `<p style="font-size: 12px; color: #64748B; margin: 0 0 14px 0;">...and <strong>${remaining}</strong> more partner${remaining === 1 ? '' : 's'} included in the attached Excel file.</p>`
                  : ''
              }

              <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0;">
                Please issue official permanent Business Partner codes so the site administrator can replace the temporary <code>BP-TMP-XXXX</code> codes in the portal. Full details and BR dossier links are in the attached Excel workbook (<code>${escapeHtml(data.excelFilename)}</code>).
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  return sendMailSafe({
    to: data.to,
    skipTestCc: true,
    subject: `[Direct Site Registration - Business Partners] ${data.projectCode} - ${data.recordCount} Partner${data.recordCount === 1 ? '' : 's'} (${new Date().toISOString().split('T')[0]})`,
    text: `Attached is ${data.excelFilename} containing ${data.recordCount} direct-registered Business Partner record(s) from ${data.projectCode} - ${data.projectName}.`,
    html,
    attachments: [
      {
        filename: data.excelFilename,
        content: data.excelBuffer,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    ],
  });
}

// ── 6. SEND APPROVED INTERNAL TRANSFERS BATCH EXCEL TO HR ─────────────────────
export interface HrTransferBatchEmailPayload {
  to: string;
  projectCode: string;
  projectName: string;
  recordCount: number;
  excelFilename: string;
  excelBuffer: Buffer;
  submittedBy?: string;
  previewRows: Array<{
    employeeCode: string;
    fullName: string;
    nicNo: string;
    tradeGroupName: string;
    fromProjectCode: string;
    toProjectCode: string;
    effectiveDate: string;
  }>;
}

export async function sendHrTransferBatchEmail(
  data: HrTransferBatchEmailPayload
): Promise<{ success: boolean; messageId?: string; error?: string; mock?: boolean }> {
  const sentAtStr = new Date().toLocaleString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const escapeHtml = (val: string) =>
    String(val ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');

  const maxPreview = 20;
  const shownRows = data.previewRows.slice(0, maxPreview);
  const remaining = Math.max(0, data.previewRows.length - shownRows.length);

  const tableRowsHtml = shownRows
    .map(
      (r, idx) => `
      <tr style="background: ${idx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'};">
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; font-weight: 600; color: #0F172A; font-size: 12px;">${escapeHtml(r.employeeCode)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #1E293B; font-size: 12px;">${escapeHtml(r.fullName)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; color: #334155; font-size: 12px;">${escapeHtml(r.nicNo)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; color: #334155; font-size: 12px;">${escapeHtml(r.tradeGroupName)}</td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; color: #B45309; font-weight: 600; font-size: 12px;">${escapeHtml(r.fromProjectCode)} &rarr; <span style="color: #0369A1;">${escapeHtml(r.toProjectCode)}</span></td>
        <td style="padding: 8px 10px; border-bottom: 1px solid #E2E8F0; font-family: monospace; color: #334155; font-size: 12px;">${escapeHtml(r.effectiveDate)}</td>
      </tr>`
    )
    .join('');

  const html = `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <title>Internal Employee Transfers — HR Update Required</title>
    </head>
    <body style="margin: 0; padding: 24px; background-color: #EDF2F7; font-family: 'Segoe UI', Helvetica, Arial, sans-serif; color: #1E293B;">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width: 740px; margin: 0 auto; background: #FFFFFF; border-radius: 8px; box-shadow: 0 4px 16px rgba(0,0,0,0.08); overflow: hidden; border: 1px solid #CBD5E1;">
        <tr>
          <td>
            ${getMagaHeader(
              'ACTION REQUIRED: Internal Employee Transfer Update (HR / ERP)',
              `Receiving Project Site: ${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})`
            )}

            <div style="padding: 24px 28px;">
              <p style="margin: 0 0 14px 0; font-size: 14px; line-height: 1.5; color: #334155;">
                Dear <strong>Human Resources (HR) Team</strong>,
              </p>
              <p style="margin: 0 0 18px 0; font-size: 13px; line-height: 1.6; color: #475569;">
                The following <strong>${data.recordCount}</strong> internal employee${data.recordCount === 1 ? '' : 's'} have been <strong>approved and released</strong> by their previous project station${data.recordCount === 1 ? '' : 's'} and transferred to <strong>${escapeHtml(data.projectName)} (${escapeHtml(data.projectCode)})</strong>. Please update/transfer their details accordingly in your HR &amp; ERP records.
              </p>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 6px; margin-bottom: 20px;">
                <tr>
                  <td style="padding: 12px 16px; font-size: 12px; color: #334155; line-height: 1.7;">
                    <div><strong>Receiving Project:</strong> ${escapeHtml(data.projectCode)} — ${escapeHtml(data.projectName)}</div>
                    <div><strong>Employee Category:</strong> Internal Employees Only</div>
                    <div><strong>Total Transfers:</strong> ${data.recordCount}</div>
                    <div><strong>Submitted At:</strong> ${sentAtStr}${data.submittedBy ? ` by ${escapeHtml(data.submittedBy)}` : ''}</div>
                    <div><strong>Attachment:</strong> <code>${escapeHtml(data.excelFilename)}</code></div>
                  </td>
                </tr>
              </table>

              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border: 1px solid #CBD5E1; border-radius: 6px; overflow: hidden; border-collapse: collapse; margin-bottom: 14px;">
                <thead>
                  <tr style="background: #0F172A; color: #FFFFFF; font-size: 11px; text-transform: uppercase; letter-spacing: 0.4px;">
                    <th align="left" style="padding: 9px 10px;">Code</th>
                    <th align="left" style="padding: 9px 10px;">Full Name</th>
                    <th align="left" style="padding: 9px 10px;">NIC No</th>
                    <th align="left" style="padding: 9px 10px;">Trade Group</th>
                    <th align="left" style="padding: 9px 10px;">Transfer Route</th>
                    <th align="left" style="padding: 9px 10px;">Effective Date</th>
                  </tr>
                </thead>
                <tbody>
                  ${tableRowsHtml}
                </tbody>
              </table>

              ${
                remaining > 0
                  ? `<p style="font-size: 12px; color: #64748B; margin: 0 0 14px 0;">...and <strong>${remaining}</strong> more transferred employee${remaining === 1 ? '' : 's'} included in the attached Excel file.</p>`
                  : ''
              }

              <p style="font-size: 12px; color: #64748B; line-height: 1.5; margin: 0;">
                Full transfer details including EPF numbers, project names, effective release dates, and remarks are attached in the Excel workbook (<code>${escapeHtml(data.excelFilename)}</code>).
              </p>
            </div>

            ${getMagaFooter()}
          </td>
        </tr>
      </table>
    </body>
    </html>
  `;

  return sendMailSafe({
    to: data.to,
    skipTestCc: true,
    subject: `[Employee Transfer Notice - HR Update] ${data.projectCode} - ${data.recordCount} Employee${data.recordCount === 1 ? '' : 's'} (${new Date().toISOString().split('T')[0]})`,
    text: `Attached is ${data.excelFilename} containing ${data.recordCount} approved internal employee transfer(s) to ${data.projectCode} - ${data.projectName}. Please update their details in HR/ERP.`,
    html,
    attachments: [
      {
        filename: data.excelFilename,
        content: data.excelBuffer,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    ],
  });
}
