import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  TextInput,
  Pressable,
  RefreshControl,
  Platform,
} from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useToast } from '@/components/Toast';
import { supabase } from '@/lib/supabase';
import { checkAndLogRecurringExpenses, fetchUpcomingRecurringBills, RecurringBill } from '@/lib/recurring';
import { insertExpenseResilient, updateExpenseResilient } from '@/lib/expenses';
import { saveMerchantRule } from '@/lib/merchantRules';
import {
  CATEGORIES,
  getCategoryMeta,
  formatINR,
  formatOrdinal,
  isSettlementRow,
  computeNetBalance,
  SplitType,
} from '@/constants/categories';

type Transaction = {
  id: string;
  merchant: string;
  category: string;
  amount: number;
  date: string;
  rawDate: string;
  user: 'Mohit' | 'Ankita';
  comment?: string;
  status?: 'pending' | 'approved' | 'discarded';
  split_type?: SplitType;
  mohit_share_pct?: number;
  entry_type?: 'expense' | 'settlement';
};

type GroupedCategory = {
  category: string;
  total: number;
  mohitTotal: number;
  ankitaTotal: number;
  transactions: Transaction[];
};

const toDateInputString = (isoOrDate: string | Date): string => {
  const d = typeof isoOrDate === 'string' ? new Date(isoOrDate) : isoOrDate;
  if (isNaN(d.getTime())) return new Date().toISOString().slice(0, 10);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
};

