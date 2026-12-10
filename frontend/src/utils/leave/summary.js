// Utility for leave summary

import { countWeekdays } from "../leaveCredits";
import { manilaDayKey } from "../filingApprovals";

// The employee Dashboard's "Leaves Taken" (Friday follow-up batch, decision 1): the
// Monday-Friday days of Approved leave from January 1 of today's year up to and
// including today ("YYYY-MM-DD", Manila). Every leave type counts, LWOP included;
// holidays are not taken out, the same as leave credits. Pending, Disapproved and
// future days don't count, nor do last year's.
// Example, today 2026-12-11: an Approved leave from Thu Dec 10 to Tue Dec 15 counts 2
// (Dec 10 and 11); a Pending one counts 0.
export const leavesTakenDays = (leaves = [], todayKey) => {
  if (!todayKey) return 0;
  const yearStart = `${todayKey.slice(0, 4)}-01-01`;

  return (Array.isArray(leaves) ? leaves : []).reduce((sum, leave) => {
    if (leave?.status !== "Approved") return sum;
    const startKey = manilaDayKey(leave.startDate);
    const endKey = manilaDayKey(leave.endDate);
    if (!startKey || !endKey) return sum;

    const from = startKey > yearStart ? startKey : yearStart;
    const to = endKey < todayKey ? endKey : todayKey;
    return from > to ? sum : sum + countWeekdays(from, to);
  }, 0);
};
