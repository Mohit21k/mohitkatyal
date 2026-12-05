import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  ScrollView,
  Pressable,
  RefreshControl,
  Platform,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';

import { Text, View } from '@/components/Themed';
import { useColorScheme } from '@/components/useColorScheme';
import { useToast } from '@/components/Toast';
import { supabase } from '@/lib/supabase';
import {
  getCategoryMeta,
  formatINR,
  isSettlementRow,
  computeNetBalance,
} from '@/constants/categories';

type Expense = {
  amount: number;
  category: string;
  user: 'Mohit' | 'Ankita';
  user_id: string;
  date: Date;
  merchant: string;
  comment: string;
  split_type?: string;
  mohit_share_pct?: number;
  entry_type?: string;
};

export default function InsightsScreen() {
  const { showToast } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [allRows, setAllRows] = useState<Expense[]>([]);
  const [expandedMonths, setExpandedMonths] = useState<Record<string, boolean>>({});
  const [selectedBarKey, setSelectedBarKey] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const fetchExpenses = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('status', 'approved');

      if (error) throw error;

      if (data) {
        const formatted: Expense[] = data.map((d) => ({
          amount: Number(d.amount) || 0,
          category: d.category || 'Misc',
          user: d.user_id === 'mohit' ? 'Mohit' : 'Ankita',
          user_id: d.user_id || 'mohit',
          date: new Date(d.created_at),
          merchant: d.merchant || 'Unknown Merchant',
          comment: d.comment || '',
          split_type: d.split_type || 'shared',
          mohit_share_pct: d.mohit_share_pct != null ? Number(d.mohit_share_pct) : 50,
          entry_type: d.entry_type,
        }));
        setAllRows(formatted);
        await AsyncStorage.setItem('cached_insights_expenses', JSON.stringify(formatted));
      }
    } catch {
      const cached = await AsyncStorage.getItem('cached_insights_expenses');
      if (cached) {
        const parsed = JSON.parse(cached).map((e: any) => ({
          ...e,
          date: new Date(e.date),
        }));
        setAllRows(parsed);
      }
    } finally {
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchExpenses();
    const subscription = supabase
      .channel('insights_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        fetchExpenses();
      })
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchExpenses]);

  // Exclude settlement rows from spend analytics
  const expenses = allRows.filter((e) => !isSettlementRow(e));

  const downloadCSV = (rowsToExport: Expense[], filename: string) => {
    if (rowsToExport.length === 0) {
      showToast('No data available to export', 'info');
      return;
    }
    if (typeof document === 'undefined') {
      showToast('CSV export is supported on web', 'info');
      return;
    }

    const sorted = [...rowsToExport].sort((a, b) => b.date.getTime() - a.date.getTime());
    const headers = ['Date', 'Merchant', 'Category', 'Amount (INR)', 'Spender', 'Split', 'Comment'];
    const rows = sorted.map((e) => [
      e.date.toLocaleDateString(),
      `"${e.merchant.replace(/"/g, '""')}"`,
      e.category,
      e.amount.toFixed(2),
      e.user,
      e.split_type || 'shared',
      `"${(e.comment || '').replace(/"/g, '""')}"`,
    ]);

    const csvContent = [headers.join(',')].concat(rows.map((r) => r.join(','))).join('\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.setAttribute('href', url);
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    showToast(`Exported ${rowsToExport.length} rows to CSV`, 'success');
  };

  // Date boundaries
  const now = new Date();
  const currentMonthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const previousMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const previousMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0, 23, 59, 59, 999);

  const thisMonthAll = allRows.filter((e) => e.date >= currentMonthStart);
  const thisMonthExpenses = expenses.filter((e) => e.date >= currentMonthStart);
  const lastMonthExpenses = expenses.filter(
    (e) => e.date >= previousMonthStart && e.date <= previousMonthEnd
  );

  const thisMonthTotal = thisMonthExpenses.reduce((sum, e) => sum + e.amount, 0);
  const lastMonthTotal = lastMonthExpenses.reduce((sum, e) => sum + e.amount, 0);

  const diff = thisMonthTotal - lastMonthTotal;
  const isUp = diff > 0;
  const trendPct = lastMonthTotal > 0 ? Math.abs((diff / lastMonthTotal) * 100).toFixed(0) : null;

  // 6-Month Spending Trend Bar Chart Data
  const sixMonthBars = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const label = d.toLocaleDateString('default', { month: 'short' });
    const monthList = expenses.filter(
      (e) => e.date.getFullYear() === d.getFullYear() && e.date.getMonth() === d.getMonth()
    );
    const total = monthList.reduce((s, e) => s + e.amount, 0);
    const mohit = monthList.filter((e) => e.user === 'Mohit').reduce((s, e) => s + e.amount, 0);
    const ankita = monthList.filter((e) => e.user === 'Ankita').reduce((s, e) => s + e.amount, 0);
    return { key, label, total, mohit, ankita, isCurrent: i === 5 };
  });
  const maxBarTotal = Math.max(...sixMonthBars.map((b) => b.total), 1);
  const activeBar =
    sixMonthBars.find((b) => b.key === selectedBarKey) || sixMonthBars[sixMonthBars.length - 1];

  // Category Breakdown with MoM Delta
  const catMap: Record<string, number> = {};
  const lastCatMap: Record<string, number> = {};
  thisMonthExpenses.forEach((e) => {
    catMap[e.category] = (catMap[e.category] || 0) + e.amount;
  });
  lastMonthExpenses.forEach((e) => {
    lastCatMap[e.category] = (lastCatMap[e.category] || 0) + e.amount;
  });

  const categories = Object.entries(catMap)
    .map(([name, amount]) => {
      const prev = lastCatMap[name] || 0;
      const deltaPct = prev > 0 ? ((amount - prev) / prev) * 100 : null;
      return {
        name,
        amount,
        percentage: (amount / (thisMonthTotal || 1)) * 100,
        deltaPct,
      };
    })
    .sort((a, b) => b.amount - a.amount);

  // Top 5 Merchants (This Month)
  const merchantMap: Record<string, { amount: number; count: number; category: string }> = {};
  thisMonthExpenses.forEach((e) => {
    const key = e.merchant.trim();
    if (!merchantMap[key]) merchantMap[key] = { amount: 0, count: 0, category: e.category };
    merchantMap[key].amount += e.amount;
    merchantMap[key].count += 1;
  });
  const topMerchants = Object.entries(merchantMap)
    .map(([merchant, info]) => ({ merchant, ...info }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  // Spender Breakdown (This Month) & Net Balance
  const mohitThisMonth = thisMonthExpenses.filter((e) => e.user === 'Mohit').reduce((s, e) => s + e.amount, 0);
  const ankitaThisMonth = thisMonthExpenses.filter((e) => e.user === 'Ankita').reduce((s, e) => s + e.amount, 0);
  const mohitThisMonthPct = (mohitThisMonth / (thisMonthTotal || 1)) * 100;
  const ankitaThisMonthPct = (ankitaThisMonth / (thisMonthTotal || 1)) * 100;
  const netBalanceThisMonth = computeNetBalance(thisMonthAll);

  // All-Time Cumulative
  const allTimeTotal = expenses.reduce((sum, e) => sum + e.amount, 0);
  const mohitAllTime = expenses.filter((e) => e.user === 'Mohit').reduce((s, e) => s + e.amount, 0);
  const ankitaAllTime = expenses.filter((e) => e.user === 'Ankita').reduce((s, e) => s + e.amount, 0);
  const mohitAllTimePct = (mohitAllTime / (allTimeTotal || 1)) * 100;
  const ankitaAllTimePct = (ankitaAllTime / (allTimeTotal || 1)) * 100;

  // Past Months History
  const historyMap: Record<
    string,
    {
      monthKey: string;
      monthDisplay: string;
      total: number;
      mohitTotal: number;
      ankitaTotal: number;
      categories: Record<string, number>;
    }
  > = {};
  const currentMonthLabel = `${now.getFullYear()}-${now.getMonth()}`;
  expenses.forEach((e) => {
    const key = `${e.date.getFullYear()}-${e.date.getMonth()}`;
    if (key === currentMonthLabel) return;
    if (!historyMap[key]) {
      historyMap[key] = {
        monthKey: key,
        monthDisplay: e.date.toLocaleDateString('default', { month: 'long', year: 'numeric' }),
        total: 0,
        mohitTotal: 0,
        ankitaTotal: 0,
        categories: {},
      };
    }
    historyMap[key].total += e.amount;
    if (e.user === 'Mohit') historyMap[key].mohitTotal += e.amount;
    else historyMap[key].ankitaTotal += e.amount;
    historyMap[key].categories[e.category] = (historyMap[key].categories[e.category] || 0) + e.amount;
  });

  const monthlyHistory = Object.values(historyMap).sort((a, b) => {
    const [aY, aM] = a.monthKey.split('-').map(Number);
    const [bY, bM] = b.monthKey.split('-').map(Number);
    return aY !== bY ? bY - aY : bM - aM;
  });

  return (
    <View style={styles.root} lightColor="#f8f9fa" darkColor="#0c0d12">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => {
              setRefreshing(true);
              fetchExpenses();
            }}
            tintColor="#0a84ff"
          />
        }
      >
        <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
          {/* Top Header */}
          <View style={styles.topHeader} lightColor="transparent" darkColor="transparent">
            <Text style={styles.screenTitle}>Insights</Text>
            <Pressable
              onPress={() => downloadCSV(expenses, 'SpendeTogether_AllTime_Report.csv')}
              style={({ pressed }) => [
                styles.exportHeaderBtn,
                { backgroundColor: isDark ? '#16171d' : '#ffffff', opacity: pressed ? 0.75 : 1 },
              ]}
            >
              <Text style={styles.exportHeaderBtnText}>Export CSV</Text>
              <Ionicons name="download-outline" size={16} color="#0a84ff" />
            </Pressable>
          </View>

          {/* Hero Trend & 6-Month Bar Chart Card */}
          <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
            <Text style={styles.cardLabel}>THIS MONTH'S TREND</Text>
            <View style={styles.trendAmountRow} lightColor="transparent" darkColor="transparent">
              <Text style={styles.totalAmount}>{formatINR(thisMonthTotal)}</Text>
              {trendPct !== null && (
                <View
                  style={[
                    styles.trendBadge,
                    { backgroundColor: isUp ? 'rgba(255,69,58,0.14)' : 'rgba(52,199,89,0.14)' },
                  ]}
                >
                  <Text style={[styles.trendBadgeText, { color: isUp ? '#ff453a' : '#34c759' }]}>
                    {isUp ? '↑' : '↓'} {trendPct}% vs last month
                  </Text>
                </View>
              )}
            </View>

            {/* 6-Month Interactive Bar Chart */}
            <View style={styles.chartContainer} lightColor="transparent" darkColor="transparent">
              {sixMonthBars.map((bar) => {
                const heightPct = Math.max(8, (bar.total / maxBarTotal) * 100);
                const isSelected = activeBar?.key === bar.key;
                return (
                  <Pressable
                    key={bar.key}
                    style={styles.barColumn}
                    onPress={() => setSelectedBarKey(bar.key)}
                  >
                    <View style={styles.barTrack} lightColor="transparent" darkColor="transparent">
                      <View
                        style={[
                          styles.barVisual,
                          {
                            height: `${heightPct}%`,
                            backgroundColor: isSelected
                              ? '#0a84ff'
                              : isDark
                              ? 'rgba(142, 142, 147, 0.35)'
                              : 'rgba(142, 142, 147, 0.25)',
                          },
                        ]}
                      />
                    </View>
                    <Text style={[styles.barLabel, isSelected && { color: '#0a84ff', fontWeight: '700' }]}>
                      {bar.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>

            {activeBar && (
              <View style={styles.chartFootnote} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.04)">
                <Text style={styles.chartFootnoteText}>
                  <Text style={{ fontWeight: '700' }}>{activeBar.label}:</Text> {formatINR(activeBar.total, false)}{' '}
                  • <Text style={{ color: '#ff9f0a' }}>M {formatINR(activeBar.mohit, false)}</Text> |{' '}
                  <Text style={{ color: '#0a84ff' }}>A {formatINR(activeBar.ankita, false)}</Text>
                </Text>
              </View>
            )}
          </View>

          {/* Top Spending Categories with MoM Delta */}
          <View style={styles.section} lightColor="transparent" darkColor="transparent">
            <Text style={styles.sectionTitle}>Top Spending Categories</Text>
            <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
              {categories.length === 0 ? (
                <Text style={styles.emptyText}>No spending recorded this month.</Text>
              ) : (
                categories.map((cat, index) => {
                  const meta = getCategoryMeta(cat.name);
                  const up = (cat.deltaPct ?? 0) > 0;
                  return (
                    <View
                      key={cat.name}
                      style={[styles.categoryRow, index !== 0 && { marginTop: 14 }]}
                      lightColor="transparent"
                      darkColor="transparent"
                    >
                      <View style={styles.categoryInfo} lightColor="transparent" darkColor="transparent">
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} lightColor="transparent" darkColor="transparent">
                          <View style={[styles.catIconSmall, { backgroundColor: meta.bg }]}>
                            <Ionicons name={meta.icon} size={15} color={meta.color} />
                          </View>
                          <Text style={styles.categoryName}>{cat.name}</Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} lightColor="transparent" darkColor="transparent">
                          <Text style={styles.categoryValue}>{formatINR(cat.amount, false)}</Text>
                          {cat.deltaPct !== null && (
                            <View
                              style={[
                                styles.deltaPill,
                                {
                                  backgroundColor: up
                                    ? 'rgba(255,69,58,0.14)'
                                    : 'rgba(52,199,89,0.14)',
                                },
                              ]}
                            >
                              <Text style={[styles.deltaText, { color: up ? '#ff453a' : '#34c759' }]}>
                                {up ? '↑' : '↓'} {Math.abs(cat.deltaPct).toFixed(0)}%
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                      <View style={styles.barBackground} lightColor="#e5e5ea" darkColor="#262730">
                        <View
                          style={[
                            styles.barFill,
                            { width: `${cat.percentage}%`, backgroundColor: meta.color },
                          ]}
                        />
                      </View>
                    </View>
                  );
                })
              )}
            </View>
          </View>

          {/* Top 5 Merchants */}
          {topMerchants.length > 0 && (
            <View style={styles.section} lightColor="transparent" darkColor="transparent">
              <Text style={styles.sectionTitle}>Top Merchants (This Month)</Text>
              <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
                {topMerchants.map((m, idx) => (
                  <View
                    key={m.merchant}
                    style={[
                      styles.merchantRow,
                      idx !== 0 && {
                        borderTopWidth: 1,
                        borderTopColor: isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.05)',
                      },
                    ]}
                    lightColor="transparent"
                    darkColor="transparent"
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, flex: 1 }} lightColor="transparent" darkColor="transparent">
                      <Text style={styles.rankText}>{idx + 1}.</Text>
                      <View lightColor="transparent" darkColor="transparent">
                        <Text style={styles.merchantName}>{m.merchant}</Text>
                        <Text style={styles.merchantSub}>
                          {m.category} • {m.count} {m.count === 1 ? 'txn' : 'txns'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.merchantAmt}>{formatINR(m.amount, false)}</Text>
                  </View>
                ))}
              </View>
            </View>
          )}

          {/* Who Spent More (This Month) */}
          <View style={styles.section} lightColor="transparent" darkColor="transparent">
            <Text style={styles.sectionTitle}>Who Spent More? (This Month)</Text>
            <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
              <View style={styles.spenderHeader} lightColor="transparent" darkColor="transparent">
                <View lightColor="transparent" darkColor="transparent">
                  <Text style={[styles.spenderName, { color: '#ff9f0a' }]}>Mohit</Text>
                  <Text style={styles.spenderAmount}>{formatINR(mohitThisMonth, false)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
                  <Text style={[styles.spenderName, { color: '#0a84ff' }]}>Ankita</Text>
                  <Text style={styles.spenderAmount}>{formatINR(ankitaThisMonth, false)}</Text>
                </View>
              </View>

              <View style={styles.versusBar} lightColor="#e5e5ea" darkColor="#262730">
                <View style={[styles.mohitFill, { width: `${mohitThisMonthPct}%` }]} />
                <View style={[styles.ankitaFill, { width: `${ankitaThisMonthPct}%` }]} />
              </View>

              {Math.abs(netBalanceThisMonth) >= 1 && (
                <View style={styles.settleFooter} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.settleFooterText}>
                    {netBalanceThisMonth > 0 ? 'Ankita owes Mohit ' : 'Mohit owes Ankita '}
                    <Text style={{ color: '#34c759', fontWeight: '800' }}>
                      {formatINR(Math.abs(netBalanceThisMonth), false)}
                    </Text>
                  </Text>
                </View>
              )}
            </View>
          </View>

          {/* Cumulative All Time */}
          <View style={styles.section} lightColor="transparent" darkColor="transparent">
            <Text style={styles.sectionTitle}>Cumulative Breakdown (All Time)</Text>
            <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
              <Text style={styles.cardLabel}>TOTAL COMBINED SPENT: {formatINR(allTimeTotal, false)}</Text>
              <View style={styles.spenderHeader} lightColor="transparent" darkColor="transparent">
                <View lightColor="transparent" darkColor="transparent">
                  <Text style={[styles.spenderName, { color: '#ff9f0a' }]}>Mohit</Text>
                  <Text style={styles.spenderAmount}>{formatINR(mohitAllTime, false)}</Text>
                </View>
                <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
                  <Text style={[styles.spenderName, { color: '#0a84ff' }]}>Ankita</Text>
                  <Text style={styles.spenderAmount}>{formatINR(ankitaAllTime, false)}</Text>
                </View>
              </View>
              <View style={styles.versusBar} lightColor="#e5e5ea" darkColor="#262730">
                <View style={[styles.mohitFill, { width: `${mohitAllTimePct}%` }]} />
                <View style={[styles.ankitaFill, { width: `${ankitaAllTimePct}%` }]} />
              </View>
            </View>
          </View>

          {/* Past Months History */}
          {monthlyHistory.length > 0 && (
            <View style={styles.section} lightColor="transparent" darkColor="transparent">
              <Text style={styles.sectionTitle}>Past Months History</Text>
              <View style={styles.card} lightColor="#ffffff" darkColor="#16171d">
                {monthlyHistory.map((item, index) => {
                  const isExpanded = !!expandedMonths[item.monthKey];
                  const monthCats = Object.entries(item.categories)
                    .map(([name, amount]) => ({ name, amount, percentage: (amount / (item.total || 1)) * 100 }))
                    .sort((a, b) => b.amount - a.amount);

                  return (
                    <View key={item.monthKey} lightColor="transparent" darkColor="transparent">
                      {index !== 0 && (
                        <View
                          style={styles.historyDivider}
                          lightColor="rgba(0,0,0,0.06)"
                          darkColor="rgba(255,255,255,0.06)"
                        />
                      )}
                      <Pressable
                        onPress={() =>
                          setExpandedMonths((prev) => ({ ...prev, [item.monthKey]: !prev[item.monthKey] }))
                        }
                        style={styles.historyRow}
                      >
                        <View lightColor="transparent" darkColor="transparent">
                          <Text style={styles.historyMonthName}>{item.monthDisplay}</Text>
                          <Text style={styles.historyMonthSplit}>
                            M: {formatINR(item.mohitTotal, false)} • A: {formatINR(item.ankitaTotal, false)}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} lightColor="transparent" darkColor="transparent">
                          <Pressable
                            style={styles.inlineExportBtn}
                            onPress={(e) => {
                              e.stopPropagation();
                              const mExp = expenses.filter(
                                (ex) => `${ex.date.getFullYear()}-${ex.date.getMonth()}` === item.monthKey
                              );
                              downloadCSV(mExp, `SpendeTogether_${item.monthDisplay.replace(/\s+/g, '_')}.csv`);
                            }}
                          >
                            <Ionicons name="download-outline" size={14} color="#0a84ff" />
                          </Pressable>
                          <Text style={styles.historyMonthAmount}>{formatINR(item.total, false)}</Text>
                          <Ionicons
                            name={isExpanded ? 'chevron-up' : 'chevron-down'}
                            size={14}
                            color="#8e8e93"
                          />
                        </View>
                      </Pressable>

                      {isExpanded && (
                        <View style={styles.historyDetails} lightColor="rgba(0,0,0,0.02)" darkColor="rgba(255,255,255,0.03)">
                          {monthCats.map((cat) => {
                            const meta = getCategoryMeta(cat.name);
                            return (
                              <View key={cat.name} style={{ marginBottom: 10 }} lightColor="transparent" darkColor="transparent">
                                <View style={styles.categoryInfo} lightColor="transparent" darkColor="transparent">
                                  <Text style={{ fontSize: 13, fontWeight: '600' }}>{cat.name}</Text>
                                  <Text style={{ fontSize: 13, fontWeight: '700' }}>{formatINR(cat.amount, false)}</Text>
                                </View>
                                <View style={styles.barBackground} lightColor="#e5e5ea" darkColor="#262730">
                                  <View
                                    style={[
                                      styles.barFill,
                                      { width: `${cat.percentage}%`, backgroundColor: meta.color },
                                    ]}
                                  />
                                </View>
                              </View>
                            );
                          })}
                        </View>
                      )}
                    </View>
                  );
                })}
              </View>
            </View>
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 54 : 20,
    paddingBottom: 60,
  },
  centeredContainer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  topHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  exportHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.14)',
  },
  exportHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0a84ff',
  },
  card: {
    borderRadius: 22,
    padding: 18,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
  },
  cardLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '700',
    letterSpacing: 0.9,
    marginBottom: 8,
  },
  trendAmountRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 10,
    marginBottom: 18,
  },
  totalAmount: {
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.8,
    fontVariant: ['tabular-nums'],
  },
  trendBadge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
  },
  trendBadgeText: {
    fontSize: 12,
    fontWeight: '700',
  },
  chartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 120,
    paddingTop: 10,
    gap: 8,
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
  },
  barTrack: {
    flex: 1,
    width: '100%',
    maxWidth: 34,
    justifyContent: 'flex-end',
    marginBottom: 6,
  },
  barVisual: {
    width: '100%',
    borderRadius: 8,
    minHeight: 8,
  },
  barLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '600',
  },
  chartFootnote: {
    marginTop: 14,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 10,
    alignItems: 'center',
  },
  chartFootnoteText: {
    fontSize: 12,
    color: '#9a9aa4',
  },
  section: {
    marginBottom: 8,
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 10,
    marginLeft: 4,
  },
  emptyText: {
    color: '#8e8e93',
    textAlign: 'center',
    fontSize: 13,
    paddingVertical: 12,
  },
  categoryRow: {
    width: '100%',
  },
  categoryInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 7,
  },
  catIconSmall: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryName: {
    fontWeight: '600',
    fontSize: 14,
  },
  categoryValue: {
    fontWeight: '700',
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  deltaPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
  },
  deltaText: {
    fontSize: 11,
    fontWeight: '700',
  },
  barBackground: {
    height: 7,
    borderRadius: 4,
    width: '100%',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 4,
  },
  merchantRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
  },
  rankText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#8e8e93',
    width: 20,
  },
  merchantName: {
    fontSize: 14,
    fontWeight: '700',
  },
  merchantSub: {
    fontSize: 11,
    color: '#8e8e93',
    marginTop: 2,
  },
  merchantAmt: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  spenderHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 10,
  },
  spenderName: {
    fontSize: 13,
    fontWeight: '700',
    marginBottom: 3,
  },
  spenderAmount: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  versusBar: {
    height: 9,
    borderRadius: 5,
    width: '100%',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  mohitFill: {
    height: '100%',
    backgroundColor: '#ff9f0a',
  },
  ankitaFill: {
    height: '100%',
    backgroundColor: '#0a84ff',
  },
  settleFooter: {
    marginTop: 14,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(150,150,150,0.08)',
  },
  settleFooterText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#9a9aa4',
  },
  historyRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  historyMonthName: {
    fontSize: 14,
    fontWeight: '700',
  },
  historyMonthSplit: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
  },
  historyMonthAmount: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  historyDivider: {
    height: 1,
  },
  inlineExportBtn: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: 'rgba(10, 132, 255, 0.12)',
  },
  historyDetails: {
    padding: 12,
    borderRadius: 14,
    marginBottom: 8,
  },
});
