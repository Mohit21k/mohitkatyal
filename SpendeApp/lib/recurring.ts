import { supabase } from './supabase';

let isChecking = false;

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

    // 1. Fetch all active recurring expenses
    const { data: recurringItems, error: fetchErr } = await supabase
      .from('recurring_expenses')
      .select('*')
      .eq('status', 'active');

    if (fetchErr || !recurringItems) return;

    for (const item of recurringItems) {
      const billingDay = Number(item.billing_day);

      // Check if an entry already exists in the expenses table for this recurring bill in the current month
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
        // If duplicate auto-logged entries exist for this month, clean up extra duplicate rows
        if (existingExpenses.length > 1) {
          const duplicateIds = existingExpenses.slice(1).map(e => e.id);
          await supabase
            .from('expenses')
            .delete()
            .in('id', duplicateIds);
        }

        // Sync last_logged_month in recurring_expenses table if needed
        if (item.last_logged_month !== currentMonthLabel) {
          await supabase
            .from('recurring_expenses')
            .update({ last_logged_month: currentMonthLabel })
            .eq('id', item.id);
        }
        continue;
      }

      // If no entry exists in expenses table yet, check if it's due
      const shouldLog = currentDay >= billingDay && 
                        (!item.last_logged_month || item.last_logged_month < currentMonthLabel);

      if (shouldLog) {
        // Log the transaction in expenses table
        const { error: insertErr } = await supabase
          .from('expenses')
          .insert({
            amount: Number(item.amount),
            merchant: item.merchant,
            category: item.category,
            status: 'approved',
            user_id: item.user_id,
            comment: `Auto-logged recurring bill (Day: ${billingDay})`
          });

        if (!insertErr) {
          // Update the last_logged_month column
          await supabase
            .from('recurring_expenses')
            .update({ last_logged_month: currentMonthLabel })
            .eq('id', item.id);
        }
      }
    }
  } catch (err) {
    console.warn("Failed checking recurring commitments", err);
  } finally {
    isChecking = false;
  }
};
