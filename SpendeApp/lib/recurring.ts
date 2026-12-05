import { supabase } from './supabase';

let isChecking = false;

export type RecurringBill = {
  id: string;
  amount: number;
  merchant: string;
  category: string;
  user_id: 'mohit' | 'ankita';
  billing_day: number;
  status: 'active' | 'paused' | 'completed';
  last_logged_month?: string | null;
  start_date?: string | null; // YYYY-MM-DD
  end_date?: string | null;   // YYYY-MM-DD
};

/**
 * Parses a YYYY-MM-DD string into a local Date at midnight (avoids UTC timezone shift).
 */
export const parseLocalDate = (dateStr?: string | null): Date | null => {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, 0, 0, 0);
  return isNaN(d.getTime()) ? null : d;
};

/**
 * Clamp a billing day (1-31) to the last valid day of the given month.
 */
export const getEffectiveBillingDay = (billingDay: number, year: number, monthIndex: number): number => {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  return Math.min(Math.max(1, billingDay), daysInMonth);
};

/**
 * Determines whether a recurring bill has ended, hasn't started yet, or is active for a given reference date.
 */
export const getBillScheduleState = (
  bill: Pick<RecurringBill, 'billing_day' | 'start_date' | 'end_date' | 'status'>,
  refDate: Date = new Date()
): 'completed' | 'upcoming_start' | 'active_this_month' | 'paused' => {
  if (bill.status === 'completed') return 'completed';
  if (bill.status === 'paused') return 'paused';

  const today = new Date(refDate.getFullYear(), refDate.getMonth(), refDate.getDate(), 0, 0, 0, 0);
  const startDate = parseLocalDate(bill.start_date);
  const endDate = parseLocalDate(bill.end_date);

  if (endDate && today > endDate) {
    return 'completed';
  }

  const effectiveDay = getEffectiveBillingDay(Number(bill.billing_day), refDate.getFullYear(), refDate.getMonth());
  const thisMonthBillDate = new Date(refDate.getFullYear(), refDate.getMonth(), effectiveDay, 0, 0, 0, 0);

  if (endDate && thisMonthBillDate > endDate) {
    return 'completed';
  }

  if (startDate && thisMonthBillDate < startDate) {
    return 'upcoming_start';
  }

  return 'active_this_month';
};

/**
 * Computes EMI progress info when start_date and/or end_date are configured.
 */
export const getEmiTenureInfo = (
  bill: Pick<RecurringBill, 'start_date' | 'end_date' | 'billing_day'>,
  refDate: Date = new Date()
): {
  totalMonths: number | null;
  elapsedMonths: number | null;
  remainingMonths: number | null;
  progressPct: number | null;
} => {
  const start = parseLocalDate(bill.start_date);
  const end = parseLocalDate(bill.end_date);
  const nowMonthIdx = refDate.getFullYear() * 12 + refDate.getMonth();

  if (!end) {
    return { totalMonths: null, elapsedMonths: null, remainingMonths: null, progressPct: null };
  }

  const endMonthIdx = end.getFullYear() * 12 + end.getMonth();
  const effectiveDay = getEffectiveBillingDay(Number(bill.billing_day), refDate.getFullYear(), refDate.getMonth());
  const passedThisMonth = refDate.getDate() >= effectiveDay ? 1 : 0;

  const remainingMonths = Math.max(0, endMonthIdx - nowMonthIdx + (passedThisMonth ? 0 : 1));

  if (!start) {
    return { totalMonths: null, elapsedMonths: null, remainingMonths, progressPct: null };
  }

  const startMonthIdx = start.getFullYear() * 12 + start.getMonth();
  const totalMonths = Math.max(1, endMonthIdx - startMonthIdx + 1);
  const elapsedMonths = Math.min(totalMonths, Math.max(0, totalMonths - remainingMonths));
  const progressPct = Math.min(100, Math.max(0, (elapsedMonths / totalMonths) * 100));

  return { totalMonths, elapsedMonths, remainingMonths, progressPct };
};

const markBillEnded = async (id: string) => {
  const { error } = await supabase
    .from('recurring_expenses')
    .update({ status: 'completed' })
    .eq('id', id);

  // Fallback to 'paused' if DB has a CHECK constraint limiting status to ('active', 'paused')
  if (error) {
    await supabase
      .from('recurring_expenses')
      .update({ status: 'paused' })
      .eq('id', id);
  }
};

