/* Reconciliation checks for the Daily Earnings sheet (local-only).
   Compares each stored Day row against the sheet's own invariants — the
   same ones recomputeDayRowTotals() enforces on write — and reports where
   the stored columns no longer add up (e.g. after an external sheet edit
   or a manual import with explicit totals). Zero Supabase, zero network. */

import type { EarningsDayRow } from '@/lib/earningsSheet';

const round2 = (value: number): number => Math.round(value * 100) / 100;

/* Penny tolerance — imported sheets routinely carry rounded cells. */
const TOLERANCE = 0.01;

export type ReconciliationCheck = 'gross' | 'subSplit' | 'payoutSplit' | 'hours';

export interface ReconciliationIssue {
  model: string;
  date: string; // ISO yyyy-mm-dd
  check: ReconciliationCheck;
  expected: number;
  actual: number;
  difference: number;
}

export interface ReconciliationSummary {
  checkedRows: number;
  issues: ReconciliationIssue[];
  /* Aggregate expected-vs-actual deltas across all flagged rows. */
  totals: {
    gross: { expected: number; actual: number };
    subscription: { expected: number; actual: number };
    netPayout: { expected: number; actual: number };
    hours: { expected: number; actual: number };
  };
}

function issue(
  row: EarningsDayRow,
  check: ReconciliationCheck,
  expected: number,
  actual: number
): ReconciliationIssue {
  return {
    model: row.model_name,
    date: row.earning_date,
    check,
    expected: round2(expected),
    actual: round2(actual),
    difference: round2(actual - expected),
  };
}

export function reconcileDayRows(rows: EarningsDayRow[]): ReconciliationSummary {
  const issues: ReconciliationIssue[] = [];
  const totals = {
    gross: { expected: 0, actual: 0 },
    subscription: { expected: 0, actual: 0 },
    netPayout: { expected: 0, actual: 0 },
    hours: { expected: 0, actual: 0 },
  };

  for (const row of rows) {
    const optStreamingHours = Object.values(row.optional_streaming ?? {}).reduce(
      (sum, cell) => sum + (cell.hours || 0),
      0
    );

    /* Gross: streaming + off-platform + subscription must equal column U. */
    const expectedGross = round2(
      (row.total_streaming_usd || 0) +
        (row.total_off_platform_usd || 0) +
        (row.total_subscription_usd || 0)
    );
    const actualGross = round2(row.total_gross_usd || 0);
    if (Math.abs(actualGross - expectedGross) > TOLERANCE) {
      issues.push(issue(row, 'gross', expectedGross, actualGross));
      totals.gross.expected += expectedGross;
      totals.gross.actual += actualGross;
    }

    /* Subscription splits: S + T must equal R. */
    const expectedSub = round2((row.sub_agency_split_usd || 0) + (row.sub_model_split_usd || 0));
    const actualSub = round2(row.total_subscription_usd || 0);
    if (Math.abs(actualSub - expectedSub) > TOLERANCE) {
      issues.push(issue(row, 'subSplit', expectedSub, actualSub));
      totals.subscription.expected += expectedSub;
      totals.subscription.actual += actualSub;
    }

    /* Payout splits: agency split + net payout must equal gross (U). */
    const expectedPayout = round2((row.agency_split_usd || 0) + (row.net_model_payout_usd || 0));
    if (Math.abs(actualGross - expectedPayout) > TOLERANCE) {
      issues.push(issue(row, 'payoutSplit', expectedPayout, actualGross));
      totals.netPayout.expected += expectedPayout;
      totals.netPayout.actual += actualGross;
    }

    /* Total Hours Streamed: stored value vs the derived sum of every
       streaming platform's hours (fixed + optional streaming). */
    const derivedHours = round2(
      (row.stripchat_hours || 0) +
        (row.chaturbate_hours || 0) +
        (row.myfreecams_hours || 0) +
        optStreamingHours
    );
    const actualHours = round2(row.total_hours_streamed || 0);
    if (Math.abs(actualHours - derivedHours) > TOLERANCE) {
      issues.push(issue(row, 'hours', derivedHours, actualHours));
      totals.hours.expected += derivedHours;
      totals.hours.actual += actualHours;
    }
  }

  return {
    checkedRows: rows.length,
    issues,
    totals: {
      gross: { expected: round2(totals.gross.expected), actual: round2(totals.gross.actual) },
      subscription: {
        expected: round2(totals.subscription.expected),
        actual: round2(totals.subscription.actual),
      },
      netPayout: {
        expected: round2(totals.netPayout.expected),
        actual: round2(totals.netPayout.actual),
      },
      hours: { expected: round2(totals.hours.expected), actual: round2(totals.hours.actual) },
    },
  };
}
