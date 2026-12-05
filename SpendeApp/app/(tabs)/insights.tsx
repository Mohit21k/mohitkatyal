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
  id: string;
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

type Timeframe = 'this_month' | 'last_month' | '3_months' | 'all_time';
type SpenderFilter = 'All' | 'Mohit' | 'Ankita';

const formatCompactINR = (val: number): string => {
  if (val >= 100000) return `₹${(val / 100000).toFixed(1)}L`;
  if (val >= 1000) return `₹${(val / 1000).toFixed(val >= 10000 ? 0 : 1)}k`;
  return `₹${Math.round(val)}`;
};

function CategoryDonut({
  categories,
  total,
  selectedCategory,
  onSelectCategory,
  isDark,
}: {
  categories: Array<{ name: string; amount: number; percentage: number }>;
  total: number;
  selectedCategory: string | null;
  onSelectCategory: (name: string | null) => void;
  isDark: boolean;
}) {
  if (Platform.OS !== 'web' || categories.length === 0) return null;

  const size = 188;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  let cumulativePct = 0;

  const active = categories.find((c) => c.name === selectedCategory);

  return (
    <View style={styles.donutWrapper} lightColor="transparent" darkColor="transparent">
      <View style={styles.donutCanvas} lightColor="transparent" darkColor="transparent">
        {/* @ts-ignore — standard inline SVG on web */}
        <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ transform: 'rotate(-90deg)' }}>
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={isDark ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.06)'}
            strokeWidth={strokeWidth}
          />
          {categories.map((cat) => {
            const meta = getCategoryMeta(cat.name);
            const sliceLength = (cat.percentage / 100) * circumference;
            const dashOffset = -(cumulativePct / 100) * circumference;
            cumulativePct += cat.percentage;
            const isSelected = selectedCategory === cat.name;
            const isDimmed = selectedCategory !== null && !isSelected;

            return (
              <circle
                key={cat.name}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={meta.color}
                strokeWidth={isSelected ? strokeWidth + 5 : strokeWidth}
                strokeDasharray={`${Math.max(0, sliceLength - 2)} ${circumference}`}
                strokeDashoffset={dashOffset}
                strokeLinecap="butt"
                opacity={isDimmed ? 0.3 : 1}
                style={{ cursor: 'pointer', transition: 'all 220ms ease' }}
                onClick={() => onSelectCategory(isSelected ? null : cat.name)}
              />
            );
          })}
        </svg>

        <Pressable
          style={styles.donutCenter}
          onPress={() => onSelectCategory(null)}
        >
          <Text style={styles.donutCenterLabel} numberOfLines={1}>
            {active ? active.name : 'TOTAL'}
          </Text>
          <Text style={styles.donutCenterValue} numberOfLines={1}>
            {formatCompactINR(active ? active.amount : total)}
          </Text>
          <Text style={styles.donutCenterPct}>
            {active ? `${active.percentage.toFixed(0)}% share` : `${categories.length} categories`}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

