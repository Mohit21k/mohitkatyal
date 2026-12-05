import { Ionicons } from '@expo/vector-icons';

export const CATEGORIES = [
  'Groceries',
  'Dining',
  'Bills',
  'Transport',
  'Shopping',
  'Leisure',
  'Medical',
  'Recurring Expense',
  'Misc',
] as const;

export type CategoryName = (typeof CATEGORIES)[number] | string;

export type CategoryMeta = {
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  bg: string;
};

export const CATEGORY_META: Record<string, CategoryMeta> = {
  Groceries: {
    icon: 'cart-outline',
    color: '#34c759',
    bg: 'rgba(52, 199, 89, 0.14)',
  },
  Dining: {
    icon: 'restaurant-outline',
    color: '#ff9f0a',
    bg: 'rgba(255, 159, 10, 0.14)',
  },
  Bills: {
    icon: 'flash-outline',
    color: '#0a84ff',
    bg: 'rgba(10, 132, 255, 0.14)',
  },
  Transport: {
    icon: 'car-outline',
    color: '#5ac8fa',
    bg: 'rgba(90, 200, 250, 0.14)',
  },
  Shopping: {
    icon: 'bag-handle-outline',
    color: '#bf5af2',
    bg: 'rgba(191, 90, 242, 0.14)',
  },
  Leisure: {
    icon: 'film-outline',
    color: '#ff375f',
    bg: 'rgba(255, 55, 95, 0.14)',
  },
  Medical: {
    icon: 'medkit-outline',
    color: '#ff453a',
    bg: 'rgba(255, 69, 58, 0.14)',
  },
  'Recurring Expense': {
    icon: 'repeat-outline',
    color: '#af52de',
    bg: 'rgba(175, 82, 222, 0.14)',
  },
  Misc: {
    icon: 'ellipsis-horizontal-circle-outline',
    color: '#8e8e93',
    bg: 'rgba(142, 142, 147, 0.14)',
  },
};

export const getCategoryMeta = (category?: string): CategoryMeta => {
  if (!category) return CATEGORY_META.Misc;
  return CATEGORY_META[category] || CATEGORY_META.Misc;
};

export const SPENDER_COLORS = {
  Mohit: '#ff9f0a',
  Ankita: '#0a84ff',
} as const;

export type SplitType = 'shared' | 'personal' | 'custom';

export const SUPABASE_URL =
  process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://okroglemueonxiuftkut.supabase.co';

export const SUPABASE_FUNCTIONS_URL = `${SUPABASE_URL}/functions/v1`;

/**
 * Formats a day of month with the proper English ordinal suffix (1st, 2nd, 3rd, 4th, 21st, etc.)
 */
export const formatOrdinal = (n: number): string => {
  const num = Math.floor(Number(n)) || 1;
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
};

/**
 * Formats a number in Indian Rupee notation (e.g. ₹1,24,500.00 or ₹64,250)
 */
export const formatINR = (amount: number, showDecimals = true): string => {
  const num = Number(amount) || 0;
  try {
    return `₹${num.toLocaleString('en-IN', {
      minimumFractionDigits: showDecimals ? 2 : 0,
      maximumFractionDigits: showDecimals ? 2 : 0,
    })}`;
  } catch {
    return `₹${showDecimals ? num.toFixed(2) : Math.round(num)}`;
  }
};

/**
 * Helper to determine if an expense row is a settlement entry
 * (supports both the new entry_type column and legacy "Settlement:" merchant prefix)
 */
export const isSettlementRow = (row: { entry_type?: string | null; merchant?: string | null }): boolean => {
  if (row.entry_type === 'settlement') return true;
  if (row.merchant && row.merchant.startsWith('Settlement:')) return true;
  return false;
};

/**
 * Compute how much Ankita owes Mohit (positive = Ankita owes Mohit, negative = Mohit owes Ankita)
 * accounting for split_type ('shared' | 'personal' | 'custom'), mohit_share_pct, and settlements.
 */
export const computeNetBalance = (
  rows: Array<{
    amount: number;
    user_id?: string;
    user?: 'Mohit' | 'Ankita';
    split_type?: string | null;
    mohit_share_pct?: number | null;
    entry_type?: string | null;
    merchant?: string | null;
  }>
): number => {
  let ankitaOwesMohit = 0;

  for (const row of rows) {
    const amount = Number(row.amount) || 0;
    const isMohit = row.user === 'Mohit' || row.user_id === 'mohit';

    if (isSettlementRow(row)) {
      // If Ankita paid Mohit, reduce what Ankita owes Mohit; if Mohit paid Ankita, increase it
      if (isMohit) {
        ankitaOwesMohit += amount;
      } else {
        ankitaOwesMohit -= amount;
      }
      continue;
    }

    const splitType = (row.split_type || 'shared') as SplitType;
    if (splitType === 'personal') {
      // 100% borne by whoever paid -> 0 owed
      continue;
    }

    const mohitPct = splitType === 'custom' && row.mohit_share_pct != null ? Number(row.mohit_share_pct) : 50;
    const ankitaPct = 100 - mohitPct;

    if (isMohit) {
      // Mohit paid the full amount; Ankita owes her share
      ankitaOwesMohit += (amount * ankitaPct) / 100;
    } else {
      // Ankita paid the full amount; Mohit owes his share
      ankitaOwesMohit -= (amount * mohitPct) / 100;
    }
  }

  return ankitaOwesMohit;
};
