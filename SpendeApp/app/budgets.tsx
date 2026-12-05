import React, { useState, useEffect } from 'react';
import {
  StyleSheet,
  TextInput,
  Pressable,
  ScrollView,
  ActivityIndicator,
  Modal,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import { Text, View } from '@/components/Themed';
import { supabase } from '@/lib/supabase';
import { useColorScheme } from '@/components/useColorScheme';
import { useToast } from '@/components/Toast';
import Colors from '@/constants/Colors';
import {
  checkAndLogRecurringExpenses,
  getEffectiveBillingDay,
  getBillScheduleState,
  getEmiTenureInfo,
  parseLocalDate,
  RecurringBill,
} from '@/lib/recurring';
import { CATEGORIES, getCategoryMeta, formatINR, formatOrdinal, isSettlementRow } from '@/constants/categories';

type BudgetRow = {
  category: string;
  limit: string;
  spent: number;
};

const formatShortDate = (dateStr?: string | null): string => {
  const d = parseLocalDate(dateStr);
  if (!d) return '';
  return d.toLocaleDateString('default', { month: 'short', year: 'numeric' });
};

export default function BudgetsScreen() {
  const router = useRouter();
  const { showToast, confirm } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<'budgets' | 'recurring'>('budgets');

  const [budgetRows, setBudgetRows] = useState<Record<string, BudgetRow>>({});
  const [recurringList, setRecurringList] = useState<RecurringBill[]>([]);

  // Add/Edit Recurring Modal State
  const [recModalVisible, setRecModalVisible] = useState(false);
  const [editingRecId, setEditingRecId] = useState<string | null>(null);
  const [recAmount, setRecAmount] = useState('');
  const [recMerchant, setRecMerchant] = useState('');
  const [recSpender, setRecSpender] = useState<'Mohit' | 'Ankita'>('Mohit');
  const [recBillingDay, setRecBillingDay] = useState('');
  const [recCategory, setRecCategory] = useState('Recurring Expense');
  const [recStartDate, setRecStartDate] = useState('');
  const [recEndDate, setRecEndDate] = useState('');

  useEffect(() => {
    fetchData();
  }, []);

  const fetchData = async () => {
    setLoading(true);
    try {
      await checkAndLogRecurringExpenses();
      await Promise.all([fetchBudgetsAndExpenses(), fetchRecurringExpenses()]);
    } finally {
      setLoading(false);
    }
  };

  const fetchBudgetsAndExpenses = async () => {
    const { data: budgetData } = await supabase.from('budgets').select('*');
    const bMap: Record<string, number> = {};
    if (budgetData) {
      budgetData.forEach((d) => {
        bMap[d.category] = Number(d.limit_amount);
      });
    }

    const now = new Date();
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1).toISOString();
    const endOfMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999).toISOString();

    const { data: expenseData } = await supabase
      .from('expenses')
      .select('amount, category, merchant, entry_type')
      .eq('status', 'approved')
      .gte('created_at', startOfMonth)
      .lte('created_at', endOfMonth);

    const spentMap: Record<string, number> = {};
    if (expenseData) {
      expenseData.forEach((e) => {
        if (isSettlementRow(e)) return;
        const cat = e.category || 'Misc';
        spentMap[cat] = (spentMap[cat] || 0) + Number(e.amount);
      });
    }

    const rows: Record<string, BudgetRow> = {};
    CATEGORIES.forEach((cat) => {
      rows[cat] = {
        category: cat,
        limit: bMap[cat] ? String(bMap[cat]) : '',
        spent: spentMap[cat] || 0,
      };
    });
    setBudgetRows(rows);
  };

  const fetchRecurringExpenses = async () => {
    const { data } = await supabase
      .from('recurring_expenses')
      .select('*')
      .order('billing_day', { ascending: true });
    if (data) setRecurringList(data as RecurringBill[]);
  };

  const handleSaveBudget = async (category: string, amount: string) => {
    const num = Number(amount);
    if (isNaN(num) || num < 0) {
      showToast('Enter a valid budget amount', 'error');
      return;
    }

    const { error } = await supabase
      .from('budgets')
      .upsert({ category, limit_amount: num }, { onConflict: 'category' });

    if (!error) {
      showToast(`Budget for ${category} set to ${formatINR(num, false)}`, 'success');
      await fetchBudgetsAndExpenses();
    } else {
      showToast('Error saving budget: ' + error.message, 'error');
    }
  };

  const openNewRecurringModal = () => {
    const todayIso = new Date().toISOString().slice(0, 10);
    setEditingRecId(null);
    setRecMerchant('');
    setRecAmount('');
    setRecBillingDay('');
    setRecSpender('Mohit');
    setRecCategory('Recurring Expense');
    setRecStartDate(todayIso);
    setRecEndDate('');
    setRecModalVisible(true);
  };

  const openEditRecurringModal = (item: RecurringBill) => {
    setEditingRecId(item.id);
    setRecMerchant(item.merchant);
    setRecAmount(String(item.amount));
    setRecBillingDay(String(item.billing_day));
    setRecSpender(item.user_id === 'mohit' ? 'Mohit' : 'Ankita');
    setRecCategory(item.category || 'Recurring Expense');
    setRecStartDate(item.start_date ? item.start_date.slice(0, 10) : '');
    setRecEndDate(item.end_date ? item.end_date.slice(0, 10) : '');
    setRecModalVisible(true);
  };

  const handleSaveRecurring = async () => {
    const amt = Number(recAmount);
    const day = Number(recBillingDay);
    if (isNaN(amt) || amt <= 0) {
      showToast('Enter a valid amount', 'error');
      return;
    }
    if (isNaN(day) || day < 1 || day > 31) {
      showToast('Billing day must be between 1 and 31', 'error');
      return;
    }
    if (!recMerchant.trim()) {
      showToast('Enter a bill or EMI name', 'error');
      return;
    }

    const startTrimmed = recStartDate.trim();
    const endTrimmed = recEndDate.trim();

    if (startTrimmed && !parseLocalDate(startTrimmed)) {
      showToast('Start Date must be YYYY-MM-DD (e.g. 2026-12-01)', 'error');
      return;
    }
    if (endTrimmed && !parseLocalDate(endTrimmed)) {
      showToast('End Date must be YYYY-MM-DD (e.g. 2027-12-01)', 'error');
      return;
    }
    if (startTrimmed && endTrimmed) {
      const s = parseLocalDate(startTrimmed)!;
      const e = parseLocalDate(endTrimmed)!;
      if (e < s) {
        showToast('End Date must be on or after Start Date', 'error');
        return;
      }
    }

    const basePayload: Record<string, any> = {
      amount: amt,
      merchant: recMerchant.trim(),
      category: recCategory,
      user_id: recSpender.toLowerCase(),
      billing_day: day,
    };

    const fullPayload: Record<string, any> = {
      ...basePayload,
      start_date: startTrimmed || null,
      end_date: endTrimmed || null,
    };

    // If editing a completed bill and extending end_date into the future, reactivate it
    if (editingRecId) {
      const endParsed = parseLocalDate(endTrimmed);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      if (!endParsed || endParsed >= today) {
        fullPayload.status = 'active';
      }
    }

    let res = editingRecId
      ? await supabase.from('recurring_expenses').update(fullPayload).eq('id', editingRecId)
      : await supabase.from('recurring_expenses').insert({ ...fullPayload, status: 'active' });

    if (res.error && res.error.message.toLowerCase().includes('column')) {
      showToast('Run the start_date/end_date SQL in Supabase to save dates. Saving bill without dates...', 'info');
      res = editingRecId
        ? await supabase.from('recurring_expenses').update(basePayload).eq('id', editingRecId)
        : await supabase.from('recurring_expenses').insert({ ...basePayload, status: 'active' });
    }

    if (!res.error) {
      showToast(editingRecId ? 'Recurring bill updated' : 'Recurring bill scheduled', 'success');
      setRecModalVisible(false);
      await checkAndLogRecurringExpenses();
      await fetchRecurringExpenses();
    } else {
      showToast('Error saving bill: ' + res.error.message, 'error');
    }
  };

  const handleDeleteRecurring = (item: RecurringBill) => {
    confirm({
      title: 'Delete Recurring Bill',
      message: `Remove "${item.merchant}" (${formatINR(item.amount, false)}/mo)?`,
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        const { error } = await supabase.from('recurring_expenses').delete().eq('id', item.id);
        if (!error) {
          showToast('Recurring bill removed', 'info');
          await fetchRecurringExpenses();
        } else {
          showToast('Failed to delete bill', 'error');
        }
      },
    });
  };

  const handleToggleRecurringStatus = async (item: RecurringBill) => {
    const newStatus = item.status === 'active' ? 'paused' : 'active';
    const { error } = await supabase
      .from('recurring_expenses')
      .update({ status: newStatus })
      .eq('id', item.id);
    if (!error) {
      showToast(newStatus === 'paused' ? `Paused ${item.merchant}` : `Resumed ${item.merchant}`, 'info');
      await fetchRecurringExpenses();
      if (newStatus === 'active') await checkAndLogRecurringExpenses();
    }
  };

  if (loading) {
    return (
      <View style={[styles.outerContainer, styles.center]} lightColor="transparent" darkColor="transparent">
        <ActivityIndicator size="large" color="#0a84ff" />
      </View>
    );
  }

  const totalSpent = Object.values(budgetRows).reduce((sum, r) => sum + r.spent, 0);
  const totalBudgeted = Object.values(budgetRows).reduce((sum, r) => sum + (Number(r.limit) || 0), 0);

  const now = new Date();
  const currentMonthLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const todayDate = now.getDate();

  // Only count bills that are genuinely active THIS month (respects start_date & end_date!)
  const activeThisMonth = recurringList.filter(
    (r) => getBillScheduleState(r, now) === 'active_this_month'
  );
  const totalFixedMonthly = activeThisMonth.reduce((s, r) => s + Number(r.amount), 0);
  const mohitFixed = activeThisMonth
    .filter((r) => r.user_id === 'mohit')
    .reduce((s, r) => s + Number(r.amount), 0);
  const ankitaFixed = activeThisMonth
    .filter((r) => r.user_id === 'ankita')
    .reduce((s, r) => s + Number(r.amount), 0);
  const mohitFixedPct = totalFixedMonthly > 0 ? (mohitFixed / totalFixedMonthly) * 100 : 50;
  const ankitaFixedPct = totalFixedMonthly > 0 ? (ankitaFixed / totalFixedMonthly) * 100 : 50;

  const glassStyle = {
    backgroundColor: isDark ? 'rgba(20, 22, 31, 0.8)' : 'rgba(255, 255, 255, 0.9)',
    borderColor: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.07)',
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  };

  return (
    <View style={styles.outerContainer} lightColor="transparent" darkColor="transparent">
      {/* Custom Top Header */}
      <View
        style={[
          styles.backHeader,
          {
            backgroundColor: isDark ? 'rgba(14, 15, 22, 0.92)' : 'rgba(255, 255, 255, 0.92)',
          },
        ]}
      >
        <View style={styles.headerInner} lightColor="transparent" darkColor="transparent">
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="chevron-back" size={20} color="#0a84ff" />
            <Text style={styles.backText}>Back</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Budgets & Bills</Text>
          <Pressable
            onPress={() => {
              setActiveTab('recurring');
              openNewRecurringModal();
            }}
            style={({ pressed }) => [styles.headerAddBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="add" size={18} color="#0a84ff" />
            <Text style={styles.headerAddText}>Add</Text>
          </Pressable>
        </View>
      </View>

      <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
        <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
          {/* Segmented Controller */}
          <View style={[styles.segmentContainer, glassStyle]}>
            <Pressable
              style={[styles.segmentBtn, activeTab === 'budgets' && styles.segmentBtnActive]}
              onPress={() => setActiveTab('budgets')}
            >
              <Text style={[styles.segmentBtnText, activeTab === 'budgets' && styles.segmentBtnTextActive]}>
                Category Budgets
              </Text>
            </Pressable>
            <Pressable
              style={[styles.segmentBtn, activeTab === 'recurring' && styles.segmentBtnActive]}
              onPress={() => setActiveTab('recurring')}
            >
              <Text style={[styles.segmentBtnText, activeTab === 'recurring' && styles.segmentBtnTextActive]}>
                Recurring Bills ({activeThisMonth.length})
              </Text>
            </Pressable>
          </View>

          {activeTab === 'budgets' ? (
            <>
              <View style={[styles.summaryCard, glassStyle]}>
                <Text style={styles.summaryLabel}>TOTAL BUDGET PROGRESS</Text>
                <Text style={styles.summaryValues}>
                  {formatINR(totalSpent, false)}{' '}
                  <Text style={{ fontSize: 14, color: '#8e8e93', fontWeight: '500' }}>
                    {totalBudgeted > 0 ? `of ${formatINR(totalBudgeted, false)}` : 'spent • no limits set'}
                  </Text>
                </Text>
                <View style={styles.progressBarBg} lightColor="#e5e5ea" darkColor="#262730">
                  <View
                    style={[
                      styles.progressBarFill,
                      {
                        width: totalBudgeted > 0 ? `${Math.min((totalSpent / totalBudgeted) * 100, 100)}%` : '0%',
                        backgroundColor: totalSpent > totalBudgeted && totalBudgeted > 0 ? '#ff453a' : '#34c759',
                      },
                    ]}
                  />
                </View>
              </View>

              {CATEGORIES.map((cat) => {
                const row = budgetRows[cat] || { category: cat, limit: '', spent: 0 };
                const limitNum = Number(row.limit) || 0;
                const pct = limitNum > 0 ? (row.spent / limitNum) * 100 : 0;
                const isOver = limitNum > 0 && row.spent > limitNum;
                const meta = getCategoryMeta(cat);

                return (
                  <View
                    key={cat}
                    style={[styles.budgetCard, glassStyle, isOver && styles.overBudgetGlow]}
                  >
                    <View style={styles.rowHeader} lightColor="transparent" darkColor="transparent">
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} lightColor="transparent" darkColor="transparent">
                        <View style={[styles.catIconBadge, { backgroundColor: meta.bg }]}>
                          <Ionicons name={meta.icon} size={17} color={meta.color} />
                        </View>
                        <Text style={styles.categoryLabel}>{cat}</Text>
                      </View>
                      <Text style={[styles.spentText, isOver && { color: '#ff453a', fontWeight: '700' }]}>
                        Spent: {formatINR(row.spent, false)}
                      </Text>
                    </View>

                    {limitNum > 0 && (
                      <View style={{ marginBottom: 14, gap: 5 }} lightColor="transparent" darkColor="transparent">
                        <View style={styles.progressBarBg} lightColor="#e5e5ea" darkColor="#262730">
                          <View
                            style={[
                              styles.progressBarFill,
                              {
                                width: `${Math.min(pct, 100)}%`,
                                backgroundColor: isOver ? '#ff453a' : meta.color,
                              },
                            ]}
                          />
                        </View>
                        <Text style={[styles.pctLabel, { color: isOver ? '#ff453a' : '#8e8e93' }]}>
                          {pct.toFixed(0)}% utilized
                        </Text>
                      </View>
                    )}

                    <View style={styles.inputRow} lightColor="transparent" darkColor="transparent">
                      <View style={styles.inputGroup} lightColor="transparent" darkColor="transparent">
                        <Text style={styles.currency}>₹</Text>
                        <TextInput
                          style={[styles.input, { color: Colors[colorScheme].text }]}
                          value={row.limit}
                          onChangeText={(text) =>
                            setBudgetRows((prev) => ({
                              ...prev,
                              [cat]: { ...prev[cat], limit: text },
                            }))
                          }
                          keyboardType="numeric"
                          placeholder="No limit"
                          placeholderTextColor="#8e8e93"
                        />
                      </View>
                      <Pressable
                        style={({ pressed }) => [styles.saveBtn, { opacity: pressed ? 0.8 : 1 }]}
                        onPress={() => handleSaveBudget(cat, row.limit)}
                      >
                        <Text style={styles.saveText}>Save</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </>
          ) : (
            <>
              {/* Fixed Monthly Commitments Summary Card */}
              <View style={[styles.summaryCard, glassStyle]}>
                <Text style={styles.summaryLabel}>ACTIVE MONTHLY COMMITMENTS</Text>
                <Text style={styles.summaryValues}>
                  {formatINR(totalFixedMonthly)}{' '}
                  <Text style={{ fontSize: 14, color: '#8e8e93', fontWeight: '500' }}>/ mo</Text>
                </Text>
                <Text style={styles.fixedSubtext}>
                  <Text style={{ color: '#ff9f0a', fontWeight: '700' }}>Mohit: {formatINR(mohitFixed, false)}</Text>
                  {'  •  '}
                  <Text style={{ color: '#0a84ff', fontWeight: '700' }}>Ankita: {formatINR(ankitaFixed, false)}</Text>
                  {'  •  '}
                  {activeThisMonth.length} Active This Month
                </Text>
                <View style={styles.splitBarBg} lightColor="#e5e5ea" darkColor="#262730">
                  <View style={{ width: `${mohitFixedPct}%`, height: '100%', backgroundColor: '#ff9f0a' }} />
                  <View style={{ width: `${ankitaFixedPct}%`, height: '100%', backgroundColor: '#0a84ff' }} />
                </View>
              </View>

              {recurringList.length === 0 ? (
                <View style={[styles.emptyCard, glassStyle]}>
                  <Ionicons name="repeat-outline" size={34} color="#8e8e93" />
                  <Text style={styles.emptyCardText}>No recurring bills scheduled yet</Text>
                  <Text style={{ fontSize: 13, color: '#8e8e93', textAlign: 'center', marginBottom: 14 }}>
                    Auto-log monthly EMIs, Rent, Fiber, or subscriptions with optional start and end dates.
                  </Text>
                  <Pressable style={styles.saveBtn} onPress={openNewRecurringModal}>
                    <Text style={styles.saveText}>+ Schedule First Bill</Text>
                  </Pressable>
                </View>
              ) : (
                recurringList.map((item) => {
                  const meta = getCategoryMeta(item.category);
                  const scheduleState = getBillScheduleState(item, now);
                  const isLoggedThisMonth = item.last_logged_month === currentMonthLabel;
                  const effectiveDay = getEffectiveBillingDay(item.billing_day, now.getFullYear(), now.getMonth());
                  const daysUntil = effectiveDay - todayDate;
                  const tenure = getEmiTenureInfo(item, now);
                  const isDimmed = scheduleState === 'completed' || scheduleState === 'paused';

                  return (
                    <View
                      key={item.id}
                      style={[
                        styles.recurringCard,
                        glassStyle,
                        { borderLeftWidth: 3.5, borderLeftColor: isDimmed ? '#8e8e93' : meta.color },
                      ]}
                    >
                      <View style={styles.recHeader} lightColor="transparent" darkColor="transparent">
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1 }} lightColor="transparent" darkColor="transparent">
                          <View style={[styles.catIconBadge, { backgroundColor: meta.bg }]}>
                            <Ionicons name={meta.icon} size={18} color={meta.color} />
                          </View>
                          <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                            <Text style={styles.recMerchant}>{item.merchant}</Text>
                            <Text style={styles.recSubtext}>
                              {formatOrdinal(item.billing_day)} of month • {item.user_id === 'mohit' ? 'Mohit' : 'Ankita'} • {item.category}
                            </Text>
                            {(item.start_date || item.end_date) && (
                              <Text style={styles.tenureDateText}>
                                {item.start_date ? formatShortDate(item.start_date) : 'Start'}
                                {' → '}
                                {item.end_date ? formatShortDate(item.end_date) : 'Ongoing'}
                                {tenure.remainingMonths !== null && scheduleState !== 'completed'
                                  ? ` • ${tenure.remainingMonths} ${tenure.remainingMonths === 1 ? 'EMI' : 'EMIs'} left`
                                  : ''}
                              </Text>
                            )}
                          </View>
                        </View>

                        <View style={{ alignItems: 'flex-end', gap: 4 }} lightColor="transparent" darkColor="transparent">
                          <Text style={[styles.recAmountText, isDimmed && { opacity: 0.45 }]}>
                            {formatINR(item.amount, false)}
                          </Text>

                          {scheduleState === 'completed' ? (
                            <View style={[styles.statusPill, { backgroundColor: 'rgba(175,82,222,0.16)' }]}>
                              <Text style={[styles.statusPillText, { color: '#bf5af2' }]}>Ended</Text>
                            </View>
                          ) : scheduleState === 'paused' ? (
                            <View style={[styles.statusPill, { backgroundColor: 'rgba(142,142,147,0.16)' }]}>
                              <Text style={[styles.statusPillText, { color: '#8e8e93' }]}>Paused</Text>
                            </View>
                          ) : scheduleState === 'upcoming_start' ? (
                            <View style={[styles.statusPill, { backgroundColor: 'rgba(10,132,255,0.15)' }]}>
                              <Text style={[styles.statusPillText, { color: '#0a84ff' }]}>
                                Starts {formatShortDate(item.start_date)}
                              </Text>
                            </View>
                          ) : isLoggedThisMonth ? (
                            <View style={[styles.statusPill, { backgroundColor: 'rgba(52,199,89,0.14)' }]}>
                              <Text style={[styles.statusPillText, { color: '#34c759' }]}>Logged</Text>
                            </View>
                          ) : (
                            <View style={[styles.statusPill, { backgroundColor: 'rgba(255,159,10,0.14)' }]}>
                              <Text style={[styles.statusPillText, { color: '#ff9f0a' }]}>
                                {daysUntil > 0 ? `Due in ${daysUntil}d` : 'Due today'}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>

                      {/* EMI Tenure Progress Bar when both Start & End dates are set */}
                      {tenure.progressPct !== null && tenure.totalMonths !== null && (
                        <View style={{ marginBottom: 12 }} lightColor="transparent" darkColor="transparent">
                          <View style={styles.emiProgressHeader} lightColor="transparent" darkColor="transparent">
                            <Text style={styles.emiProgressLabel}>
                              EMI Progress: {tenure.elapsedMonths} of {tenure.totalMonths} months
                            </Text>
                            <Text style={styles.emiProgressLabel}>{tenure.progressPct.toFixed(0)}%</Text>
                          </View>
                          <View style={styles.progressBarBg} lightColor="#e5e5ea" darkColor="#262730">
                            <View
                              style={[
                                styles.progressBarFill,
                                {
                                  width: `${tenure.progressPct}%`,
                                  backgroundColor: scheduleState === 'completed' ? '#bf5af2' : meta.color,
                                },
                              ]}
                            />
                          </View>
                        </View>
                      )}

                      <View style={styles.recActions} lightColor="transparent" darkColor="transparent">
                        <Pressable
                          style={[styles.recActionBtn, styles.editBtn]}
                          onPress={() => openEditRecurringModal(item)}
                        >
                          <Ionicons name="pencil-outline" size={14} color="#0a84ff" />
                          <Text style={[styles.recActionBtnText, { color: '#0a84ff' }]}>Edit</Text>
                        </Pressable>
                        {scheduleState !== 'completed' && (
                          <Pressable
                            style={[
                              styles.recActionBtn,
                              item.status === 'active' ? styles.pauseBtn : styles.resumeBtn,
                            ]}
                            onPress={() => handleToggleRecurringStatus(item)}
                          >
                            <Ionicons
                              name={item.status === 'active' ? 'pause-outline' : 'play-outline'}
                              size={14}
                              color={item.status === 'active' ? '#ff9f0a' : '#34c759'}
                            />
                            <Text
                              style={[
                                styles.recActionBtnText,
                                { color: item.status === 'active' ? '#ff9f0a' : '#34c759' },
                              ]}
                            >
                              {item.status === 'active' ? 'Pause' : 'Resume'}
                            </Text>
                          </Pressable>
                        )}
                        <Pressable
                          style={[styles.recActionBtn, styles.deleteBtn]}
                          onPress={() => handleDeleteRecurring(item)}
                        >
                          <Ionicons name="trash-outline" size={14} color="#ff453a" />
                        </Pressable>
                      </View>
                    </View>
                  );
                })
              )}
            </>
          )}
        </View>
      </ScrollView>

      {/* Add / Edit Recurring Modal with Start Date & End Date */}
      <Modal
        visible={recModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setRecModalVisible(false)}
      >
        <View style={styles.modalOverlay} lightColor="rgba(0,0,0,0.5)" darkColor="rgba(0,0,0,0.75)">
          <View style={styles.modalContent} lightColor="#ffffff" darkColor="#16171d">
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader} lightColor="transparent" darkColor="transparent">
                <Text style={styles.modalTitle}>
                  {editingRecId ? 'Edit Recurring Bill' : 'Schedule Recurring Bill'}
                </Text>
                <Pressable onPress={() => setRecModalVisible(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={22} color="#8e8e93" />
                </Pressable>
              </View>

              <Text style={styles.formLabel}>Bill / EMI Name</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                placeholder="e.g. Home Loan EMI, Car EMI, Airtel Fiber"
                placeholderTextColor="#8e8e93"
                value={recMerchant}
                onChangeText={setRecMerchant}
              />

              <View style={{ flexDirection: 'row', gap: 12 }} lightColor="transparent" darkColor="transparent">
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.formLabel}>Amount (₹)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    placeholder="0.00"
                    placeholderTextColor="#8e8e93"
                    keyboardType="numeric"
                    value={recAmount}
                    onChangeText={setRecAmount}
                  />
                </View>
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.formLabel}>Billing Day (1-31)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    placeholder="e.g. 5"
                    placeholderTextColor="#8e8e93"
                    keyboardType="numeric"
                    value={recBillingDay}
                    onChangeText={setRecBillingDay}
                  />
                </View>
              </View>

              {/* Start Date & End Date */}
              <View style={{ flexDirection: 'row', gap: 12 }} lightColor="transparent" darkColor="transparent">
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.formLabel}>Start Date</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 6 }]}
                    placeholder="YYYY-MM-DD"
                    placeholderTextColor="#8e8e93"
                    value={recStartDate}
                    onChangeText={setRecStartDate}
                  />
                </View>
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.formLabel}>End Date (EMIs)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 6 }]}
                    placeholder="Optional"
                    placeholderTextColor="#8e8e93"
                    value={recEndDate}
                    onChangeText={setRecEndDate}
                  />
                </View>
              </View>
              <Text style={styles.dateHelperHint}>
                Set an End Date for fixed-tenure EMIs to auto-stop logging once paid off. Leave blank for ongoing bills.
              </Text>

              <Text style={styles.formLabel}>Expected Spender</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {(['Mohit', 'Ankita'] as const).map((user) => (
                  <Pressable
                    key={user}
                    style={[styles.userBtn, recSpender === user && styles.userBtnActive]}
                    onPress={() => setRecSpender(user)}
                  >
                    <Text style={[styles.userBtnText, recSpender === user && styles.userBtnTextActive]}>
                      {user}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.formLabel}>Category</Text>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 18 }}>
                {CATEGORIES.map((cat) => (
                  <Pressable
                    key={cat}
                    onPress={() => setRecCategory(cat)}
                    style={[styles.catPill, recCategory === cat && styles.catPillActive]}
                  >
                    <Text style={[styles.catText, recCategory === cat && styles.catTextActive]}>{cat}</Text>
                  </Pressable>
                ))}
              </ScrollView>

              <Pressable style={styles.modalSaveBtn} onPress={handleSaveRecurring}>
                <Text style={styles.modalSaveBtnText}>
                  {editingRecId ? 'Save Changes' : 'Schedule Bill'}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  outerContainer: { flex: 1 },
  center: { justifyContent: 'center', alignItems: 'center' },
  backHeader: {
    paddingTop: Platform.OS === 'ios' ? 52 : 16,
    paddingBottom: 14,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
  },
  headerInner: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    width: 76,
  },
  backText: {
    fontSize: 15,
    fontWeight: '600',
    color: '#0a84ff',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  headerAddBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 3,
    width: 76,
  },
  headerAddText: {
    fontSize: 15,
    fontWeight: '700',
    color: '#0a84ff',
  },
  container: { flex: 1 },
  scrollContent: {
    padding: 16,
    paddingBottom: 50,
  },
  centeredContainer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  segmentContainer: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    marginBottom: 18,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 10,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: '#0a84ff',
  },
  segmentBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#8e8e93',
  },
  segmentBtnTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  summaryCard: {
    borderRadius: 22,
    padding: 20,
    marginBottom: 18,
    borderWidth: 1,
  },
  summaryLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e8e93',
    letterSpacing: 0.9,
    marginBottom: 6,
  },
  summaryValues: {
    fontSize: 24,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
    marginBottom: 10,
  },
  fixedSubtext: {
    fontSize: 12,
    color: '#8e8e93',
    marginBottom: 12,
  },
  progressBarBg: {
    height: 7,
    borderRadius: 4,
    width: '100%',
    overflow: 'hidden',
  },
  splitBarBg: {
    height: 7,
    borderRadius: 4,
    width: '100%',
    flexDirection: 'row',
    overflow: 'hidden',
  },
  progressBarFill: {
    height: '100%',
    borderRadius: 4,
  },
  budgetCard: {
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
  },
  overBudgetGlow: {
    borderColor: 'rgba(255,69,58,0.5)',
  },
  rowHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  catIconBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  categoryLabel: {
    fontSize: 15,
    fontWeight: '700',
  },
  spentText: {
    fontSize: 13,
    color: '#8e8e93',
    fontVariant: ['tabular-nums'],
  },
  pctLabel: {
    fontSize: 11,
    fontWeight: '600',
    alignSelf: 'flex-end',
  },
  inputRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  inputGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  currency: {
    fontSize: 16,
    fontWeight: '700',
    color: '#8e8e93',
  },
  input: {
    backgroundColor: 'rgba(150,150,150,0.06)',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: '600',
    width: 120,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.14)',
  },
  saveBtn: {
    backgroundColor: '#0a84ff',
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: 10,
  },
  saveText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 13,
  },
  emptyCard: {
    borderRadius: 22,
    padding: 30,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  emptyCardText: {
    fontSize: 15,
    fontWeight: '700',
  },
  recurringCard: {
    borderRadius: 18,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
  },
  recHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  recMerchant: {
    fontSize: 15,
    fontWeight: '700',
  },
  recSubtext: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
  },
  tenureDateText: {
    fontSize: 11,
    color: '#0a84ff',
    fontWeight: '600',
    marginTop: 3,
  },
  recAmountText: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  emiProgressHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 5,
  },
  emiProgressLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '600',
  },
  recActions: {
    flexDirection: 'row',
    gap: 8,
  },
  recActionBtn: {
    flex: 1,
    flexDirection: 'row',
    gap: 5,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editBtn: {
    backgroundColor: 'rgba(10, 132, 255, 0.12)',
  },
  pauseBtn: {
    backgroundColor: 'rgba(255, 159, 10, 0.12)',
  },
  resumeBtn: {
    backgroundColor: 'rgba(52, 199, 89, 0.12)',
  },
  deleteBtn: {
    flex: 0.45,
    backgroundColor: 'rgba(255, 69, 58, 0.12)',
  },
  recActionBtnText: {
    fontWeight: '700',
    fontSize: 12,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  modalContent: {
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    padding: 22,
    paddingBottom: 34,
    maxHeight: '88%',
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    fontSize: 19,
    fontWeight: '800',
  },
  formLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#8e8e93',
    textTransform: 'uppercase',
    marginBottom: 6,
  },
  dateHelperHint: {
    fontSize: 11,
    color: '#8e8e93',
    lineHeight: 16,
    marginBottom: 14,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.16)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    marginBottom: 14,
    backgroundColor: 'rgba(150,150,150,0.06)',
  },
  userBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(150,150,150,0.1)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  userBtnActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
    borderColor: '#0a84ff',
  },
  userBtnText: {
    color: '#8e8e93',
    fontWeight: '700',
    fontSize: 13,
  },
  userBtnTextActive: {
    color: '#0a84ff',
  },
  catPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(150,150,150,0.1)',
    marginRight: 8,
  },
  catPillActive: {
    backgroundColor: '#0a84ff',
  },
  catText: {
    color: '#8e8e93',
    fontWeight: '600',
    fontSize: 12,
  },
  catTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  modalSaveBtn: {
    backgroundColor: '#0a84ff',
    paddingVertical: 14,
    borderRadius: 14,
    alignItems: 'center',
  },
  modalSaveBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
});