export default function InsightsScreen() {
  const { showToast } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [allRows, setAllRows] = useState<Expense[]>([]);
  const [timeframe, setTimeframe] = useState<Timeframe>('this_month');
  const [spenderFilter, setSpenderFilter] = useState<SpenderFilter>('All');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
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
          id: d.id,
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
  const threeMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 2, 1);

  const filterByTimeframe = (list: Expense[]) => {
    switch (timeframe) {
      case 'this_month':
        return list.filter((e) => e.date >= currentMonthStart);
      case 'last_month':
        return list.filter((e) => e.date >= previousMonthStart && e.date <= previousMonthEnd);
      case '3_months':
        return list.filter((e) => e.date >= threeMonthsAgo);
      case 'all_time':
      default:
        return list;
    }
  };

  const spenderScopedAll =
    spenderFilter === 'All' ? expenses : expenses.filter((e) => e.user === spenderFilter);

  const activeExpenses = filterByTimeframe(spenderScopedAll);
  const activeTotal = activeExpenses.reduce((s, e) => s + e.amount, 0);

  // MoM comparison (always compares this month vs last month for active spender)
  const thisMonthScoped = spenderScopedAll.filter((e) => e.date >= currentMonthStart);
  const lastMonthScoped = spenderScopedAll.filter(
    (e) => e.date >= previousMonthStart && e.date <= previousMonthEnd
  );
  const thisMonthTotal = thisMonthScoped.reduce((s, e) => s + e.amount, 0);
  const lastMonthTotal = lastMonthScoped.reduce((s, e) => s + e.amount, 0);
  const diff = thisMonthTotal - lastMonthTotal;
  const isUp = diff > 0;
  const trendPct = lastMonthTotal > 0 ? Math.abs((diff / lastMonthTotal) * 100).toFixed(0) : null;

  // KPI Metrics for active timeframe
  const txnCount = activeExpenses.length;
  const avgPerTxn = txnCount > 0 ? activeTotal / txnCount : 0;
  const biggestTxn = activeExpenses.reduce<Expense | null>(
    (max, e) => (!max || e.amount > max.amount ? e : max),
    null
  );

  // 6-Month Bar Chart Data
  const sixMonthBars = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - (5 - i), 1);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const label = d.toLocaleDateString('default', { month: 'short' });
    const monthList = spenderScopedAll.filter(
      (e) => e.date.getFullYear() === d.getFullYear() && e.date.getMonth() === d.getMonth()
    );
    const total = monthList.reduce((s, e) => s + e.amount, 0);
    const mohit = monthList.filter((e) => e.user === 'Mohit').reduce((s, e) => s + e.amount, 0);
    const ankita = monthList.filter((e) => e.user === 'Ankita').reduce((s, e) => s + e.amount, 0);
    return { key, label, total, mohit, ankita, count: monthList.length };
  });
  const maxBarTotal = Math.max(...sixMonthBars.map((b) => b.total), 1);
  const activeBar =
    sixMonthBars.find((b) => b.key === selectedBarKey) || sixMonthBars[sixMonthBars.length - 1];

  // Category Breakdown with MoM Delta & drill-down list
  const catMap: Record<string, { amount: number; txns: Expense[] }> = {};
  const lastCatMap: Record<string, number> = {};
  activeExpenses.forEach((e) => {
    if (!catMap[e.category]) catMap[e.category] = { amount: 0, txns: [] };
    catMap[e.category].amount += e.amount;
    catMap[e.category].txns.push(e);
  });
  lastMonthScoped.forEach((e) => {
    lastCatMap[e.category] = (lastCatMap[e.category] || 0) + e.amount;
  });

  const categories = Object.entries(catMap)
    .map(([name, info]) => {
      const prev = lastCatMap[name] || 0;
      const deltaPct = timeframe === 'this_month' && prev > 0 ? ((info.amount - prev) / prev) * 100 : null;
      return {
        name,
        amount: info.amount,
        percentage: (info.amount / (activeTotal || 1)) * 100,
        deltaPct,
        txns: info.txns.sort((a, b) => b.amount - a.amount).slice(0, 5),
      };
    })
    .sort((a, b) => b.amount - a.amount);

  // Top 5 Merchants for active timeframe
  const merchantMap: Record<string, { amount: number; count: number; category: string }> = {};
  activeExpenses.forEach((e) => {
    const key = e.merchant.trim();
    if (!merchantMap[key]) merchantMap[key] = { amount: 0, count: 0, category: e.category };
    merchantMap[key].amount += e.amount;
    merchantMap[key].count += 1;
  });
  const topMerchants = Object.entries(merchantMap)
    .map(([merchant, info]) => ({ merchant, ...info }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 5);

  // Spender Battle for active timeframe (always across both spenders)
  const bothActive = filterByTimeframe(expenses);
  const bothTotal = bothActive.reduce((s, e) => s + e.amount, 0);
  const mohitActive = bothActive.filter((e) => e.user === 'Mohit').reduce((s, e) => s + e.amount, 0);
  const ankitaActive = bothActive.filter((e) => e.user === 'Ankita').reduce((s, e) => s + e.amount, 0);
  const mohitPct = bothTotal > 0 ? (mohitActive / bothTotal) * 100 : 50;
  const ankitaPct = bothTotal > 0 ? (ankitaActive / bothTotal) * 100 : 50;
  const netBalanceThisMonth = computeNetBalance(allRows.filter((e) => e.date >= currentMonthStart));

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

  const glassStyle = {
    backgroundColor: isDark ? 'rgba(20, 22, 31, 0.78)' : 'rgba(255, 255, 255, 0.88)',
    borderColor: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.07)',
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  };

  const timeframeLabelMap: Record<Timeframe, string> = {
    this_month: 'This Month',
    last_month: 'Last Month',
    '3_months': 'Last 3 Months',
    all_time: 'All Time',
  };

  return (
    <View style={styles.root} lightColor="transparent" darkColor="transparent">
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
            <View lightColor="transparent" darkColor="transparent">
              <Text style={styles.screenTitle}>Insights</Text>
              <Text style={styles.screenSubtitle}>Interactive spending analytics</Text>
            </View>
            <Pressable
              onPress={() => downloadCSV(activeExpenses, `SpendeTogether_${timeframe}.csv`)}
              style={({ pressed }) => [
                styles.exportHeaderBtn,
                glassStyle,
                { transform: [{ scale: pressed ? 0.96 : 1 }] },
              ]}
            >
              <Ionicons name="download-outline" size={15} color="#0a84ff" />
              <Text style={styles.exportHeaderBtnText}>Export CSV</Text>
            </Pressable>
          </View>

          {/* Interactive Timeframe Pills */}
          <View style={styles.filterStrip} lightColor="transparent" darkColor="transparent">
            {(
              [
                { key: 'this_month', label: 'This Month' },
                { key: 'last_month', label: 'Last Month' },
                { key: '3_months', label: '3 Months' },
                { key: 'all_time', label: 'All Time' },
              ] as const
            ).map((tf) => {
              const active = timeframe === tf.key;
              return (
                <Pressable
                  key={tf.key}
                  onPress={() => {
                    setTimeframe(tf.key);
                    setSelectedCategory(null);
                  }}
                  style={[
                    styles.tfPill,
                    !active && glassStyle,
                    active && styles.tfPillActive,
                  ]}
                >
                  <Text style={[styles.tfPillText, active && styles.tfPillTextActive]} numberOfLines={1}>
                    {tf.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Spender Scope Switcher */}
          <View style={[styles.spenderSwitch, glassStyle]}>
            {(['All', 'Mohit', 'Ankita'] as const).map((sp) => {
              const active = spenderFilter === sp;
              return (
                <Pressable
                  key={sp}
                  onPress={() => setSpenderFilter(sp)}
                  style={[
                    styles.spenderSwitchBtn,
                    active && {
                      backgroundColor:
                        sp === 'Mohit' ? '#ff9f0a' : sp === 'Ankita' ? '#0a84ff' : '#0a84ff',
                    },
                  ]}
                >
                  <Text style={[styles.spenderSwitchText, active && { color: '#fff' }]}>
                    {sp === 'All' ? 'Combined' : sp}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          {/* Hero Spend + 3 KPI Tiles */}
          <View style={[styles.heroCard, glassStyle]}>
            <View style={styles.heroTopRow} lightColor="transparent" darkColor="transparent">
              <Text style={styles.cardLabel}>
                {timeframeLabelMap[timeframe].toUpperCase()} • {spenderFilter.toUpperCase()}
              </Text>
              {timeframe === 'this_month' && trendPct !== null && (
                <View
                  style={[
                    styles.trendBadge,
                    { backgroundColor: isUp ? 'rgba(255,69,58,0.16)' : 'rgba(52,199,89,0.16)' },
                  ]}
                >
                  <Text style={[styles.trendBadgeText, { color: isUp ? '#ff453a' : '#34c759' }]}>
                    {isUp ? '↑' : '↓'} {trendPct}% MoM
                  </Text>
                </View>
              )}
            </View>
            <Text style={styles.totalAmount}>{formatINR(activeTotal)}</Text>

            {/* 3 Interactive KPI Mini Tiles */}
            <View style={styles.kpiRow} lightColor="transparent" darkColor="transparent">
              <View style={styles.kpiTile} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.04)">
                <Text style={styles.kpiLabel}>TXNS</Text>
                <Text style={styles.kpiValue}>{txnCount}</Text>
              </View>
              <View style={styles.kpiTile} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.04)">
                <Text style={styles.kpiLabel}>AVG / TXN</Text>
                <Text style={styles.kpiValue}>{formatCompactINR(avgPerTxn)}</Text>
              </View>
              <View style={styles.kpiTile} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.04)">
                <Text style={styles.kpiLabel}>BIGGEST</Text>
                <Text style={styles.kpiValue} numberOfLines={1}>
                  {biggestTxn ? formatCompactINR(biggestTxn.amount) : '—'}
                </Text>
              </View>
            </View>
          </View>

          {/* Interactive 6-Month Bar Chart */}
          <View style={[styles.card, glassStyle]}>
            <View style={styles.cardHeaderRow} lightColor="transparent" darkColor="transparent">
              <Text style={styles.cardTitle}>6-Month Trend</Text>
              <Text style={styles.cardHint}>Tap a bar to inspect</Text>
            </View>

            <View style={styles.chartContainer} lightColor="transparent" darkColor="transparent">
              {sixMonthBars.map((bar) => {
                const heightPct = Math.max(10, (bar.total / maxBarTotal) * 100);
                const isSelected = activeBar?.key === bar.key;
                return (
                  <Pressable
                    key={bar.key}
                    style={styles.barColumn}
                    onPress={() => setSelectedBarKey(bar.key)}
                  >
                    <Text
                      style={[
                        styles.barTopVal,
                        isSelected && { color: '#0a84ff', fontWeight: '800' },
                      ]}
                      numberOfLines={1}
                    >
                      {bar.total > 0 ? formatCompactINR(bar.total) : '0'}
                    </Text>
                    <View style={styles.barTrack} lightColor="transparent" darkColor="transparent">
                      <View
                        style={[
                          styles.barVisual,
                          {
                            height: `${heightPct}%`,
                            backgroundColor: isSelected
                              ? '#0a84ff'
                              : isDark
                              ? 'rgba(142, 142, 147, 0.28)'
                              : 'rgba(142, 142, 147, 0.22)',
                          },
                          isSelected && styles.barVisualGlow,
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
              <View style={styles.chartFootnote} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.05)">
                <Text style={styles.chartFootnoteText}>
                  <Text style={{ fontWeight: '800', color: isDark ? '#fff' : '#111' }}>
                    {activeBar.label}:
                  </Text>{' '}
                  {formatINR(activeBar.total, false)} ({activeBar.count} txns) •{' '}
                  <Text style={{ color: '#ff9f0a', fontWeight: '700' }}>
                    M {formatCompactINR(activeBar.mohit)}
                  </Text>{' '}
                  |{' '}
                  <Text style={{ color: '#0a84ff', fontWeight: '700' }}>
                    A {formatCompactINR(activeBar.ankita)}
                  </Text>
                </Text>
              </View>
            )}
          </View>

          {/* Interactive Category Donut & Drilldown */}
          <View style={[styles.card, glassStyle]}>
            <View style={styles.cardHeaderRow} lightColor="transparent" darkColor="transparent">
              <Text style={styles.cardTitle}>Category Breakdown</Text>
              <Text style={styles.cardHint}>Tap category to drill down</Text>
            </View>

            {categories.length === 0 ? (
              <Text style={styles.emptyText}>No spending recorded for this selection.</Text>
            ) : (
              <>
                <CategoryDonut
                  categories={categories}
                  total={activeTotal}
                  selectedCategory={selectedCategory}
                  onSelectCategory={setSelectedCategory}
                  isDark={isDark}
                />

                {categories.map((cat, index) => {
                  const meta = getCategoryMeta(cat.name);
                  const isSelected = selectedCategory === cat.name;
                  const up = (cat.deltaPct ?? 0) > 0;
                  return (
                    <View
                      key={cat.name}
                      style={[index !== 0 && { marginTop: 10 }]}
                      lightColor="transparent"
                      darkColor="transparent"
                    >
                      <Pressable
                        onPress={() => setSelectedCategory(isSelected ? null : cat.name)}
                        style={[
                          styles.catInteractiveRow,
                          isSelected && {
                            backgroundColor: isDark
                              ? 'rgba(255,255,255,0.05)'
                              : 'rgba(10,132,255,0.06)',
                            borderColor: meta.color,
                          },
                        ]}
                      >
                        <View style={styles.categoryInfo} lightColor="transparent" darkColor="transparent">
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} lightColor="transparent" darkColor="transparent">
                            <View style={[styles.catIconSmall, { backgroundColor: meta.bg }]}>
                              <Ionicons name={meta.icon} size={15} color={meta.color} />
                            </View>
                            <View lightColor="transparent" darkColor="transparent">
                              <Text style={styles.categoryName}>{cat.name}</Text>
                              <Text style={styles.catShareSub}>{cat.percentage.toFixed(1)}% of total</Text>
                            </View>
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
                            <Ionicons
                              name={isSelected ? 'chevron-up' : 'chevron-down'}
                              size={14}
                              color="#8e8e93"
                            />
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
                      </Pressable>

                      {/* Inline Top Transactions Drilldown */}
                      {isSelected && (
                        <View
                          style={styles.drilldownBox}
                          lightColor="rgba(0,0,0,0.025)"
                          darkColor="rgba(255,255,255,0.03)"
                        >
                          <Text style={styles.drilldownTitle}>TOP TRANSACTIONS IN {cat.name.toUpperCase()}</Text>
                          {cat.txns.map((tx) => (
                            <View key={tx.id} style={styles.drilldownRow} lightColor="transparent" darkColor="transparent">
                              <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                                <Text style={styles.drilldownMerchant} numberOfLines={1}>
                                  {tx.merchant}
                                </Text>
                                <Text style={styles.drilldownMeta}>
                                  {tx.date.toLocaleDateString([], { month: 'short', day: 'numeric' })} •{' '}
                                  <Text style={{ color: tx.user === 'Mohit' ? '#ff9f0a' : '#0a84ff' }}>
                                    {tx.user}
                                  </Text>
                                </Text>
                              </View>
                              <Text style={styles.drilldownAmount}>{formatINR(tx.amount, false)}</Text>
                            </View>
                          ))}
                        </View>
                      )}
                    </View>
                  );
                })}
              </>
            )}
          </View>

          {/* Top 5 Merchants */}
          {topMerchants.length > 0 && (
            <View style={[styles.card, glassStyle]}>
              <Text style={[styles.cardTitle, { marginBottom: 10 }]}>Top Merchants</Text>
              {topMerchants.map((m, idx) => {
                const meta = getCategoryMeta(m.category);
                return (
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
                      <View style={[styles.rankPill, { backgroundColor: meta.bg }]}>
                        <Text style={[styles.rankText, { color: meta.color }]}>{idx + 1}</Text>
                      </View>
                      <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                        <Text style={styles.merchantName} numberOfLines={1}>
                          {m.merchant}
                        </Text>
                        <Text style={styles.merchantSub}>
                          {m.category} • {m.count} {m.count === 1 ? 'txn' : 'txns'}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.merchantAmt}>{formatINR(m.amount, false)}</Text>
                  </View>
                );
              })}
            </View>
          )}

          {/* Spender Split Card */}
          <View style={[styles.card, glassStyle]}>
            <Text style={[styles.cardTitle, { marginBottom: 12 }]}>
              Spender Split ({timeframeLabelMap[timeframe]})
            </Text>
            <View style={styles.spenderHeader} lightColor="transparent" darkColor="transparent">
              <View lightColor="transparent" darkColor="transparent">
                <Text style={[styles.spenderName, { color: '#ff9f0a' }]}>Mohit ({mohitPct.toFixed(0)}%)</Text>
                <Text style={styles.spenderAmount}>{formatINR(mohitActive, false)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
                <Text style={[styles.spenderName, { color: '#0a84ff' }]}>Ankita ({ankitaPct.toFixed(0)}%)</Text>
                <Text style={styles.spenderAmount}>{formatINR(ankitaActive, false)}</Text>
              </View>
            </View>
            <View style={styles.versusBar} lightColor="#e5e5ea" darkColor="#262730">
              <View style={[styles.mohitFill, { width: `${mohitPct}%` }]} />
              <View style={[styles.ankitaFill, { width: `${ankitaPct}%` }]} />
            </View>

            {timeframe === 'this_month' && Math.abs(netBalanceThisMonth) >= 1 && (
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

          {/* Past Months History */}
          {monthlyHistory.length > 0 && (
            <View style={[styles.card, glassStyle]}>
              <Text style={[styles.cardTitle, { marginBottom: 8 }]}>Past Months History</Text>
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
          )}
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { flex: 1 },
  scrollContent: {
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 54 : 20,
    paddingBottom: 112,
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
    marginBottom: 14,
  },
  screenTitle: {
    fontSize: 26,
    fontWeight: '800',
    letterSpacing: -0.7,
  },
  screenSubtitle: {
    fontSize: 12,
    color: '#8e8e93',
    fontWeight: '500',
    marginTop: 2,
  },
  exportHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  exportHeaderBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0a84ff',
  },
  filterStrip: {
    flexDirection: 'row',
    gap: 6,
    marginBottom: 10,
  },
  tfPill: {
    flex: 1,
    paddingHorizontal: 6,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tfPillActive: {
    backgroundColor: '#0a84ff',
    borderColor: '#0a84ff',
  },
  tfPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e8e93',
  },
  tfPillTextActive: {
    color: '#fff',
  },
  spenderSwitch: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 16,
  },
  spenderSwitchBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  spenderSwitchText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#8e8e93',
  },
  heroCard: {
    borderRadius: 24,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
  },
  heroTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  cardLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '700',
    letterSpacing: 0.9,
  },
  totalAmount: {
    fontSize: 34,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
    marginBottom: 16,
  },
  trendBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 10,
  },
  trendBadgeText: {
    fontSize: 11,
    fontWeight: '800',
  },
  kpiRow: {
    flexDirection: 'row',
    gap: 8,
  },
  kpiTile: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: 14,
    alignItems: 'center',
  },
  kpiLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#8e8e93',
    letterSpacing: 0.6,
    marginBottom: 4,
  },
  kpiValue: {
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  card: {
    borderRadius: 22,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
  },
  cardHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  cardTitle: {
    fontSize: 16,
    fontWeight: '800',
    letterSpacing: -0.3,
  },
  cardHint: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '600',
  },
  chartContainer: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    height: 146,
    gap: 8,
  },
  barColumn: {
    flex: 1,
    alignItems: 'center',
    height: '100%',
  },
  barTopVal: {
    fontSize: 10,
    color: '#8e8e93',
    fontWeight: '600',
    marginBottom: 5,
    fontVariant: ['tabular-nums'],
  },
  barTrack: {
    flex: 1,
    width: '100%',
    maxWidth: 36,
    justifyContent: 'flex-end',
    marginBottom: 6,
  },
  barVisual: {
    width: '100%',
    borderRadius: 10,
    minHeight: 8,
  },
  barVisualGlow: {
    shadowColor: '#0a84ff',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.55,
    shadowRadius: 10,
  },
  barLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '600',
  },
  chartFootnote: {
    marginTop: 14,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  chartFootnoteText: {
    fontSize: 12,
    color: '#9a9aa4',
  },
  donutWrapper: {
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 18,
  },
  donutCanvas: {
    width: 188,
    height: 188,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  donutCenter: {
    position: 'absolute',
    alignItems: 'center',
    justifyContent: 'center',
    width: 122,
  },
  donutCenterLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#8e8e93',
    letterSpacing: 0.7,
    textTransform: 'uppercase',
  },
  donutCenterValue: {
    fontSize: 22,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginVertical: 2,
  },
  donutCenterPct: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '600',
  },
  emptyText: {
    color: '#8e8e93',
    textAlign: 'center',
    fontSize: 13,
    paddingVertical: 16,
  },
  catInteractiveRow: {
    padding: 10,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  categoryInfo: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 8,
  },
  catIconSmall: {
    width: 32,
    height: 32,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryName: {
    fontWeight: '700',
    fontSize: 14,
  },
  catShareSub: {
    fontSize: 11,
    color: '#8e8e93',
    marginTop: 1,
  },
  categoryValue: {
    fontWeight: '800',
    fontSize: 14,
    fontVariant: ['tabular-nums'],
  },
  deltaPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 7,
  },
  deltaText: {
    fontSize: 10,
    fontWeight: '800',
  },
  barBackground: {
    height: 6,
    borderRadius: 3,
    width: '100%',
    overflow: 'hidden',
  },
  barFill: {
    height: '100%',
    borderRadius: 3,
  },
  drilldownBox: {
    marginTop: 6,
    padding: 12,
    borderRadius: 14,
  },
  drilldownTitle: {
    fontSize: 10,
    fontWeight: '800',
    color: '#8e8e93',
    letterSpacing: 0.7,
    marginBottom: 8,
  },
  drilldownRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 6,
  },
  drilldownMerchant: {
    fontSize: 13,
    fontWeight: '600',
  },
  drilldownMeta: {
    fontSize: 11,
    color: '#8e8e93',
    marginTop: 1,
  },
  drilldownAmount: {
    fontSize: 13,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  merchantRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 11,
  },
  rankPill: {
    width: 28,
    height: 28,
    borderRadius: 9,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: {
    fontSize: 12,
    fontWeight: '800',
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
    fontSize: 12,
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
  historyDivider: { height: 1 },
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