export const checkAndLogRecurringExpenses = async () => {
  if (isChecking) return;
  isChecking = true;

  try {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentMonthLabel = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentDay = now.getDate();
    const todayMidnight = new Date(currentYear, currentMonth, currentDay, 0, 0, 0, 0);

    const startOfMonth = new Date(currentYear, currentMonth, 1, 0, 0, 0, 0).toISOString();
    const endOfMonth = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59, 999).toISOString();

    const { data: recurringItems, error: fetchErr } = await supabase
      .from('recurring_expenses')
      .select('*')
      .eq('status', 'active');

    if (fetchErr || !recurringItems) return;

    for (const item of recurringItems as RecurringBill[]) {
      const rawBillingDay = Number(item.billing_day);
      const effectiveDay = getEffectiveBillingDay(rawBillingDay, currentYear, currentMonth);
      const scheduledDate = new Date(currentYear, currentMonth, effectiveDay, 0, 0, 0, 0);

      const startDate = parseLocalDate(item.start_date);
      const endDate = parseLocalDate(item.end_date);

      // 1. If the bill's end_date has passed (or this month's billing date is past end_date), auto-complete it and skip logging
      if (endDate && (todayMidnight > endDate || scheduledDate > endDate)) {
        await markBillEnded(item.id);
        continue;
      }

      // 2. If the bill hasn't started yet, skip logging until start_date is reached
      if (startDate && (scheduledDate < startDate || todayMidnight < startDate)) {
        continue;
      }

      // 3. Check if already logged this month (prevent duplicates)
      const { data: existingExpenses } = await supabase
        .from('expenses')
        .select('id, created_at')
        .eq('merchant', item.merchant)
        .eq('user_id', item.user_id)
        .gte('created_at', startOfMonth)
        .lte('created_at', endOfMonth)
        .ilike('comment', '%Auto-logged recurring bill%')
        .order('created_at', { ascending: true });

      if (existingExpenses && existingExpenses.length > 0) {
        if (existingExpenses.length > 1) {
          const duplicateIds = existingExpenses.slice(1).map((e) => e.id);
          await supabase.from('expenses').delete().in('id', duplicateIds);
        }

        if (item.last_logged_month !== currentMonthLabel) {
          await supabase
            .from('recurring_expenses')
            .update({ last_logged_month: currentMonthLabel })
            .eq('id', item.id);
        }
        continue;
      }

      // 4. Log if due today or earlier this month
      const shouldLog =
        currentDay >= effectiveDay &&
        (!item.last_logged_month || item.last_logged_month < currentMonthLabel);

      if (shouldLog) {
        const { error: insertErr } = await supabase.from('expenses').insert({
          amount: Number(item.amount),
          merchant: item.merchant,
          category: item.category,
          status: 'approved',
          user_id: item.user_id,
          comment: `Auto-logged recurring bill (Day: ${rawBillingDay})`,
        });

        if (!insertErr) {
          await supabase
            .from('recurring_expenses')
            .update({ last_logged_month: currentMonthLabel })
            .eq('id', item.id);

          // If next month's billing date will exceed end_date, auto-complete the EMI right after its final installment
          if (endDate) {
            const nextMonthYear = currentMonth === 11 ? currentYear + 1 : currentYear;
            const nextMonthIdx = (currentMonth + 1) % 12;
            const nextEffectiveDay = getEffectiveBillingDay(rawBillingDay, nextMonthYear, nextMonthIdx);
            const nextScheduledDate = new Date(nextMonthYear, nextMonthIdx, nextEffectiveDay, 0, 0, 0, 0);
            if (nextScheduledDate > endDate) {
              await markBillEnded(item.id);
            }
          }
        }
      }
    }
  } catch (err) {
    console.warn('Failed checking recurring commitments', err);
  } finally {
    isChecking = false;
  }
};

/**
 * Returns active recurring bills that are genuinely due later this month
 * (respecting start_date and end_date).
 */
export const fetchUpcomingRecurringBills = async (): Promise<RecurringBill[]> => {
  try {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentMonthLabel = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`;
    const currentDay = now.getDate();

    const { data, error } = await supabase
      .from('recurring_expenses')
      .select('*')
      .eq('status', 'active')
      .order('billing_day', { ascending: true });

    if (error || !data) return [];

    return (data as RecurringBill[]).filter((item) => {
      if (getBillScheduleState(item, now) !== 'active_this_month') return false;
      const effectiveDay = getEffectiveBillingDay(Number(item.billing_day), currentYear, currentMonth);
      return effectiveDay > currentDay && item.last_logged_month !== currentMonthLabel;
    });
  } catch {
    return [];
  }
};
