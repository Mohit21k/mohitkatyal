import { supabase } from './supabase';

const OPTIONAL_SCHEMA_COLUMNS = ['split_type', 'mohit_share_pct', 'entry_type'];

const isMissingColumnError = (message?: string): boolean => {
  if (!message) return false;
  const lower = message.toLowerCase();
  return (
    (lower.includes('column') && lower.includes('does not exist')) ||
    lower.includes('could not find the')
  );
};

const stripOptionalColumns = (payload: Record<string, any>): Record<string, any> => {
  const clean: Record<string, any> = { ...payload };
  for (const col of OPTIONAL_SCHEMA_COLUMNS) {
    delete clean[col];
  }
  return clean;
};

/**
 * Inserts an expense row with graceful fallback if optional new schema columns
 * (split_type, mohit_share_pct, entry_type) haven't been migrated yet.
 */
export const insertExpenseResilient = async (payload: Record<string, any>) => {
  const res = await supabase.from('expenses').insert(payload);
  if (res.error && isMissingColumnError(res.error.message)) {
    return await supabase.from('expenses').insert(stripOptionalColumns(payload));
  }
  return res;
};

/**
 * Updates an expense row with graceful fallback if optional new schema columns
 * haven't been migrated yet.
 */
export const updateExpenseResilient = async (id: string, payload: Record<string, any>) => {
  const res = await supabase.from('expenses').update(payload).eq('id', id);
  if (res.error && isMissingColumnError(res.error.message)) {
    return await supabase.from('expenses').update(stripOptionalColumns(payload)).eq('id', id);
  }
  return res;
};