export default function DashboardScreen() {
  const router = useRouter();
  const { showToast, confirm } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [total, setTotal] = useState(0);
  const [mohitTotal, setMohitTotal] = useState(0);
  const [ankitaTotal, setAnkitaTotal] = useState(0);
  const [netBalance, setNetBalance] = useState(0); // >0 Ankita owes Mohit, <0 Mohit owes Ankita
  const [settlements, setSettlements] = useState<Transaction[]>([]);
  const [currentDate, setCurrentDate] = useState(new Date());
  const [spenderFilter, setSpenderFilter] = useState<'All' | 'Mohit' | 'Ankita'>('All');
  const [collapsedCats, setCollapsedCats] = useState<Record<string, boolean>>({});
  const [settleModalVisible, setSettleModalVisible] = useState(false);

  const [groupedCategories, setGroupedCategories] = useState<GroupedCategory[]>([]);
  const [budgets, setBudgets] = useState<Record<string, number>>({});
  const [upcomingBills, setUpcomingBills] = useState<RecurringBill[]>([]);
  const [syncStatus, setSyncStatus] = useState<'synced' | 'offline'>('synced');
  const [hasPrevPending, setHasPrevPending] = useState(false);
  const [monthPending, setMonthPending] = useState<Transaction[]>([]);

  // Edit Transaction Modal State
  const [editingTransaction, setEditingTransaction] = useState<Transaction | null>(null);
  const [editMerchant, setEditMerchant] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [editDate, setEditDate] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('Misc');
  const [selectedUser, setSelectedUser] = useState<'Mohit' | 'Ankita'>('Mohit');
  const [editSplitType, setEditSplitType] = useState<SplitType>('shared');
  const [editMohitPct, setEditMohitPct] = useState('50');
  const [commentText, setCommentText] = useState('');

  // Quick Add Manual Expense Modal State
  const [addModalVisible, setAddModalVisible] = useState(false);
  const [addMerchant, setAddMerchant] = useState('');
  const [addAmount, setAddAmount] = useState('');
  const [addCategory, setAddCategory] = useState<string>('Groceries');
  const [addUser, setAddUser] = useState<'Mohit' | 'Ankita'>('Mohit');
  const [addSplitType, setAddSplitType] = useState<SplitType>('shared');
  const [addMohitPct, setAddMohitPct] = useState('50');
  const [addDate, setAddDate] = useState(toDateInputString(new Date()));
  const [addComment, setAddComment] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const getMonthBounds = (date: Date) => {
    const start = new Date(date.getFullYear(), date.getMonth(), 1);
    const end = new Date(date.getFullYear(), date.getMonth() + 1, 0, 23, 59, 59, 999);
    return { start, end };
  };

  const processExpenseData = (data: any[], budgetDataList: any[] | null) => {
    let sum = 0;
    let mTotal = 0;
    let aTotal = 0;
    const catMap: Record<string, GroupedCategory> = {};
    const pendingList: Transaction[] = [];
    const settlementList: Transaction[] = [];
    const approvedForBalance: any[] = [];

    data.forEach((d) => {
      const user: 'Mohit' | 'Ankita' = d.user_id === 'mohit' ? 'Mohit' : 'Ankita';
      const formattedDate = new Date(d.created_at).toLocaleDateString([], {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });

      const tx: Transaction = {
        id: d.id,
        merchant: d.merchant || 'Unknown',
        category: d.category || 'Misc',
        amount: Number(d.amount) || 0,
        date: formattedDate,
        rawDate: d.created_at,
        user,
        comment: d.comment,
        status: d.status,
        split_type: (d.split_type as SplitType) || 'shared',
        mohit_share_pct: d.mohit_share_pct != null ? Number(d.mohit_share_pct) : 50,
        entry_type: isSettlementRow(d) ? 'settlement' : 'expense',
      };

      if (d.status === 'pending') {
        pendingList.push(tx);
        return;
      }

      approvedForBalance.push(d);

      if (tx.entry_type === 'settlement') {
        settlementList.push(tx);
        return;
      }

      sum += tx.amount;
      if (user === 'Mohit') mTotal += tx.amount;
      else aTotal += tx.amount;

      const category = tx.category || 'Misc';
      if (!catMap[category]) {
        catMap[category] = { category, total: 0, mohitTotal: 0, ankitaTotal: 0, transactions: [] };
      }
      catMap[category].total += tx.amount;
      if (user === 'Mohit') catMap[category].mohitTotal += tx.amount;
      else catMap[category].ankitaTotal += tx.amount;
      catMap[category].transactions.push(tx);
    });

    setTotal(sum);
    setMohitTotal(mTotal);
    setAnkitaTotal(aTotal);
    setNetBalance(computeNetBalance(approvedForBalance));
    setSettlements(settlementList);
    setMonthPending(pendingList);

    const catArray = Object.values(catMap).sort((a, b) => b.total - a.total);
    setGroupedCategories(catArray);

    if (budgetDataList) {
      const bMap: Record<string, number> = {};
      budgetDataList.forEach((b) => {
        bMap[b.category] = Number(b.limit_amount);
      });
      setBudgets(bMap);
    }
  };

  const fetchData = useCallback(async () => {
    await checkAndLogRecurringExpenses();
    const { start, end } = getMonthBounds(currentDate);

    try {
      const [expRes, budgetRes, prevPendingRes, upcoming] = await Promise.all([
        supabase
          .from('expenses')
          .select('*')
          .in('status', ['approved', 'pending'])
          .gte('created_at', start.toISOString())
          .lte('created_at', end.toISOString())
          .order('created_at', { ascending: false }),
        supabase.from('budgets').select('*'),
        supabase
          .from('expenses')
          .select('id')
          .eq('status', 'pending')
          .lt('created_at', start.toISOString())
          .limit(1),
        fetchUpcomingRecurringBills(),
      ]);

      if (expRes.error) throw expRes.error;
      if (budgetRes.error) throw budgetRes.error;
      if (prevPendingRes.error) throw prevPendingRes.error;

      setHasPrevPending(Boolean(prevPendingRes.data && prevPendingRes.data.length > 0));
      setUpcomingBills(upcoming);

      if (expRes.data) {
        processExpenseData(expRes.data, budgetRes.data);
        setSyncStatus('synced');
        await AsyncStorage.setItem(`cached_approved_expenses_${start.toISOString()}`, JSON.stringify(expRes.data));
        if (budgetRes.data) {
          await AsyncStorage.setItem('cached_budgets', JSON.stringify(budgetRes.data));
        }
      }
    } catch (err) {
      console.warn('Supabase fetch failed, loading local cache', err);
      setSyncStatus('offline');
      const cachedExp = await AsyncStorage.getItem(`cached_approved_expenses_${start.toISOString()}`);
      const cachedBudg = await AsyncStorage.getItem('cached_budgets');
      processExpenseData(cachedExp ? JSON.parse(cachedExp) : [], cachedBudg ? JSON.parse(cachedBudg) : null);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [currentDate]);

  useEffect(() => {
    setLoading(true);
    fetchData();

    const subscription = supabase
      .channel('dashboard_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        fetchData();
      })
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchData]);

  const onRefresh = () => {
    setRefreshing(true);
    fetchData();
  };

  const openEditModal = (item: Transaction) => {
    setEditingTransaction(item);
    setEditMerchant(item.merchant);
    setEditAmount(String(item.amount));
    setEditDate(toDateInputString(item.rawDate));
    setSelectedCat(item.category);
    setSelectedUser(item.user);
    setEditSplitType(item.split_type || 'shared');
    setEditMohitPct(String(item.mohit_share_pct ?? 50));
    setCommentText(item.comment || '');
  };

  const handleQuickApprove = async (item: Transaction) => {
    const { error } = await supabase
      .from('expenses')
      .update({ status: 'approved', category: item.category })
      .eq('id', item.id);
    if (error) {
      showToast('Failed to approve transaction', 'error');
    } else {
      await saveMerchantRule(item.merchant, item.category);
      showToast(`Approved ${item.merchant}`, 'success');
      fetchData();
    }
  };

  const handleUpdateTransaction = async () => {
    if (!editingTransaction) return;
    const amt = Number(editAmount);
    if (isNaN(amt) || amt <= 0) {
      showToast('Enter a valid amount', 'error');
      return;
    }
    if (!editMerchant.trim()) {
      showToast('Enter a merchant name', 'error');
      return;
    }

    const txId = editingTransaction.id;
    const dbUserId = selectedUser === 'Mohit' ? 'mohit' : 'ankita';
    const pct = Math.min(100, Math.max(0, Number(editMohitPct) || 50));

    let createdAt = editingTransaction.rawDate;
    if (editDate && /^\d{4}-\d{2}-\d{2}$/.test(editDate)) {
      const orig = new Date(editingTransaction.rawDate);
      const [y, m, d] = editDate.split('-').map(Number);
      const updated = new Date(y, m - 1, d, orig.getHours() || 12, orig.getMinutes() || 0);
      if (!isNaN(updated.getTime())) createdAt = updated.toISOString();
    }

    setEditingTransaction(null);
    const { error } = await updateExpenseResilient(txId, {
      merchant: editMerchant.trim(),
      amount: amt,
      category: selectedCat,
      user_id: dbUserId,
      comment: commentText.trim(),
      created_at: createdAt,
      status: 'approved',
      split_type: editSplitType,
      mohit_share_pct: editSplitType === 'custom' ? pct : 50,
    });

    if (error) {
      showToast('Failed to update: ' + error.message, 'error');
    } else {
      await saveMerchantRule(editMerchant.trim(), selectedCat);
      showToast(`Saved to ${selectedCat} • Rule remembered`, 'success');
    }
    fetchData();
  };

  const handleDeleteTransaction = () => {
    if (!editingTransaction) return;
    const tx = editingTransaction;
    confirm({
      title: 'Delete Transaction',
      message: `Remove "${tx.merchant}" (${formatINR(tx.amount)})? This cannot be undone.`,
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        setEditingTransaction(null);
        const { error } = await supabase.from('expenses').delete().eq('id', tx.id);
        if (error) {
          showToast('Failed to delete transaction', 'error');
        } else {
          showToast('Transaction deleted', 'info');
          fetchData();
        }
      },
    });
  };

  const handleAddManualExpense = async () => {
    const amt = Number(addAmount);
    if (isNaN(amt) || amt <= 0) {
      showToast('Please enter a valid amount', 'error');
      return;
    }
    if (!addMerchant.trim()) {
      showToast('Please enter a merchant name', 'error');
      return;
    }

    setIsSaving(true);
    try {
      let createdAt = new Date().toISOString();
      if (addDate && /^\d{4}-\d{2}-\d{2}$/.test(addDate)) {
        const now = new Date();
        const [y, m, d] = addDate.split('-').map(Number);
        const dt = new Date(y, m - 1, d, now.getHours(), now.getMinutes());
        if (!isNaN(dt.getTime())) createdAt = dt.toISOString();
      }
      const pct = Math.min(100, Math.max(0, Number(addMohitPct) || 50));

      const { error } = await insertExpenseResilient({
        amount: amt,
        merchant: addMerchant.trim(),
        category: addCategory,
        user_id: addUser.toLowerCase(),
        status: 'approved',
        comment: addComment.trim(),
        created_at: createdAt,
        split_type: addSplitType,
        mohit_share_pct: addSplitType === 'custom' ? pct : 50,
        entry_type: 'expense',
      });

      if (error) {
        showToast('Failed to add expense: ' + error.message, 'error');
      } else {
        await saveMerchantRule(addMerchant.trim(), addCategory);
        showToast(`Added ${formatINR(amt)} to ${addCategory}`, 'success');
        setAddModalVisible(false);
        setAddMerchant('');
        setAddAmount('');
        setAddComment('');
        setAddSplitType('shared');
        setAddDate(toDateInputString(new Date()));
        fetchData();
      }
    } finally {
      setIsSaving(false);
    }
  };

  const handleConfirmSettlement = async () => {
    const amountDue = Math.abs(netBalance);
    if (amountDue < 1) return;

    const payerId = netBalance > 0 ? 'ankita' : 'mohit';
    const recipientId = netBalance > 0 ? 'mohit' : 'ankita';
    setSettleModalVisible(false);

    const { error } = await insertExpenseResilient({
      amount: Number(amountDue.toFixed(2)),
      merchant: `Settlement: ${payerId.toUpperCase()} paid ${recipientId.toUpperCase()}`,
      category: 'Misc',
      user_id: payerId,
      status: 'approved',
      comment: 'Settlement payment to balance the sheet',
      entry_type: 'settlement',
      split_type: 'shared',
    });

    if (error) {
      showToast('Error settling up: ' + error.message, 'error');
    } else {
      showToast('Settlement recorded! Balance is now cleared.', 'success');
      fetchData();
    }
  };

  // Metrics
  const totalBoth = mohitTotal + ankitaTotal;
  const mohitPct = totalBoth > 0 ? (mohitTotal / totalBoth) * 100 : 50;
  const ankitaPct = totalBoth > 0 ? (ankitaTotal / totalBoth) * 100 : 50;
  const totalBudgetLimit = Object.values(budgets).reduce((a, b) => a + b, 0);
  const budgetRemaining = totalBudgetLimit - total;

  const now = new Date();
  const isCurrentMonth =
    currentDate.getFullYear() === now.getFullYear() && currentDate.getMonth() === now.getMonth();
  const daysElapsed = isCurrentMonth
    ? Math.max(1, now.getDate())
    : new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 0).getDate();
  const avgPerDay = total / daysElapsed;

  const renderTransaction = (item: Transaction) => {
    const isMohit = item.user === 'Mohit';
    return (
      <Pressable
        onPress={() => openEditModal(item)}
        style={({ pressed }) => [styles.transactionRow, { opacity: pressed ? 0.7 : 1 }]}
      >
        <View style={styles.transactionLeft} lightColor="transparent" darkColor="transparent">
          <View
            style={[
              styles.avatarCircle,
              {
                backgroundColor: isMohit ? 'rgba(255, 159, 10, 0.16)' : 'rgba(10, 132, 255, 0.16)',
                borderColor: isMohit ? 'rgba(255, 159, 10, 0.4)' : 'rgba(10, 132, 255, 0.4)',
              },
            ]}
          >
            <Text style={[styles.avatarText, { color: isMohit ? '#ff9f0a' : '#0a84ff' }]}>
              {item.user.charAt(0)}
            </Text>
          </View>
          <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} lightColor="transparent" darkColor="transparent">
              <Text style={styles.transactionMerchant} numberOfLines={1}>
                {item.merchant}
              </Text>
              {item.split_type === 'personal' && (
                <View style={styles.splitTag}>
                  <Text style={styles.splitTagText}>Personal</Text>
                </View>
              )}
              {item.split_type === 'custom' && (
                <View style={styles.splitTag}>
                  <Text style={styles.splitTagText}>{item.mohit_share_pct}%/{100 - (item.mohit_share_pct || 50)}%</Text>
                </View>
              )}
            </View>
            {item.comment ? (
              <Text style={styles.commentText} numberOfLines={1}>
                "{item.comment}"
              </Text>
            ) : (
              <Text style={styles.transactionDate}>{item.date}</Text>
            )}
          </View>
        </View>
        <View style={styles.transactionRight} lightColor="transparent" darkColor="transparent">
          <Text style={styles.transactionAmount}>{formatINR(item.amount)}</Text>
          <Text style={[styles.transactionSpender, { color: isMohit ? '#ff9f0a' : '#0a84ff' }]}>
            {item.user}
          </Text>
        </View>
      </Pressable>
    );
  };

  const glassCardStyle = {
    backgroundColor: isDark ? 'rgba(20, 22, 31, 0.78)' : 'rgba(255, 255, 255, 0.88)',
    borderColor: isDark ? 'rgba(255, 255, 255, 0.09)' : 'rgba(0, 0, 0, 0.07)',
    ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
  };

  const filteredCategories = groupedCategories
    .map((g) => {
      if (spenderFilter === 'All') return g;
      const txs = g.transactions.filter((t) => t.user === spenderFilter);
      return {
        ...g,
        transactions: txs,
        total: txs.reduce((s, t) => s + t.amount, 0),
      };
    })
    .filter((g) => g.transactions.length > 0);

  const allCollapsed =
    filteredCategories.length > 0 && filteredCategories.every((g) => collapsedCats[g.category]);

  const toggleExpandAll = () => {
    const next: Record<string, boolean> = {};
    filteredCategories.forEach((g) => {
      next[g.category] = !allCollapsed;
    });
    setCollapsedCats(next);
  };

  return (
    <View style={styles.root} lightColor="transparent" darkColor="transparent">
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={styles.scrollContent}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#0a84ff" />}
      >
        <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
          {/* Top Brand Header */}
          <View style={styles.topHeader} lightColor="transparent" darkColor="transparent">
            <Text style={styles.title}>
              Spende <Text style={styles.titleHighlight}>Together</Text>
            </Text>
            <View
              style={[
                styles.statusBadge,
                {
                  backgroundColor:
                    syncStatus === 'synced' ? 'rgba(52, 199, 89, 0.14)' : 'rgba(255, 149, 0, 0.16)',
                },
              ]}
            >
              <View
                style={[
                  styles.statusDot,
                  { backgroundColor: syncStatus === 'synced' ? '#34c759' : '#ff9500' },
                ]}
              />
              <Text
                style={[
                  styles.statusText,
                  { color: syncStatus === 'synced' ? '#34c759' : '#ff9500' },
                ]}
              >
                {syncStatus === 'synced' ? 'Synced' : 'Offline'}
              </Text>
            </View>
          </View>

          {/* Quick Actions Bar (Search, Budgets, Add) */}
          <View style={styles.quickActionBar} lightColor="transparent" darkColor="transparent">
            <Pressable
              onPress={() => router.push('/search')}
              style={({ pressed }) => [
                styles.headerPillBtn,
                { backgroundColor: isDark ? '#16171d' : '#ffffff', opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Ionicons name="search-outline" size={15} color={Colors[colorScheme].text} />
              <Text style={styles.headerPillText}>Search</Text>
            </Pressable>
            <Pressable
              onPress={() => router.push('/budgets')}
              style={({ pressed }) => [
                styles.headerPillBtn,
                { backgroundColor: isDark ? '#16171d' : '#ffffff', opacity: pressed ? 0.7 : 1 },
              ]}
            >
              <Ionicons name="options-outline" size={15} color={Colors[colorScheme].text} />
              <Text style={styles.headerPillText}>Budgets</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setAddDate(toDateInputString(new Date()));
                setAddModalVisible(true);
              }}
              style={({ pressed }) => [
                styles.quickAddBtn,
                { transform: [{ scale: pressed ? 0.96 : 1 }] },
              ]}
            >
              <Ionicons name="add" size={16} color="#fff" />
              <Text style={styles.quickAddText}>Add</Text>
            </Pressable>
          </View>

          {/* Month Selector */}
          <View style={styles.monthSelectorRow} lightColor="transparent" darkColor="transparent">
            <View
              style={[
                styles.monthSelector,
                { backgroundColor: isDark ? '#16171d' : '#ffffff' },
              ]}
            >
              <Pressable
                onPress={() => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() - 1, 1))}
                style={({ pressed }) => [styles.monthArrowBtn, { opacity: pressed ? 0.5 : 1 }]}
              >
                <Ionicons name="chevron-back" size={18} color={Colors[colorScheme].text} />
              </Pressable>
              <Text style={styles.monthText}>
                {currentDate.toLocaleDateString('default', { month: 'long', year: 'numeric' })}
              </Text>
              <Pressable
                onPress={() => setCurrentDate(new Date(currentDate.getFullYear(), currentDate.getMonth() + 1, 1))}
                style={({ pressed }) => [styles.monthArrowBtn, { opacity: pressed ? 0.5 : 1 }]}
              >
                <Ionicons name="chevron-forward" size={18} color={Colors[colorScheme].text} />
              </Pressable>
            </View>
          </View>

          {hasPrevPending && (
            <Pressable
              onPress={() => router.push('/(tabs)/inbox')}
              style={[styles.alertBanner, { backgroundColor: isDark ? 'rgba(255, 159, 10, 0.14)' : '#fff9e6' }]}
            >
              <Ionicons name="warning-outline" size={18} color="#ff9f0a" />
              <Text style={styles.alertText}>
                Unapproved expenses from previous months need review in Inbox.
              </Text>
              <Ionicons name="chevron-forward" size={16} color="#ff9f0a" />
            </Pressable>
          )}

          {/* Skeleton Loader or Hero Card */}
          {loading ? (
            <View style={[styles.summaryCard, glassCardStyle, { height: 220, justifyContent: 'center' }]}>
              <View style={styles.skeletonBarLg} />
              <View style={styles.skeletonBarMd} />
              <View style={styles.skeletonBarSm} />
            </View>
          ) : (
            <View
              style={[
                styles.summaryCard,
                glassCardStyle,
                {
                  borderColor: isDark ? 'rgba(10, 132, 255, 0.28)' : 'rgba(0, 122, 255, 0.16)',
                },
              ]}
            >
              <Text style={styles.cardLabel}>COMBINED SPEND</Text>
              <Text style={styles.totalAmount}>{formatINR(total)}</Text>

              {/* Metric Pills: Budget Left & Avg/Day */}
              <View style={styles.metricPillsRow} lightColor="transparent" darkColor="transparent">
                {totalBudgetLimit > 0 && (
                  <View
                    style={[
                      styles.metricPill,
                      {
                        backgroundColor:
                          budgetRemaining >= 0 ? 'rgba(52, 199, 89, 0.12)' : 'rgba(255, 69, 58, 0.14)',
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.metricPillText,
                        { color: budgetRemaining >= 0 ? '#34c759' : '#ff453a' },
                      ]}
                    >
                      {budgetRemaining >= 0
                        ? `Budget Left: ${formatINR(budgetRemaining, false)}`
                        : `Over Budget: ${formatINR(Math.abs(budgetRemaining), false)}`}
                    </Text>
                  </View>
                )}
                <View style={styles.metricPillNeutral}>
                  <Text style={styles.metricPillNeutralText}>Avg/Day: {formatINR(avgPerDay, false)}</Text>
                </View>
              </View>

              <View style={styles.divider} lightColor="rgba(0,0,0,0.06)" darkColor="rgba(255,255,255,0.06)" />

              {/* Interactive Mohit vs Ankita (tap to filter list) */}
              <View style={styles.userBreakdown} lightColor="transparent" darkColor="transparent">
                <Pressable
                  onPress={() => setSpenderFilter((prev) => (prev === 'Mohit' ? 'All' : 'Mohit'))}
                  style={[
                    styles.userPillRow,
                    styles.userFilterTap,
                    spenderFilter === 'Mohit' && {
                      backgroundColor: 'rgba(255, 159, 10, 0.14)',
                      borderColor: '#ff9f0a',
                    },
                  ]}
                >
                  <View style={[styles.userDotBadge, { backgroundColor: '#ff9f0a' }]}>
                    <Text style={styles.userDotText}>M</Text>
                  </View>
                  <View lightColor="transparent" darkColor="transparent">
                    <Text style={styles.userNameSmall}>Mohit</Text>
                    <Text style={styles.userTotal}>{formatINR(mohitTotal, false)}</Text>
                  </View>
                </Pressable>

                <Pressable
                  onPress={() => setSpenderFilter((prev) => (prev === 'Ankita' ? 'All' : 'Ankita'))}
                  style={[
                    styles.userPillRow,
                    styles.userFilterTap,
                    { flexDirection: 'row-reverse' },
                    spenderFilter === 'Ankita' && {
                      backgroundColor: 'rgba(10, 132, 255, 0.14)',
                      borderColor: '#0a84ff',
                    },
                  ]}
                >
                  <View style={[styles.userDotBadge, { backgroundColor: '#0a84ff' }]}>
                    <Text style={styles.userDotText}>A</Text>
                  </View>
                  <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
                    <Text style={styles.userNameSmall}>Ankita</Text>
                    <Text style={styles.userTotal}>{formatINR(ankitaTotal, false)}</Text>
                  </View>
                </Pressable>
              </View>

              <View style={styles.ratioBarContainer} lightColor="transparent" darkColor="transparent">
                <View style={styles.ratioBarBackground} lightColor="#e5e5ea" darkColor="#262730">
                  <View style={[styles.mohitRatioFill, { width: `${mohitPct}%` }]} />
                  <View style={[styles.ankitaRatioFill, { width: `${ankitaPct}%` }]} />
                </View>
                <View style={styles.ratioBarLabels} lightColor="transparent" darkColor="transparent">
                  <Text style={[styles.ratioLabel, { color: '#ff9f0a' }]}>{mohitPct.toFixed(0)}%</Text>
                  <Text style={[styles.ratioLabel, { color: '#0a84ff' }]}>{ankitaPct.toFixed(0)}%</Text>
                </View>
              </View>

              {/* Net Settlement Row */}
              <View style={styles.settleContainer} lightColor="transparent" darkColor="transparent">
                {Math.abs(netBalance) >= 1 ? (
                  <>
                    <Text style={styles.settleText} lightColor="#444" darkColor="#b8b8c2">
                      {netBalance > 0 ? 'Ankita owes Mohit ' : 'Mohit owes Ankita '}
                      <Text style={styles.settleAmount}>{formatINR(Math.abs(netBalance), false)}</Text>
                    </Text>
                    <Pressable
                      style={({ pressed }) => [
                        styles.settleBtn,
                        { transform: [{ scale: pressed ? 0.95 : 1 }] },
                      ]}
                      onPress={() => setSettleModalVisible(true)}
                    >
                      <Text style={styles.settleBtnText}>Settle Up</Text>
                    </Pressable>
                  </>
                ) : (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} lightColor="transparent" darkColor="transparent">
                    <Ionicons name="checkmark-circle" size={16} color="#34c759" />
                    <Text style={[styles.settleText, { color: '#34c759', fontWeight: '600' }]}>
                      All settled up for this month!
                    </Text>
                  </View>
                )}
              </View>
            </View>
          )}

          {/* Upcoming Bills Strip (Current Month Only) */}
          {isCurrentMonth && upcomingBills.length > 0 && (
            <View style={styles.upcomingSection} lightColor="transparent" darkColor="transparent">
              <View style={styles.sectionHeaderRow} lightColor="transparent" darkColor="transparent">
                <Text style={styles.sectionHeading}>Upcoming Bills</Text>
                <Pressable onPress={() => router.push('/budgets')}>
                  <Text style={styles.sectionLink}>Manage</Text>
                </Pressable>
              </View>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                {upcomingBills.map((bill) => {
                  const meta = getCategoryMeta(bill.category);
                  return (
                    <Pressable
                      key={bill.id}
                      onPress={() => router.push('/budgets')}
                      style={({ pressed }) => [
                        styles.upcomingCard,
                        { backgroundColor: isDark ? '#16171d' : '#ffffff', opacity: pressed ? 0.8 : 1 },
                      ]}
                    >
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} lightColor="transparent" darkColor="transparent">
                        <View style={[styles.miniIconBadge, { backgroundColor: meta.bg }]}>
                          <Ionicons name={meta.icon} size={14} color={meta.color} />
                        </View>
                        <Text style={styles.upcomingMerchant} numberOfLines={1}>
                          {bill.merchant}
                        </Text>
                      </View>
                      <Text style={styles.upcomingMeta}>
                        {formatOrdinal(bill.billing_day)} • {formatINR(bill.amount, false)}
                      </Text>
                    </Pressable>
                  );
                })}
              </ScrollView>
            </View>
          )}

          {/* Pending Approval Section */}
          {monthPending.length > 0 && (
            <View style={styles.pendingSection} lightColor="transparent" darkColor="transparent">
              <Text style={styles.pendingSectionTitle}>
                Pending Approval ({monthPending.length})
              </Text>
              <View style={styles.cardWrapper} lightColor="#ffffff" darkColor="#16171d">
                {monthPending.map((item, index) => (
                  <React.Fragment key={item.id}>
                    {index !== 0 && (
                      <View style={styles.transactionDivider} lightColor="#eee" darkColor="rgba(255,255,255,0.05)" />
                    )}
                    <View style={styles.pendingRow} lightColor="transparent" darkColor="transparent">
                      <View style={{ flex: 1, marginRight: 10 }} lightColor="transparent" darkColor="transparent">
                        <Text style={styles.transactionMerchant}>{item.merchant}</Text>
                        <Text style={styles.transactionDate}>
                          {item.date} • {item.user} • {item.category}
                        </Text>
                      </View>
                      <View style={{ alignItems: 'flex-end', gap: 6 }} lightColor="transparent" darkColor="transparent">
                        <Text style={styles.pendingAmount}>{formatINR(item.amount)}</Text>
                        <View style={{ flexDirection: 'row', gap: 6 }} lightColor="transparent" darkColor="transparent">
                          <Pressable
                            style={styles.pendingApproveBtn}
                            onPress={() => handleQuickApprove(item)}
                          >
                            <Text style={styles.pendingApproveBtnText}>Approve</Text>
                          </Pressable>
                          <Pressable
                            style={styles.pendingEditBtn}
                            onPress={() => openEditModal(item)}
                          >
                            <Text style={styles.pendingEditBtnText}>Edit</Text>
                          </Pressable>
                        </View>
                      </View>
                    </View>
                  </React.Fragment>
                ))}
              </View>
            </View>
          )}

          {/* Category Drawers Header + Filter Pill */}
          {!loading && groupedCategories.length > 0 && (
            <View style={styles.catListBar} lightColor="transparent" darkColor="transparent">
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }} lightColor="transparent" darkColor="transparent">
                <Text style={styles.sectionHeading}>Spending by Category</Text>
                {spenderFilter !== 'All' && (
                  <Pressable
                    onPress={() => setSpenderFilter('All')}
                    style={styles.activeFilterTag}
                  >
                    <Text style={styles.activeFilterTagText}>{spenderFilter} only ✕</Text>
                  </Pressable>
                )}
              </View>
              <Pressable onPress={toggleExpandAll}>
                <Text style={styles.sectionLink}>{allCollapsed ? 'Expand all' : 'Collapse all'}</Text>
              </Pressable>
            </View>
          )}

          {/* Category Drawers */}
          {!loading && filteredCategories.length === 0 ? (
            <View style={[styles.emptyCard, glassCardStyle]}>
              <Ionicons name="wallet-outline" size={38} color="#8e8e93" />
              <Text style={styles.emptyTitle}>No expenses logged yet</Text>
              <Text style={styles.emptySubtext}>
                Tap the + Add button above to log an expense, or forward a bank SMS.
              </Text>
            </View>
          ) : (
            filteredCategories.map((group) => {
              const isCollapsed = !!collapsedCats[group.category];
              const budgetLimit = budgets[group.category] || 0;
              const pct = budgetLimit > 0 ? (group.total / budgetLimit) * 100 : 0;
              const isOverBudget = budgetLimit > 0 && group.total > budgetLimit;
              const isNearBudget = budgetLimit > 0 && !isOverBudget && pct >= 80;
              const meta = getCategoryMeta(group.category);

              return (
                <View key={group.category} style={styles.listSection} lightColor="transparent" darkColor="transparent">
                  <Pressable
                    style={({ pressed }) => [
                      styles.categoryHeaderCard,
                      { backgroundColor: isDark ? '#16171d' : '#ffffff' },
                      isOverBudget && styles.overBudgetHeaderBorder,
                      { transform: [{ scale: pressed ? 0.99 : 1 }] },
                    ]}
                    onPress={() =>
                      setCollapsedCats((prev) => ({ ...prev, [group.category]: !prev[group.category] }))
                    }
                  >
                    <View style={styles.categoryTopRow} lightColor="transparent" darkColor="transparent">
                      <View style={styles.categoryLeftGroup} lightColor="transparent" darkColor="transparent">
                        <View style={[styles.catIconBadge, { backgroundColor: meta.bg }]}>
                          <Ionicons name={meta.icon} size={20} color={meta.color} />
                        </View>
                        <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }} lightColor="transparent" darkColor="transparent">
                            <Text style={styles.sectionTitle}>{group.category}</Text>
                            <Ionicons
                              name={isCollapsed ? 'chevron-up' : 'chevron-down'}
                              size={14}
                              color="#8e8e93"
                            />
                          </View>
                          <Text style={styles.categorySubTitle}>
                            <Text style={{ color: '#ff9f0a' }}>M: {formatINR(group.mohitTotal, false)}</Text>
                            {'  •  '}
                            <Text style={{ color: '#0a84ff' }}>A: {formatINR(group.ankitaTotal, false)}</Text>
                          </Text>
                        </View>
                      </View>

                      <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
                        <Text style={[styles.categoryTotal, isOverBudget && { color: '#ff453a' }]}>
                          {formatINR(group.total, false)}
                        </Text>
                        {isOverBudget ? (
                          <View style={styles.overBudgetPill}>
                            <Text style={styles.overBudgetPillText}>OVER BUDGET</Text>
                          </View>
                        ) : budgetLimit > 0 ? (
                          <Text style={styles.budgetLimitSub}>
                            {pct.toFixed(0)}% of {formatINR(budgetLimit, false)}
                          </Text>
                        ) : (
                          <Text style={styles.budgetLimitSub}>
                            {group.transactions.length} {group.transactions.length === 1 ? 'item' : 'items'}
                          </Text>
                        )}
                      </View>
                    </View>

                    {/* Inline Budget Progress Bar */}
                    {budgetLimit > 0 && (
                      <View style={styles.inlineProgressBg} lightColor="#e5e5ea" darkColor="#262730">
                        <View
                          style={[
                            styles.inlineProgressFill,
                            {
                              width: `${Math.min(pct, 100)}%`,
                              backgroundColor: isOverBudget
                                ? '#ff453a'
                                : isNearBudget
                                ? '#ff9f0a'
                                : meta.color,
                            },
                          ]}
                        />
                      </View>
                    )}
                  </Pressable>

                  {!isCollapsed && (
                    <View
                      style={[styles.listWrapper, isOverBudget && styles.overBudgetGlow]}
                      lightColor="#ffffff"
                      darkColor="#16171d"
                    >
                      {group.transactions.map((item, index) => (
                        <React.Fragment key={item.id}>
                          {index !== 0 && (
                            <View
                              style={styles.transactionDivider}
                              lightColor="rgba(0,0,0,0.05)"
                              darkColor="rgba(255,255,255,0.05)"
                            />
                          )}
                          {renderTransaction(item)}
                        </React.Fragment>
                      ))}
                    </View>
                  )}
                </View>
              );
            })
          )}
        </View>
      </ScrollView>

      {/* QUICK ADD MANUAL EXPENSE MODAL */}
      <Modal
        visible={addModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setAddModalVisible(false)}
      >
        <View style={styles.modalOverlay} lightColor="rgba(0,0,0,0.5)" darkColor="rgba(0,0,0,0.75)">
          <View style={styles.modalContent} lightColor="#ffffff" darkColor="#16171d">
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader} lightColor="transparent" darkColor="transparent">
                <Text style={styles.modalTitle}>Add Expense</Text>
                <Pressable onPress={() => setAddModalVisible(false)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={22} color="#8e8e93" />
                </Pressable>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>Amount (₹)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    keyboardType="numeric"
                    placeholder="0.00"
                    placeholderTextColor="#8e8e93"
                    value={addAmount}
                    onChangeText={setAddAmount}
                  />
                </View>
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>Date (YYYY-MM-DD)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    placeholder="2026-12-05"
                    placeholderTextColor="#8e8e93"
                    value={addDate}
                    onChangeText={setAddDate}
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Merchant / Title</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 14 }]}
                placeholder="e.g. Zepto, Local Grocery, Auto"
                placeholderTextColor="#8e8e93"
                value={addMerchant}
                onChangeText={setAddMerchant}
              />

              <Text style={styles.fieldLabel}>Spent by</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {(['Mohit', 'Ankita'] as const).map((user) => (
                  <Pressable
                    key={user}
                    style={[styles.modalUserBtn, addUser === user && styles.modalUserBtnActive]}
                    onPress={() => setAddUser(user)}
                  >
                    <Text style={[styles.modalUserText, addUser === user && styles.modalUserTextActive]}>
                      {user}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Split Mode</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }} lightColor="transparent" darkColor="transparent">
                {(
                  [
                    { key: 'shared', label: '50/50 Shared' },
                    { key: 'personal', label: 'Personal' },
                    { key: 'custom', label: 'Custom %' },
                  ] as const
                ).map((opt) => (
                  <Pressable
                    key={opt.key}
                    style={[styles.splitBtn, addSplitType === opt.key && styles.splitBtnActive]}
                    onPress={() => setAddSplitType(opt.key)}
                  >
                    <Text style={[styles.splitBtnText, addSplitType === opt.key && styles.splitBtnTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {addSplitType === 'custom' && (
                <View style={{ marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>
                    Mohit's Share % (Ankita: {Math.max(0, 100 - (Number(addMohitPct) || 0))}%)
                  </Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    keyboardType="numeric"
                    value={addMohitPct}
                    onChangeText={setAddMohitPct}
                    placeholder="50"
                    placeholderTextColor="#8e8e93"
                  />
                </View>
              )}

              <Text style={styles.fieldLabel}>Category</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {CATEGORIES.map((cat) => (
                  <Pressable
                    key={cat}
                    style={[styles.modalCatBtn, addCategory === cat && styles.modalCatBtnActive]}
                    onPress={() => setAddCategory(cat)}
                  >
                    <Text style={[styles.modalCatText, addCategory === cat && styles.modalCatTextActive]}>
                      {cat}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Note (optional)</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 18 }]}
                placeholder="Add a note..."
                placeholderTextColor="#8e8e93"
                value={addComment}
                onChangeText={setAddComment}
              />

              <Pressable
                style={({ pressed }) => [
                  styles.modalSaveBtn,
                  { opacity: isSaving || pressed ? 0.8 : 1 },
                ]}
                onPress={handleAddManualExpense}
                disabled={isSaving}
              >
                <Text style={styles.modalSaveBtnText}>
                  {isSaving ? 'Saving...' : 'Add Expense'}
                </Text>
              </Pressable>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* FULL EDIT & DELETE EXPENSE MODAL */}
      <Modal
        visible={!!editingTransaction}
        transparent
        animationType="slide"
        onRequestClose={() => setEditingTransaction(null)}
      >
        <View style={styles.modalOverlay} lightColor="rgba(0,0,0,0.5)" darkColor="rgba(0,0,0,0.75)">
          <View style={styles.modalContent} lightColor="#ffffff" darkColor="#16171d">
            <ScrollView showsVerticalScrollIndicator={false}>
              <View style={styles.modalHeader} lightColor="transparent" darkColor="transparent">
                <Text style={styles.modalTitle}>Edit Expense</Text>
                <Pressable onPress={() => setEditingTransaction(null)} style={{ padding: 4 }}>
                  <Ionicons name="close" size={22} color="#8e8e93" />
                </Pressable>
              </View>

              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>Amount (₹)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    keyboardType="numeric"
                    value={editAmount}
                    onChangeText={setEditAmount}
                  />
                </View>
                <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>Date (YYYY-MM-DD)</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    value={editDate}
                    onChangeText={setEditDate}
                  />
                </View>
              </View>

              <Text style={styles.fieldLabel}>Merchant</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 14 }]}
                value={editMerchant}
                onChangeText={setEditMerchant}
              />

              <Text style={styles.fieldLabel}>Category</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {CATEGORIES.map((cat) => (
                  <Pressable
                    key={cat}
                    style={[styles.modalCatBtn, selectedCat === cat && styles.modalCatBtnActive]}
                    onPress={() => setSelectedCat(cat)}
                  >
                    <Text style={[styles.modalCatText, selectedCat === cat && styles.modalCatTextActive]}>
                      {cat}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Spent by</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {(['Mohit', 'Ankita'] as const).map((user) => (
                  <Pressable
                    key={user}
                    style={[styles.modalUserBtn, selectedUser === user && styles.modalUserBtnActive]}
                    onPress={() => setSelectedUser(user)}
                  >
                    <Text style={[styles.modalUserText, selectedUser === user && styles.modalUserTextActive]}>
                      {user}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Split Mode</Text>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }} lightColor="transparent" darkColor="transparent">
                {(
                  [
                    { key: 'shared', label: '50/50 Shared' },
                    { key: 'personal', label: 'Personal' },
                    { key: 'custom', label: 'Custom %' },
                  ] as const
                ).map((opt) => (
                  <Pressable
                    key={opt.key}
                    style={[styles.splitBtn, editSplitType === opt.key && styles.splitBtnActive]}
                    onPress={() => setEditSplitType(opt.key)}
                  >
                    <Text style={[styles.splitBtnText, editSplitType === opt.key && styles.splitBtnTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              {editSplitType === 'custom' && (
                <View style={{ marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>
                    Mohit's Share % (Ankita: {Math.max(0, 100 - (Number(editMohitPct) || 0))}%)
                  </Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    keyboardType="numeric"
                    value={editMohitPct}
                    onChangeText={setEditMohitPct}
                  />
                </View>
              )}

              <Text style={styles.fieldLabel}>Note / Comment</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 18 }]}
                placeholder="Add note/comment (optional)..."
                placeholderTextColor="#8e8e93"
                value={commentText}
                onChangeText={setCommentText}
              />

              <View style={{ flexDirection: 'row', gap: 10 }} lightColor="transparent" darkColor="transparent">
                <Pressable style={styles.modalDeleteBtn} onPress={handleDeleteTransaction}>
                  <Ionicons name="trash-outline" size={18} color="#ff453a" />
                </Pressable>
                <Pressable style={[styles.modalSaveBtn, { flex: 1 }]} onPress={handleUpdateTransaction}>
                  <Text style={styles.modalSaveBtnText}>Save Changes</Text>
                </Pressable>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* SETTLE UP MODAL WITH CLEAN SETTLEMENT LEDGER */}
      <Modal
        visible={settleModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setSettleModalVisible(false)}
      >
        <View style={styles.modalOverlay} lightColor="rgba(0,0,0,0.5)" darkColor="rgba(0,0,0,0.75)">
          <View style={styles.modalContent} lightColor="#ffffff" darkColor="#16171d">
            <View style={styles.modalHeader} lightColor="transparent" darkColor="transparent">
              <Text style={styles.modalTitle}>Settle Up Balance</Text>
              <Pressable onPress={() => setSettleModalVisible(false)} style={{ padding: 4 }}>
                <Ionicons name="close" size={22} color="#8e8e93" />
              </Pressable>
            </View>

            <Text style={{ fontSize: 15, marginBottom: 14, lineHeight: 22, color: Colors[colorScheme].text }}>
              {netBalance > 0 ? (
                <Text>
                  <Text style={{ fontWeight: '700', color: '#0a84ff' }}>Ankita</Text> needs to transfer{' '}
                  <Text style={{ fontWeight: '800', color: '#34c759' }}>{formatINR(Math.abs(netBalance))}</Text> to{' '}
                  <Text style={{ fontWeight: '700', color: '#ff9f0a' }}>Mohit</Text>.
                </Text>
              ) : (
                <Text>
                  <Text style={{ fontWeight: '700', color: '#ff9f0a' }}>Mohit</Text> needs to transfer{' '}
                  <Text style={{ fontWeight: '800', color: '#34c759' }}>{formatINR(Math.abs(netBalance))}</Text> to{' '}
                  <Text style={{ fontWeight: '700', color: '#0a84ff' }}>Ankita</Text>.
                </Text>
              )}
            </Text>

            <View style={styles.settleInfoBox} lightColor="rgba(0,0,0,0.03)" darkColor="rgba(255,255,255,0.04)">
              <Text style={{ fontSize: 12, lineHeight: 18, color: '#8e8e93' }}>
                Recording a settlement clears the owed balance without inflating your monthly spend, budgets, or Insights charts.
              </Text>
            </View>

            {settlements.length > 0 && (
              <View style={{ marginBottom: 16 }} lightColor="transparent" darkColor="transparent">
                <Text style={styles.fieldLabel}>Recorded This Month</Text>
                {settlements.map((s) => (
                  <View key={s.id} style={styles.settlementHistoryRow} lightColor="transparent" darkColor="transparent">
                    <Text style={{ fontSize: 13, color: Colors[colorScheme].text }}>{s.merchant}</Text>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#34c759' }}>
                      {formatINR(s.amount, false)}
                    </Text>
                  </View>
                ))}
              </View>
            )}

            <Pressable
              style={({ pressed }) => [
                styles.modalSaveBtn,
                { backgroundColor: '#34c759', opacity: pressed ? 0.85 : 1 },
              ]}
              onPress={handleConfirmSettlement}
            >
              <Text style={styles.modalSaveBtnText}>Confirm Settlement</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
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
    paddingBottom: 110,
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
  title: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  titleHighlight: {
    color: '#ff9f0a',
  },
  statusBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 12,
  },
  statusDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
  },
  statusText: {
    fontSize: 11,
    fontWeight: '700',
  },
  quickActionBar: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  headerPillBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.14)',
  },
  headerPillText: {
    fontSize: 13,
    fontWeight: '700',
  },
  monthSelectorRow: {
    alignItems: 'center',
    marginBottom: 16,
  },
  quickAddBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    backgroundColor: '#0a84ff',
    paddingVertical: 9,
    borderRadius: 12,
  },
  quickAddText: {
    color: '#fff',
    fontSize: 13,
    fontWeight: '700',
  },
  monthSelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.12)',
  },
  monthArrowBtn: {
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  monthText: {
    fontSize: 15,
    fontWeight: '600',
    minWidth: 130,
    textAlign: 'center',
  },
  alertBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: 14,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(255,159,10,0.25)',
  },
  alertText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: '#ff9f0a',
  },
  summaryCard: {
    borderRadius: 24,
    padding: 20,
    alignItems: 'center',
    marginBottom: 22,
    borderWidth: 1,
    shadowColor: '#0a84ff',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.1,
    shadowRadius: 20,
    elevation: 8,
  },
  cardLabel: {
    fontSize: 11,
    color: '#8e8e93',
    fontWeight: '700',
    letterSpacing: 1.1,
    marginBottom: 6,
  },
  totalAmount: {
    fontSize: 36,
    fontWeight: '800',
    letterSpacing: -1,
    fontVariant: ['tabular-nums'],
    marginBottom: 10,
  },
  metricPillsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 8,
  },
  metricPill: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
  },
  metricPillText: {
    fontSize: 12,
    fontWeight: '700',
  },
  metricPillNeutral: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 10,
    backgroundColor: 'rgba(150,150,150,0.1)',
  },
  metricPillNeutralText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#9a9aa4',
  },
  divider: {
    height: 1,
    width: '100%',
    marginVertical: 16,
  },
  userBreakdown: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    width: '100%',
    marginBottom: 12,
  },
  userPillRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  userFilterTap: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  catListBar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  activeFilterTag: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 8,
  },
  activeFilterTagText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#0a84ff',
  },
  userDotBadge: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
  },
  userDotText: {
    color: '#fff',
    fontWeight: '800',
    fontSize: 14,
  },
  userNameSmall: {
    fontSize: 12,
    color: '#8e8e93',
    fontWeight: '600',
  },
  userTotal: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  ratioBarContainer: {
    width: '100%',
    marginBottom: 14,
  },
  ratioBarBackground: {
    height: 7,
    borderRadius: 4,
    width: '100%',
    flexDirection: 'row',
    overflow: 'hidden',
    marginBottom: 6,
  },
  mohitRatioFill: {
    height: '100%',
    backgroundColor: '#ff9f0a',
  },
  ankitaRatioFill: {
    height: '100%',
    backgroundColor: '#0a84ff',
  },
  ratioBarLabels: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  ratioLabel: {
    fontSize: 11,
    fontWeight: '700',
  },
  settleContainer: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(150,150,150,0.08)',
  },
  settleText: {
    fontSize: 13,
    fontWeight: '500',
  },
  settleAmount: {
    fontWeight: '800',
    color: '#34c759',
  },
  settleBtn: {
    backgroundColor: 'rgba(52, 199, 89, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(52, 199, 89, 0.45)',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
  },
  settleBtnText: {
    color: '#34c759',
    fontSize: 12,
    fontWeight: '700',
  },
  upcomingSection: {
    marginBottom: 22,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
    paddingHorizontal: 4,
  },
  sectionHeading: {
    fontSize: 16,
    fontWeight: '700',
  },
  sectionLink: {
    fontSize: 13,
    fontWeight: '600',
    color: '#0a84ff',
  },
  upcomingCard: {
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 16,
    minWidth: 160,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
    gap: 6,
  },
  miniIconBadge: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  upcomingMerchant: {
    fontSize: 13,
    fontWeight: '700',
    maxWidth: 115,
  },
  upcomingMeta: {
    fontSize: 12,
    color: '#8e8e93',
    fontWeight: '600',
  },
  pendingSection: {
    marginBottom: 22,
  },
  pendingSectionTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: '#ff9f0a',
    marginBottom: 10,
    marginLeft: 4,
  },
  cardWrapper: {
    borderRadius: 20,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 159, 10, 0.2)',
  },
  pendingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  pendingAmount: {
    fontSize: 15,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  pendingApproveBtn: {
    backgroundColor: 'rgba(52, 199, 89, 0.16)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  pendingApproveBtnText: {
    color: '#34c759',
    fontSize: 12,
    fontWeight: '700',
  },
  pendingEditBtn: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 8,
  },
  pendingEditBtnText: {
    color: '#0a84ff',
    fontSize: 12,
    fontWeight: '700',
  },
  listSection: {
    marginBottom: 16,
  },
  categoryHeaderCard: {
    borderRadius: 18,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
    marginBottom: 8,
  },
  overBudgetHeaderBorder: {
    borderColor: 'rgba(255, 69, 58, 0.5)',
  },
  categoryTopRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  categoryLeftGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    flex: 1,
  },
  catIconBadge: {
    width: 40,
    height: 40,
    borderRadius: 13,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  categorySubTitle: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
    fontWeight: '500',
  },
  categoryTotal: {
    fontSize: 16,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  budgetLimitSub: {
    fontSize: 11,
    color: '#8e8e93',
    marginTop: 2,
    fontWeight: '600',
  },
  overBudgetPill: {
    backgroundColor: 'rgba(255, 69, 58, 0.16)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 6,
    marginTop: 3,
  },
  overBudgetPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#ff453a',
  },
  inlineProgressBg: {
    height: 5,
    borderRadius: 3,
    width: '100%',
    overflow: 'hidden',
    marginTop: 12,
  },
  inlineProgressFill: {
    height: '100%',
    borderRadius: 3,
  },
  listWrapper: {
    borderRadius: 18,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.08)',
  },
  overBudgetGlow: {
    borderColor: 'rgba(255, 69, 58, 0.35)',
  },
  transactionDivider: {
    height: 1,
  },
  transactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
  },
  transactionLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
    flex: 1,
    marginRight: 10,
  },
  avatarCircle: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
  },
  avatarText: {
    fontWeight: '800',
    fontSize: 13,
  },
  transactionMerchant: {
    fontSize: 14,
    fontWeight: '600',
    flexShrink: 1,
  },
  splitTag: {
    backgroundColor: 'rgba(150,150,150,0.14)',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 6,
  },
  splitTagText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#9a9aa4',
  },
  transactionDate: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
  },
  commentText: {
    fontSize: 12,
    color: '#8e8e93',
    fontStyle: 'italic',
    marginTop: 2,
  },
  transactionRight: {
    alignItems: 'flex-end',
  },
  transactionAmount: {
    fontSize: 14,
    fontWeight: '700',
    fontVariant: ['tabular-nums'],
  },
  transactionSpender: {
    fontSize: 11,
    fontWeight: '600',
    marginTop: 2,
  },
  emptyCard: {
    borderRadius: 22,
    padding: 32,
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
  },
  emptySubtext: {
    fontSize: 13,
    color: '#8e8e93',
    textAlign: 'center',
    lineHeight: 19,
  },
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 20,
    width: 54,
    height: 54,
    borderRadius: 27,
    backgroundColor: '#0a84ff',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#0a84ff',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.4,
    shadowRadius: 12,
    elevation: 10,
  },
  skeletonBarLg: {
    width: '60%',
    height: 36,
    borderRadius: 10,
    backgroundColor: 'rgba(150,150,150,0.14)',
    marginBottom: 14,
  },
  skeletonBarMd: {
    width: '85%',
    height: 16,
    borderRadius: 8,
    backgroundColor: 'rgba(150,150,150,0.1)',
    marginBottom: 10,
  },
  skeletonBarSm: {
    width: '45%',
    height: 12,
    borderRadius: 6,
    backgroundColor: 'rgba(150,150,150,0.08)',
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
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: -0.4,
  },
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#8e8e93',
    marginBottom: 6,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  modalInput: {
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.16)',
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    backgroundColor: 'rgba(150,150,150,0.06)',
  },
  modalCatBtn: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(150,150,150,0.1)',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  modalCatBtnActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
    borderColor: '#0a84ff',
  },
  modalCatText: {
    color: '#8e8e93',
    fontWeight: '600',
    fontSize: 12,
  },
  modalCatTextActive: {
    color: '#0a84ff',
  },
  modalUserBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: 'rgba(150,150,150,0.1)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  modalUserBtnActive: {
    borderColor: '#0a84ff',
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
  },
  modalUserText: {
    color: '#8e8e93',
    fontWeight: '700',
    fontSize: 13,
  },
  modalUserTextActive: {
    color: '#0a84ff',
  },
  splitBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 11,
    backgroundColor: 'rgba(150,150,150,0.1)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  splitBtnActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
    borderColor: '#0a84ff',
  },
  splitBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  splitBtnTextActive: {
    color: '#0a84ff',
    fontWeight: '700',
  },
  modalSaveBtn: {
    paddingVertical: 14,
    borderRadius: 14,
    backgroundColor: '#0a84ff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalSaveBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 15,
  },
  modalDeleteBtn: {
    width: 50,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 69, 58, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(255, 69, 58, 0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  settleInfoBox: {
    padding: 12,
    borderRadius: 12,
    marginBottom: 16,
  },
  settlementHistoryRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(150,150,150,0.08)',
  },
});
