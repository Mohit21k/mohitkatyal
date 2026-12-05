import { supabase } from './supabase';

let isChecking = false;

export type RecurringBill = {
  id: string;
  amount: number;
  merchant: string;
  category: string;
  user_id: 'mohit' | 'ankita';
  billing_day: number;
  status: 'active' | 'paused';
  last_logged_month?: string | null;
};

/**
 * Clamp a billing day (1-31) to the last valid day of the given month.
 * E.g. billing_day 31 in February becomes 28 (or 29 in a leap year).
 */
export const getEffectiveBillingDay = (billingDay: number, year: number, monthIndex: number): number => {
  const daysInMonth = new Date(year, monthIndex + 1, 0).getDate();
  return Math.min(Math.max(1, billingDay), daysInMonth);
};

export const checkAndLogRecurringExpenses = async () => {
  if (isChecking) return;
  isChecking = true;

  try {
    const now = new Date();
    const currentYear = now.getFullYear();
    const currentMonth = now.getMonth();
    const currentMonthLabel = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`; // YYYY-MM
    const currentDay = now.getDate();

    const startOfMonth = new Date(currentYear, currentMonth, 1, 0, 0, 0, 0).toISOString();
    const endOfMonth = new Date(currentYear, currentMonth + 1, 0, 23, 59, 59, 999).toISOString();

    const { data: recurringItems, error: fetchErr } = await supabase
      .from('recurring_expenses')
      .select('*')
      .eq('status', 'active');

    if (fetchErr || !recurringItems) return;

    for (const item of recurringItems) {
      const rawBillingDay = Number(item.billing_day);
      const effectiveDay = getEffectiveBillingDay(rawBillingDay, currentYear, currentMonth);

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
          const duplicateIds = existingExpenses.slice(1).map(e => e.id);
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
 * Returns active recurring bills that are still upcoming later this month (not yet logged).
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
      const effectiveDay = getEffectiveBillingDay(Number(item.billing_day), currentYear, currentMonth);
      return effectiveDay > currentDay && item.last_logged_month !== currentMonthLabel;
    });
  } catch {
    return [];
  }
};
