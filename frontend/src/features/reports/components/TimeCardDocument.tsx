import React from 'react';
import type { TimeCardItem } from '../services/reportService';

interface TimeCardDocumentProps {
  card: TimeCardItem;
}

export const TimeCardDocument: React.FC<TimeCardDocumentProps> = ({ card }) => {
  const { totals, days } = card;
  const slabs = card.rateBreakdown || [];
  const hasMultiRate = Boolean(card.hasMultipleRates && slabs.length > 1);
  const otAdjHours = totals.otAdjustmentHours ?? 0;
  const otAdjPay = totals.otAdjustmentPay ?? 0;
  const hasOtAdjustment = Math.abs(otAdjHours) > 0.001 || Math.abs(otAdjPay) > 0.001;
  const excessDeduction = totals.excessDeduction ?? 0;
  const baseDays = totals.baseDays ?? totals.totalDays;
  const baseOtHours = totals.baseOtHours ?? totals.totalOtHours;
  const baseBasicPay = totals.baseBasicPay ?? totals.basicPay;
  const baseOtPay = totals.baseOtPay ?? totals.otPay;
  const rateHeaderLabel = hasMultiRate
    ? slabs.map((s) => s.dailyRate.toLocaleString('en-US', { minimumFractionDigits: 2 })).join(' / ')
    : card.dailyRate.toLocaleString('en-US', { minimumFractionDigits: 2 });
  const fmtMoney = (v: number) =>
    v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const fmtSignedMoney = (v: number) => `${v >= 0 ? '+' : '-'}${fmtMoney(Math.abs(v))}`;
  const fmtSignedHours = (v: number) => `${v >= 0 ? '+' : '-'}${Math.abs(v).toFixed(2)}`;

  return (
    <div className="time-card-sheet bg-white text-slate-900 p-6 sm:p-8 w-full min-w-[680px] max-w-[800px] mx-auto border border-slate-350 shadow-md font-sans text-xs print:min-w-0 print:border-none print:shadow-none print:p-0 print:max-w-none print:text-[10.5px] print:leading-snug">
      
      {/* ── Top EPF & NIC ── */}
      <div className="flex justify-between items-center mb-1 text-[11px] print:text-[9px]">
        <div className="flex gap-2">
          <span className="font-semibold">EPF No.</span>
          <span className="font-mono">{card.epfNo || '0'}</span>
        </div>
        <div className="flex gap-2">
          <span className="font-semibold">NIC No.</span>
          <span className="font-mono">{card.nicNo || '—'}</span>
        </div>
      </div>

      {/* ── Title Banner ── */}
      <div className="text-center mb-2 print:mb-2">
        <h1 className="text-base sm:text-lg font-bold tracking-wide uppercase font-serif print:text-base">
          {card.companyName || 'Maga Engineering (Pvt) Ltd.'}
        </h1>
        <h2 className="text-sm sm:text-base font-bold tracking-widest uppercase mt-0.5 underline print:text-sm print:mt-0.5">
          TIME CARD
        </h2>
      </div>

      {/* ── Employee Metadata Table ── */}
      <div className="border border-slate-900 mb-2 print:mb-2">
        <div className="grid grid-cols-12 border-b border-slate-900">
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Name</div>
          <div className="col-span-6 p-1 font-semibold border-r border-slate-900 truncate uppercase">{card.fullName}</div>
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Month</div>
          <div className="col-span-2 p-1 font-semibold text-center font-mono">{card.month}</div>
        </div>

        <div className="grid grid-cols-12 border-b border-slate-900">
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Site</div>
          <div className="col-span-6 p-1 font-semibold border-r border-slate-900 truncate">{card.siteName}</div>
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Trade</div>
          <div className="col-span-2 p-1 font-semibold text-center truncate">{card.trade}</div>
        </div>

        <div className="grid grid-cols-12">
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Rate</div>
          <div className="col-span-3 p-1 font-mono font-semibold border-r border-slate-900 text-[10px] leading-tight">
            {rateHeaderLabel}
            {hasMultiRate && (
              <span className="block text-[8px] font-sans font-bold text-amber-700 uppercase">
                Rate changed mid-month
              </span>
            )}
          </div>
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Calling Name</div>
          <div className="col-span-2 p-1 font-semibold text-center border-r border-slate-900">{card.callingName}</div>
          <div className="col-span-2 p-1 font-bold bg-slate-50 border-r border-slate-900">Emp Code</div>
          <div className="col-span-1 p-1 font-mono font-bold text-center">{card.employeeCode}</div>
        </div>
      </div>

      {/* ── 31 Days Attendance Grid ── */}
      <table className="w-full border-collapse border border-slate-900 text-center text-[11px] print:text-[10px]">
        <thead>
          <tr className="bg-slate-100 font-bold border-b border-slate-900 text-[10px] print:text-[9.5px]">
            <th className="border border-slate-900 py-0.5 px-1 w-7">Key</th>
            <th className="border border-slate-900 py-0.5 px-1 w-7">Day</th>
            <th className="border border-slate-900 py-0.5 px-1 w-14">In</th>
            <th className="border border-slate-900 py-0.5 px-1 w-14">Out</th>
            <th className="border border-slate-900 py-0.5 px-1 w-12">Days</th>
            <th className="border border-slate-900 py-0.5 px-1 w-12">O.T.</th>
            <th className="border border-slate-900 py-0.5 px-1 w-12">Adv.</th>
            <th className="border border-slate-900 py-0.5 px-2">Employee's Signature</th>
            <th className="border border-slate-900 py-0.5 px-2">Authorized Signature</th>
          </tr>
        </thead>
        <tbody>
          {days.map((d) => {
            const isNonWorking = d.key === 'X' || d.key === '\\' || d.key === '*' || d.key === '@';
            return (
              <tr 
                key={d.day} 
                className={[
                  'border-b border-slate-900 h-[19px] print:h-[18px]',
                  d.isOffMonth ? 'bg-slate-50 text-slate-300' : '',
                  isNonWorking ? 'bg-slate-50/50' : '',
                ].join(' ')}
              >
                <td className="border-r border-slate-900 font-bold font-mono text-center">
                  {d.key || ''}
                </td>
                <td
                  className={[
                    'border-r border-slate-900 font-bold font-mono',
                    d.rateChanged ? 'bg-amber-100/70' : '',
                  ].join(' ')}
                  title={
                    d.rateChanged && d.dailyRate
                      ? `Daily rate changed to LKR ${fmtMoney(d.dailyRate)}`
                      : d.dailyRate
                      ? `Daily rate: LKR ${fmtMoney(d.dailyRate)}`
                      : undefined
                  }
                >
                  {d.day}
                  {d.rateChanged && <span className="text-[8px] text-amber-800 align-top">▲</span>}
                </td>
                <td className="border-r border-slate-900 font-mono text-[10px]">
                  {d.inTime && d.inTime !== '-' ? d.inTime : '-'}
                </td>
                <td className="border-r border-slate-900 font-mono text-[10px]">
                  {d.outTime && d.outTime !== '-' ? d.outTime : '-'}
                </td>
                <td className="border-r border-slate-900 font-mono font-semibold">
                  {d.daysWorked !== null && d.daysWorked > 0 ? d.daysWorked.toFixed(2) : '-'}
                </td>
                <td className="border-r border-slate-900 font-mono font-semibold">
                  {d.otHours !== null && d.otHours > 0 ? d.otHours.toFixed(2) : '-'}
                </td>
                <td className="border-r border-slate-900 font-mono">
                  {d.advance !== null && d.advance > 0 ? d.advance.toFixed(2) : '-'}
                </td>
                <td className="border-r border-slate-900 text-slate-300 font-cursive text-[9px]">
                  {/* Space for physical signature */}
                </td>
                <td className="text-slate-300 font-cursive text-[9px]">
                  {/* Space for supervisor signature */}
                </td>
              </tr>
            );
          })}

          {/* Total Row */}
          <tr className="border-t-2 border-slate-900 font-bold bg-slate-100">
            <td colSpan={4} className="border-r border-slate-900 text-left px-2 font-bold uppercase tracking-wider">
              Actual Total {hasOtAdjustment ? '(Before Adj.)' : ''}
            </td>
            <td className="border-r border-slate-900 font-mono font-bold">
              {baseDays.toFixed(2)}
            </td>
            <td className="border-r border-slate-900 font-mono font-bold">
              {baseOtHours.toFixed(2)}
            </td>
            <td className="border-r border-slate-900 font-mono font-bold">
              {totals.deductions.advances > 0 ? totals.deductions.advances.toFixed(2) : '-'}
            </td>
            <td colSpan={2} className="bg-slate-50"></td>
          </tr>
        </tbody>
      </table>

      {/* ── Key Legend ── */}
      <div className="flex justify-between items-center py-1 px-2 border-b border-x border-slate-900 text-[10px] bg-slate-50 font-semibold print:text-[8.5px]">
        <span><strong>Key:</strong></span>
        <span>\ - Saturday</span>
        <span>X - Sunday</span>
        <span>* - Holiday</span>
        <span>@ - Shut Down</span>
      </div>

      {/* ── Earnings & Deductions Calculation Section ── */}
      <div className="grid grid-cols-12 border-x border-b border-slate-900 mt-1">
        
        {/* Left Column: Earnings Breakdown (Cols 1-7) */}
        <div className="col-span-7 border-r border-slate-900 p-2 space-y-1 text-[10.5px] print:text-[9px]">
          {hasMultiRate ? (
            <>
              <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-600">
                Stage 1 — Actual Earnings (by Rate Slab)
              </div>
              {slabs.map((s) => (
                <React.Fragment key={`slab-${s.dailyRate}`}>
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-semibold w-28 truncate">Day ({s.dateRangeLabel})</span>
                    <span className="font-mono text-center w-12 underline">{s.days.toFixed(1)}</span>
                    <span className="text-[9.5px] w-10 text-slate-600">× Rate</span>
                    <span className="font-mono font-medium text-right w-16">{fmtMoney(s.dailyRate)}</span>
                    <span className="font-mono font-bold text-right w-20">{fmtMoney(s.basicPay)}</span>
                  </div>
                  {s.otHours > 0 && (
                    <div className="flex items-center justify-between gap-1 text-slate-700">
                      <span className="font-medium w-28 truncate">
                        O.T. ({s.dateRangeLabel}){s.hasVariableMultiplier ? '*' : ''}
                      </span>
                      <span className="font-mono text-center w-12 underline">{s.otHours.toFixed(2)}</span>
                      <span className="text-[9.5px] w-10 text-slate-600">× 1.5×</span>
                      <span className="font-mono font-medium text-right w-16">{fmtMoney(s.otRate15x)}</span>
                      <span className="font-mono font-semibold text-right w-20">{fmtMoney(s.otPay)}</span>
                    </div>
                  )}
                </React.Fragment>
              ))}
              {hasOtAdjustment && (
                <div className="pt-0.5 border-t border-dotted border-slate-400 flex items-center justify-between text-[9.5px] text-slate-600">
                  <span className="font-semibold uppercase">Base Subtotal</span>
                  <span className="font-mono font-semibold">
                    {fmtMoney(totals.baseGrossPay ?? baseBasicPay + baseOtPay)}
                  </span>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex items-center justify-between">
                <span className="font-semibold w-24">Day</span>
                <span className="font-mono text-center w-16 underline">{baseDays.toFixed(1)}</span>
                <span className="text-[10px]">× Rate (Per Day)</span>
                <span className="font-mono font-medium text-right w-16">{fmtMoney(card.dailyRate)}</span>
                <span className="font-mono font-bold text-right w-20">{fmtMoney(baseBasicPay)}</span>
              </div>

              <div className="flex items-center justify-between">
                <span className="font-semibold w-24">
                  Normal O.T.{slabs[0]?.hasVariableMultiplier ? '*' : ''}
                </span>
                <span className="font-mono text-center w-16 underline">{baseOtHours.toFixed(2)}</span>
                <span className="text-[10px]">× Rate (Per hrs)</span>
                <span className="font-mono font-medium text-right w-16">{fmtMoney(card.hourlyOtRate)}</span>
                <span className="font-mono font-bold text-right w-20">{fmtMoney(baseOtPay)}</span>
              </div>
            </>
          )}

          {/* Stage 2: Adjustments */}
          {hasOtAdjustment && (
            <div className="flex items-center justify-between text-blue-900 bg-blue-50/70 px-1 py-0.5 rounded-xs border border-blue-200/80">
              <span className="font-semibold">O.T. Adjustment</span>
              <span className="font-mono font-semibold">{fmtSignedHours(otAdjHours)} hrs</span>
              <span className="font-mono font-bold text-right w-20">{fmtSignedMoney(otAdjPay)}</span>
            </div>
          )}

          <div className={`flex items-center justify-between ${totals.allowances > 0 ? 'text-slate-900' : 'text-slate-500'}`}>
            <span className="font-semibold w-24">Allowances</span>
            <span className="w-16"></span>
            <span className="text-[10px]"></span>
            <span className="w-16"></span>
            <span className="font-mono font-semibold text-right w-20">
              {totals.allowances > 0 ? fmtMoney(totals.allowances) : '-'}
            </span>
          </div>

          <div className={`flex items-center justify-between ${totals.otherEarnings > 0 ? 'text-slate-900' : 'text-slate-500'}`}>
            <span className="font-semibold w-24">Other Earnings</span>
            <span className="w-16"></span>
            <span className="text-[10px]"></span>
            <span className="w-16"></span>
            <span className="font-mono font-semibold text-right w-20">
              {totals.otherEarnings > 0 ? fmtMoney(totals.otherEarnings) : '-'}
            </span>
          </div>

          <div className="pt-2 border-t border-slate-400 flex items-center justify-between font-bold text-sm">
            <span className="uppercase tracking-wider">Gross Pay</span>
            <span className="font-mono text-base">{fmtMoney(totals.grossPay)}</span>
          </div>

          {hasOtAdjustment && (
            <div className="text-[9px] text-slate-600 flex justify-between">
              <span>Final Payable O.T.: <strong>{totals.totalOtHours.toFixed(2)} hrs</strong></span>
              <span>Final O.T. Pay: <strong>{fmtMoney(totals.otPay)}</strong></span>
            </div>
          )}
          {slabs.some((s) => s.hasVariableMultiplier) && (
            <div className="text-[8.5px] text-slate-500">
              * Actual O.T. pay includes day-type multiplier rules (e.g. holiday/Sunday).
            </div>
          )}
        </div>

        {/* Right Column: Deductions (LESS) (Cols 8-12) */}
        <div className="col-span-5 p-2 bg-slate-50/50 flex flex-col justify-between">
          <div className="space-y-0.5 text-[10.5px] print:text-[8.5px]">
            <div className="font-bold uppercase tracking-wider text-[11px] mb-1">LESS:</div>

            <div className="flex justify-between">
              <span>Advances</span>
              <span className="font-mono">{totals.deductions.advances > 0 ? fmtMoney(totals.deductions.advances) : '-'}</span>
            </div>
            <div className="flex justify-between">
              <span>E.P.F.</span>
              <span className="font-mono">{totals.deductions.epf > 0 ? fmtMoney(totals.deductions.epf) : '-'}</span>
            </div>
            <div className="flex justify-between">
              <span>Loans</span>
              <span className="font-mono">{totals.deductions.loans > 0 ? fmtMoney(totals.deductions.loans) : '-'}</span>
            </div>
            <div className="flex justify-between font-semibold">
              <span>Mess Advances</span>
              <span className="font-mono">{totals.deductions.messAdvances > 0 ? fmtMoney(totals.deductions.messAdvances) : '-'}</span>
            </div>
            <div className={`flex justify-between ${totals.deductions.advancesOtherSite > 0 ? 'text-slate-900' : 'text-slate-500'}`}>
              <span>Advances Other Site</span>
              <span className="font-mono">{totals.deductions.advancesOtherSite > 0 ? fmtMoney(totals.deductions.advancesOtherSite) : '-'}</span>
            </div>
            <div className={`flex justify-between ${totals.deductions.festivalAdvances > 0 ? 'text-slate-900' : 'text-slate-500'}`}>
              <span>Festival Advances</span>
              <span className="font-mono">{totals.deductions.festivalAdvances > 0 ? fmtMoney(totals.deductions.festivalAdvances) : '-'}</span>
            </div>
            <div className={`flex justify-between ${totals.deductions.others > 0 ? 'text-slate-900' : 'text-slate-500'}`}>
              <span>Others</span>
              <span className="font-mono">{totals.deductions.others > 0 ? fmtMoney(totals.deductions.others) : '-'}</span>
            </div>
            {totals.deductions.total > 0 && (
              <div className="pt-1 mt-1 border-t border-slate-300 flex justify-between font-bold text-slate-800">
                <span>Total Deductions</span>
                <span className="font-mono">{fmtMoney(totals.deductions.total)}</span>
              </div>
            )}
          </div>

          {/* Net Pay Box */}
          <div className="mt-2 pt-1 border-t-2 border-slate-900 flex flex-col gap-0.5 bg-emerald-50/80 p-1.5 rounded border border-emerald-200">
            <div className="flex justify-between items-center font-bold text-xs">
              <span className="uppercase tracking-wider text-emerald-900">Net Payable:</span>
              <span className="font-mono text-sm text-emerald-950">{fmtMoney(totals.netPay)}</span>
            </div>
            {excessDeduction > 0 && (
              <div className="text-[8.5px] font-semibold text-rose-700 text-right">
                Net capped at 0.00 (Excess ded.: {fmtMoney(excessDeduction)})
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── Signatures & Authorization Box ── */}
      <div className="grid grid-cols-3 gap-6 pt-10 pb-2 print:pt-9 print:pb-1 text-center text-[10px] print:text-[9.5px]">
        <div>
          <div className="border-t border-dotted border-slate-800 pt-1 font-semibold uppercase">
            Prepared By
          </div>
          <span className="text-[9px] text-slate-500">ERP DPA</span>
        </div>

        <div>
          <div className="border-t border-dotted border-slate-800 pt-1 font-semibold uppercase">
            Checked By
          </div>
          <span className="text-[9px] text-slate-500">Time Keeper</span>
        </div>

        <div>
          <div className="border-t border-dotted border-slate-800 pt-1 font-semibold uppercase">
            Approved by
          </div>
          <span className="text-[9px] text-slate-500">PM / AGM</span>
        </div>
      </div>

    </div>
  );
};
