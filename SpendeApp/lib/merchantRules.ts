import AsyncStorage from '@react-native-async-storage/async-storage';
import { supabase } from './supabase';

const LOCAL_RULES_KEY = 'spende_merchant_rules_v1';

export const normalizeMerchant = (merchant: string): string =>
  merchant
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Save a merchant -> category preference in both local storage and Supabase (if merchant_rules table exists).
 */
export const saveMerchantRule = async (merchant: string, category: string): Promise<void> => {
  const pattern = normalizeMerchant(merchant);
  if (!pattern || pattern.length < 2 || !category) return;

  try {
    const raw = await AsyncStorage.getItem(LOCAL_RULES_KEY);
    const rules: Record<string, string> = raw ? JSON.parse(raw) : {};
    rules[pattern] = category;
    await AsyncStorage.setItem(LOCAL_RULES_KEY, JSON.stringify(rules));
  } catch {}

  try {
    await supabase
      .from('merchant_rules')
      .upsert(
        { merchant_pattern: pattern, category, updated_at: new Date().toISOString() },
        { onConflict: 'merchant_pattern' }
      );
  } catch {
    // Gracefully ignore if table isn't migrated yet
  }
};

/**
 * Look up a preferred category for a merchant from local cache.
 */
export const lookupLocalMerchantCategory = async (merchant: string): Promise<string | null> => {
  const pattern = normalizeMerchant(merchant);
  if (!pattern) return null;
  try {
    const raw = await AsyncStorage.getItem(LOCAL_RULES_KEY);
    if (!raw) return null;
    const rules: Record<string, string> = JSON.parse(raw);
    if (rules[pattern]) return rules[pattern];
    for (const [key, cat] of Object.entries(rules)) {
      if (pattern.includes(key) || key.includes(pattern)) {
        return cat;
      }
    }
  } catch {}
  return null;
};
