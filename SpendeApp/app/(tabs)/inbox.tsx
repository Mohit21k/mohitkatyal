import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  FlatList,
  Pressable,
  ScrollView,
  TextInput,
  ActivityIndicator,
  RefreshControl,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { Text, View } from '@/components/Themed';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useToast } from '@/components/Toast';
import { supabase } from '@/lib/supabase';
import { insertExpenseResilient, updateExpenseResilient } from '@/lib/expenses';
import { saveMerchantRule, lookupLocalMerchantCategory } from '@/lib/merchantRules';
import {
  CATEGORIES,
  getCategoryMeta,
  formatINR,
  SUPABASE_FUNCTIONS_URL,
  SplitType,
} from '@/constants/categories';

type PendingExpense = {
  id: string;
  amount: number;
  merchant: string;
  suggestedCategory: string;
  date: string;
  user: 'Mohit' | 'Ankita';
};

type DraftSMS = {
  id: string;
  rawText: string;
  spender: 'Mohit' | 'Ankita';
  timestamp: string;
};

function ExpenseCard({
  item,
  onApprove,
  onDiscard,
}: {
  item: PendingExpense;
  onApprove: (id: string, merchant: string, cat: string, comment: string, splitType: SplitType) => void;
  onDiscard: (id: string) => void;
}) {
  const [selectedCategory, setSelectedCategory] = useState(item.suggestedCategory || 'Misc');
  const [splitType, setSplitType] = useState<SplitType>('shared');
  const [commentText, setCommentText] = useState('');
  const colorScheme = useColorScheme() ?? 'dark';
  const meta = getCategoryMeta(selectedCategory);

  const displayCategories = (CATEGORIES as readonly string[]).includes(selectedCategory)
    ? [...CATEGORIES]
    : [selectedCategory, ...CATEGORIES];

  return (
    <View
      style={[
        styles.card,
        {
          borderLeftWidth: 3.5,
          borderLeftColor: meta.color,
          backgroundColor: colorScheme === 'dark' ? 'rgba(20, 22, 31, 0.82)' : 'rgba(255, 255, 255, 0.9)',
          ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(16px)' } as any) : {}),
        },
      ]}
    >
      <View style={styles.cardHeader} lightColor="transparent" darkColor="transparent">
        <View style={styles.merchantGroup} lightColor="transparent" darkColor="transparent">
          <View style={[styles.catBadge, { backgroundColor: meta.bg }]}>
            <Ionicons name={meta.icon} size={18} color={meta.color} />
          </View>
          <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
            <Text style={styles.merchant} numberOfLines={1}>
              {item.merchant}
            </Text>
            <Text style={styles.date}>
              {item.date} •{' '}
              <Text style={{ color: item.user === 'Mohit' ? '#ff9f0a' : '#0a84ff', fontWeight: '700' }}>
                {item.user}
              </Text>
            </Text>
          </View>
        </View>
        <Text style={styles.amount}>{formatINR(item.amount)}</Text>
      </View>

      {/* Split Mode Selector */}
      <View style={styles.splitRow} lightColor="transparent" darkColor="transparent">
        {(
          [
            { key: 'shared', label: '50/50 Shared' },
            { key: 'personal', label: 'Personal' },
          ] as const
        ).map((opt) => (
          <Pressable
            key={opt.key}
            onPress={() => setSplitType(opt.key)}
            style={[styles.splitPill, splitType === opt.key && styles.splitPillActive]}
          >
            <Text style={[styles.splitPillText, splitType === opt.key && styles.splitPillTextActive]}>
              {opt.label}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Category Selector */}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.categoryScroll}>
        {displayCategories.map((cat) => (
          <Pressable
            key={cat}
            onPress={() => setSelectedCategory(cat)}
            style={[styles.categoryPill, selectedCategory === cat && styles.categoryPillActive]}
          >
            <Text style={[styles.categoryPillText, selectedCategory === cat && styles.categoryPillTextActive]}>
              {cat}
            </Text>
          </Pressable>
        ))}
      </ScrollView>

      <TextInput
        style={[
          styles.commentInput,
          {
            color: Colors[colorScheme].text,
            borderColor: colorScheme === 'dark' ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
          },
        ]}
        placeholder="Add a note (optional)..."
        placeholderTextColor="#8e8e93"
        value={commentText}
        onChangeText={setCommentText}
      />

      <View style={styles.actions} lightColor="transparent" darkColor="transparent">
        <Pressable
          style={({ pressed }) => [styles.actionBtn, styles.discardBtn, { opacity: pressed ? 0.75 : 1 }]}
          onPress={() => onDiscard(item.id)}
        >
          <Ionicons name="close" size={16} color="#ff453a" />
          <Text style={[styles.actionText, { color: '#ff453a' }]}>Discard</Text>
        </Pressable>

        <Pressable
          style={({ pressed }) => [styles.actionBtn, styles.approveBtn, { opacity: pressed ? 0.8 : 1 }]}
          onPress={() => onApprove(item.id, item.merchant, selectedCategory, commentText, splitType)}
        >
          <Ionicons name="checkmark" size={16} color="#34c759" />
          <Text style={[styles.actionText, { color: '#34c759' }]}>Approve</Text>
        </Pressable>
      </View>
    </View>
  );
}

function DraftRow({
  draft,
  onRetry,
  onDiscard,
  onSaveManual,
  colorScheme,
}: {
  draft: DraftSMS;
  onRetry: (id: string, text: string, spender: 'Mohit' | 'Ankita') => void;
  onDiscard: (id: string) => void;
  onSaveManual: (
    id: string,
    text: string,
    spender: 'Mohit' | 'Ankita',
    amount: string,
    merchant: string,
    category: string
  ) => void;
  colorScheme: 'dark' | 'light';
}) {
  const [manualAmount, setManualAmount] = useState('');
  const [manualMerchant, setManualMerchant] = useState('');
  const [manualCategory, setManualCategory] = useState('Misc');
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    const rxAmt = /(?:Rs\.?|INR|Amt:?)\s*([\d,]+(?:\.\d{2})?)/i;
    const rxMer =
      /(?:spent\s+at|spent\s+on|paid\s+to|transfer\s+to|vpa\s+to|to)\s+([A-Za-z0-9\s*#&-]+?)(?=\s+on|\s+at|\s+using|\s+via|\s+date|\s+ref|\s+txn|\.|$)/i;

    const amtMatch = draft.rawText.match(rxAmt);
    const merMatch = draft.rawText.match(rxMer);

    if (amtMatch) setManualAmount(amtMatch[1].replace(/,/g, ''));
    if (merMatch) setManualMerchant(merMatch[1].trim());
  }, [draft.rawText]);

  return (
    <View style={styles.draftCard} lightColor="#ffffff" darkColor="#16171d">
      <Text style={styles.draftMeta}>
        {draft.spender} • Received {draft.timestamp}
      </Text>
      <Text style={styles.draftRawText} lightColor="#666" darkColor="#b8b8c2">
        "{draft.rawText}"
      </Text>

      {isEditing ? (
        <View style={{ marginTop: 10 }} lightColor="transparent" darkColor="transparent">
          <View style={{ flexDirection: 'row', gap: 10, marginBottom: 10 }} lightColor="transparent" darkColor="transparent">
            <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
              <Text style={styles.draftFormLabel}>Amount (₹)</Text>
              <TextInput
                style={[styles.draftInput, { color: Colors[colorScheme].text }]}
                keyboardType="numeric"
                value={manualAmount}
                onChangeText={setManualAmount}
                placeholder="0.00"
                placeholderTextColor="#8e8e93"
              />
            </View>
            <View style={{ flex: 2 }} lightColor="transparent" darkColor="transparent">
              <Text style={styles.draftFormLabel}>Merchant</Text>
              <TextInput
                style={[styles.draftInput, { color: Colors[colorScheme].text }]}
                value={manualMerchant}
                onChangeText={setManualMerchant}
                placeholder="Merchant Name"
                placeholderTextColor="#8e8e93"
              />
            </View>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 12 }}>
            {CATEGORIES.map((cat) => (
              <Pressable
                key={cat}
                onPress={() => setManualCategory(cat)}
                style={[styles.categoryPill, manualCategory === cat && styles.categoryPillActive]}
              >
                <Text style={[styles.categoryPillText, manualCategory === cat && styles.categoryPillTextActive]}>
                  {cat}
                </Text>
              </Pressable>
            ))}
          </ScrollView>

          <View style={{ flexDirection: 'row', gap: 8 }} lightColor="transparent" darkColor="transparent">
            <Pressable style={[styles.draftBtn, styles.draftCancelBtn]} onPress={() => setIsEditing(false)}>
              <Text style={{ color: '#8e8e93', fontWeight: '700', fontSize: 12 }}>Cancel</Text>
            </Pressable>
            <Pressable
              style={[styles.draftBtn, styles.approveBtn]}
              onPress={() =>
                onSaveManual(draft.id, draft.rawText, draft.spender, manualAmount, manualMerchant, manualCategory)
              }
            >
              <Text style={{ color: '#34c759', fontWeight: '700', fontSize: 12 }}>Save Entry</Text>
            </Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.draftActions} lightColor="transparent" darkColor="transparent">
          <Pressable style={[styles.draftBtn, styles.discardBtn]} onPress={() => onDiscard(draft.id)}>
            <Text style={{ color: '#ff453a', fontWeight: '700', fontSize: 12 }}>Discard</Text>
          </Pressable>
          <Pressable style={[styles.draftBtn, styles.draftManualBtn]} onPress={() => setIsEditing(true)}>
            <Text style={{ color: '#0a84ff', fontWeight: '700', fontSize: 12 }}>Manual</Text>
          </Pressable>
          <Pressable
            style={[styles.draftBtn, styles.approveBtn]}
            onPress={() => onRetry(draft.id, draft.rawText, draft.spender)}
          >
            <Text style={{ color: '#34c759', fontWeight: '700', fontSize: 12 }}>Retry AI</Text>
          </Pressable>
        </View>
      )}
    </View>
  );
}

export default function InboxScreen() {
  const { showToast, confirm } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [expenses, setExpenses] = useState<PendingExpense[]>([]);
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<DraftSMS[]>([]);
  const [filterMode, setFilterMode] = useState<'All' | 'Mohit' | 'Ankita'>('All');
  const [isExpanded, setIsExpanded] = useState(false);
  const [smsText, setSmsText] = useState('');
  const [isParsing, setIsParsing] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [smsSpender, setSmsSpender] = useState<'Mohit' | 'Ankita'>('Mohit');

  useEffect(() => {
    if (filterMode !== 'All') setSmsSpender(filterMode);
  }, [filterMode]);

  const loadDrafts = async () => {
    try {
      const existing = await AsyncStorage.getItem('failed_sms_drafts');
      if (existing) setDrafts(JSON.parse(existing));
    } catch {}
  };

  const fetchExpenses = useCallback(async () => {
    try {
      const { data, error } = await supabase
        .from('expenses')
        .select('*')
        .eq('status', 'pending')
        .order('created_at', { ascending: false });

      if (error) throw error;

      if (data) {
        const formatted: PendingExpense[] = data.map((d) => ({
          id: d.id,
          amount: Number(d.amount),
          merchant: d.merchant || 'Unknown',
          suggestedCategory: d.category || 'Misc',
          date: new Date(d.created_at).toLocaleDateString([], {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          user: d.user_id === 'mohit' ? 'Mohit' : 'Ankita',
        }));
        setExpenses(formatted);
        await AsyncStorage.setItem('cached_pending_expenses', JSON.stringify(formatted));
      }
    } catch {
      const cached = await AsyncStorage.getItem('cached_pending_expenses');
      if (cached) setExpenses(JSON.parse(cached));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchExpenses();
    loadDrafts();

    const subscription = supabase
      .channel('expenses_channel')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        fetchExpenses();
      })
      .subscribe();

    return () => {
      subscription.unsubscribe();
    };
  }, [fetchExpenses]);

  const handleApprove = async (
    id: string,
    merchant: string,
    finalCategory: string,
    commentText: string,
    splitType: SplitType
  ) => {
    setExpenses((prev) => prev.filter((e) => e.id !== id));

    const { error } = await updateExpenseResilient(id, {
      status: 'approved',
      category: finalCategory,
      comment: commentText.trim(),
      split_type: splitType,
    });

    if (error) {
      fetchExpenses();
      showToast('Failed to approve: ' + error.message, 'error');
    } else {
      await saveMerchantRule(merchant, finalCategory);
      showToast(`Saved to ${finalCategory} • Rule remembered`, 'success');
    }
  };

  const handleBulkApprove = () => {
    const targets = displayedExpenses;
    if (targets.length === 0) return;

    confirm({
      title: `Approve ${targets.length} Expenses?`,
      message: `All ${targets.length} pending expenses will be approved with their suggested categories.`,
      confirmLabel: 'Approve All',
      onConfirm: async () => {
        const ids = targets.map((t) => t.id);
        setExpenses((prev) => prev.filter((e) => !ids.includes(e.id)));

        const { error } = await supabase
          .from('expenses')
          .update({ status: 'approved' })
          .in('id', ids);

        if (error) {
          fetchExpenses();
          showToast('Bulk approve failed', 'error');
        } else {
          showToast(`Approved ${targets.length} expenses`, 'success');
        }
      },
    });
  };

  const handleDiscard = async (id: string) => {
    setExpenses((prev) => prev.filter((e) => e.id !== id));
    const { error } = await supabase.from('expenses').update({ status: 'discarded' }).eq('id', id);
    if (error) {
      fetchExpenses();
      showToast('Failed to discard transaction', 'error');
    } else {
      showToast('Transaction discarded', 'info');
    }
  };

  const saveToDrafts = async (rawText: string, spender: 'Mohit' | 'Ankita') => {
    const newDraft: DraftSMS = {
      id: `${Date.now()}-${Math.random()}`,
      rawText,
      spender,
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    };
    const updated = [newDraft, ...drafts];
    setDrafts(updated);
    await AsyncStorage.setItem('failed_sms_drafts', JSON.stringify(updated));
  };

  const handleDiscardDraft = async (draftId: string) => {
    const updated = drafts.filter((d) => d.id !== draftId);
    setDrafts(updated);
    await AsyncStorage.setItem('failed_sms_drafts', JSON.stringify(updated));
  };

  const handleSaveDraftManually = async (
    draftId: string,
    rawText: string,
    spender: 'Mohit' | 'Ankita',
    amountStr: string,
    merchantStr: string,
    categoryStr: string
  ) => {
    const amount = Number(amountStr);
    if (isNaN(amount) || amount <= 0) {
      showToast('Enter a valid amount', 'error');
      return;
    }
    const merchant = merchantStr.trim() || 'Manual Entry';
    const category = categoryStr || 'Misc';

    const { error } = await insertExpenseResilient({
      amount,
      merchant,
      category,
      status: 'pending',
      user_id: spender.toLowerCase(),
      raw_sms: rawText,
      comment: 'Saved manually from offline draft',
      entry_type: 'expense',
    });

    if (error) {
      showToast('Failed to save: ' + error.message, 'error');
    } else {
      showToast('Added to pending queue', 'success');
      handleDiscardDraft(draftId);
      fetchExpenses();
    }
  };

  const handleRetryAIDraft = async (draftId: string, rawText: string, spender: 'Mohit' | 'Ankita') => {
    setIsParsing(true);
    try {
      const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/process-sms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY}`,
          apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '',
        },
        body: JSON.stringify({ smsBody: rawText, userId: spender.toLowerCase() }),
      });

      if (response.ok) {
        showToast('AI parsed and added to pending', 'success');
        handleDiscardDraft(draftId);
        fetchExpenses();
      } else {
        showToast('AI parse failed again. Try Manual entry.', 'error');
      }
    } catch {
      showToast('Network error. Unable to reach parser.', 'error');
    } finally {
      setIsParsing(false);
    }
  };

  const parseSMSRegex = (text: string) => {
    const amountRegex = /(?:Rs\.?|INR|Amt:?)\s*([\d,]+(?:\.\d{2})?)/i;
    const merchantRegex =
      /(?:spent\s+at|spent\s+on|paid\s+to|transfer\s+to|vpa\s+to|to)\s+([A-Za-z0-9\s*#&-]+?)(?=\s+on|\s+at|\s+using|\s+via|\s+date|\s+ref|\s+txn|\.|$)/i;
    const amtMatch = text.match(amountRegex);
    const merchantMatch = text.match(merchantRegex);
    return {
      amount: amtMatch ? Number(amtMatch[1].replace(/,/g, '')) : 0,
      merchant: merchantMatch ? merchantMatch[1].trim() : 'Unknown Merchant',
    };
  };

  const tryRegexFallback = async (pastedText: string, spender: 'Mohit' | 'Ankita') => {
    const backup = parseSMSRegex(pastedText);
    if (backup.amount > 0) {
      const learnedCat = (await lookupLocalMerchantCategory(backup.merchant)) || 'Misc';
      const { error } = await insertExpenseResilient({
        amount: backup.amount,
        merchant: backup.merchant,
        category: learnedCat,
        status: 'pending',
        user_id: spender.toLowerCase(),
        raw_sms: pastedText,
        comment: 'Parsed offline via backup regex',
        entry_type: 'expense',
      });
      if (!error) {
        showToast(`Backup parsed ${formatINR(backup.amount, false)} at ${backup.merchant}`, 'info');
        setSmsText('');
        setIsExpanded(false);
        fetchExpenses();
        return true;
      }
    }
    return false;
  };

  const handleParseSMS = async () => {
    if (!smsText.trim()) {
      showToast('Paste the SMS text first', 'error');
      return;
    }

    setIsParsing(true);
    const pastedText = smsText.trim();
    const spender = smsSpender;

    try {
      const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/process-sms`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY}`,
          apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '',
        },
        body: JSON.stringify({ smsBody: pastedText, userId: spender.toLowerCase() }),
      });

      if (response.ok) {
        const resData = await response.json().catch(() => ({}));
        if (resData?.skipped) {
          showToast('Ignored non-expense SMS (OTP/promo)', 'info');
        } else {
          showToast('SMS parsed and added to Inbox', 'success');
        }
        setSmsText('');
        setIsExpanded(false);
        fetchExpenses();
      } else {
        const saved = await tryRegexFallback(pastedText, spender);
        if (!saved) {
          showToast('AI parse failed. Saved to Offline Drafts.', 'error');
          saveToDrafts(pastedText, spender);
          setSmsText('');
          setIsExpanded(false);
        }
      }
    } catch {
      const saved = await tryRegexFallback(pastedText, spender);
      if (!saved) {
        showToast('Offline. Saved to Offline Drafts.', 'info');
        saveToDrafts(pastedText, spender);
        setSmsText('');
        setIsExpanded(false);
      }
    } finally {
      setIsParsing(false);
    }
  };

  const pickImage = async () => {
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      allowsEditing: true,
      base64: true,
      quality: 0.5,
    });

    if (!result.canceled && result.assets && result.assets[0].base64) {
      setIsScanning(true);
      try {
        const response = await fetch(`${SUPABASE_FUNCTIONS_URL}/process-receipt`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY}`,
            apikey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || '',
          },
          body: JSON.stringify({
            base64Image: result.assets[0].base64,
            userId: filterMode === 'All' ? 'mohit' : filterMode.toLowerCase(),
          }),
        });

        if (response.ok) {
          showToast('Receipt scanned and added to Inbox', 'success');
          fetchExpenses();
        } else {
          showToast('Failed to scan receipt', 'error');
        }
      } catch {
        showToast('Error connecting to receipt scanner', 'error');
      } finally {
        setIsScanning(false);
      }
    }
  };

  const displayedExpenses = expenses.filter((e) => filterMode === 'All' || e.user === filterMode);

  const ListHeader = (
    <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
      <View style={styles.topHeaderRow} lightColor="transparent" darkColor="transparent">
        <Text style={styles.screenTitle}>Inbox</Text>
        <Pressable
          style={({ pressed }) => [styles.scanHeaderBtn, { opacity: pressed || isScanning ? 0.7 : 1 }]}
          onPress={pickImage}
          disabled={isScanning}
        >
          {isScanning ? (
            <ActivityIndicator size="small" color="#fff" />
          ) : (
            <>
              <Ionicons name="camera-outline" size={16} color="#fff" />
              <Text style={styles.scanHeaderBtnText}>Scan Receipt</Text>
            </>
          )}
        </Pressable>
      </View>

      {/* Filter Segmented Control */}
      <View
        style={[styles.toggleContainer, { backgroundColor: isDark ? '#16171d' : '#ffffff' }]}
      >
        {(['All', 'Mohit', 'Ankita'] as const).map((mode) => (
          <Pressable
            key={mode}
            style={[styles.toggleBtn, filterMode === mode && styles.toggleBtnActive]}
            onPress={() => setFilterMode(mode)}
          >
            <Text style={[styles.toggleText, filterMode === mode && styles.toggleTextActive]}>
              {mode}
            </Text>
          </Pressable>
        ))}
      </View>

      {/* Paste Missed SMS Collapsible Card */}
      <View style={styles.smsCard} lightColor="#ffffff" darkColor="#16171d">
        <Pressable style={styles.smsHeader} onPress={() => setIsExpanded(!isExpanded)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }} lightColor="transparent" darkColor="transparent">
            <View style={styles.smsIconBadge}>
              <Ionicons name="chatbox-ellipses-outline" size={16} color="#0a84ff" />
            </View>
            <Text style={styles.smsTitle}>Paste Missed Bank SMS</Text>
          </View>
          <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={16} color="#8e8e93" />
        </Pressable>

        {isExpanded && (
          <View style={styles.smsBody} lightColor="transparent" darkColor="transparent">
            <TextInput
              style={[
                styles.smsInput,
                {
                  color: Colors[colorScheme].text,
                  borderColor: isDark ? 'rgba(255,255,255,0.1)' : 'rgba(0,0,0,0.1)',
                },
              ]}
              multiline
              numberOfLines={4}
              placeholder="Paste raw bank SMS text here..."
              placeholderTextColor="#8e8e93"
              value={smsText}
              onChangeText={setSmsText}
            />

            <View style={styles.spenderSelectRow} lightColor="transparent" darkColor="transparent">
              <Text style={styles.selectLabel}>Spent by:</Text>
              <View style={{ flexDirection: 'row', gap: 8 }} lightColor="transparent" darkColor="transparent">
                {(['Mohit', 'Ankita'] as const).map((spender) => (
                  <Pressable
                    key={spender}
                    onPress={() => setSmsSpender(spender)}
                    style={[styles.selectBtn, smsSpender === spender && styles.selectBtnActive]}
                  >
                    <Text style={[styles.selectBtnText, smsSpender === spender && styles.selectBtnTextActive]}>
                      {spender}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <Pressable style={styles.parseBtn} onPress={handleParseSMS} disabled={isParsing}>
              {isParsing ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <>
                  <Ionicons name="sparkles" size={16} color="#fff" />
                  <Text style={styles.parseBtnText}>AI Parse SMS</Text>
                </>
              )}
            </Pressable>
          </View>
        )}
      </View>

      {/* Offline Drafts Queue */}
      {drafts.length > 0 && (
        <View style={{ marginBottom: 16 }} lightColor="transparent" darkColor="transparent">
          <Text style={styles.draftsTitle}>Offline Drafts ({drafts.length})</Text>
          {drafts.map((draft) => (
            <DraftRow
              key={draft.id}
              draft={draft}
              onRetry={handleRetryAIDraft}
              onDiscard={handleDiscardDraft}
              onSaveManual={handleSaveDraftManually}
              colorScheme={colorScheme}
            />
          ))}
        </View>
      )}

      {/* Pending Count + Bulk Approve Row */}
      {displayedExpenses.length > 0 && (
        <View style={styles.pendingHeaderRow} lightColor="transparent" darkColor="transparent">
          <Text style={styles.pendingCountText}>{displayedExpenses.length} Pending</Text>
          <Pressable
            style={({ pressed }) => [styles.bulkApproveBtn, { opacity: pressed ? 0.8 : 1 }]}
            onPress={handleBulkApprove}
          >
            <Ionicons name="checkmark-done" size={15} color="#34c759" />
            <Text style={styles.bulkApproveText}>Approve All</Text>
          </Pressable>
        </View>
      )}
    </View>
  );

  return (
    <View style={styles.container} lightColor="transparent" darkColor="transparent">
      <FlatList
        data={displayedExpenses}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={ListHeader}
        renderItem={({ item }) => (
          <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
            <ExpenseCard item={item} onApprove={handleApprove} onDiscard={handleDiscard} />
          </View>
        )}
        contentContainerStyle={styles.listContainer}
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
        ListEmptyComponent={
          loading ? (
            <View style={[styles.centeredContainer, styles.emptyState]} lightColor="transparent" darkColor="transparent">
              <ActivityIndicator size="large" color="#0a84ff" />
              <Text style={styles.emptyStateText}>Loading pending expenses...</Text>
            </View>
          ) : (
            <View style={[styles.centeredContainer, styles.emptyState]} lightColor="transparent" darkColor="transparent">
              <View style={styles.emptyIconCircle}>
                <Ionicons name="checkmark-done-outline" size={32} color="#34c759" />
              </View>
              <Text style={styles.emptyStateTitle}>All caught up!</Text>
              <Text style={styles.emptyStateText}>
                No pending expenses for {filterMode}. Scan a receipt or paste a bank SMS above.
              </Text>
            </View>
          )
        }
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  listContainer: {
    paddingHorizontal: 16,
    paddingTop: Platform.OS === 'ios' ? 54 : 20,
    paddingBottom: 110,
  },
  centeredContainer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
  },
  topHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  screenTitle: {
    fontSize: 24,
    fontWeight: '800',
    letterSpacing: -0.6,
  },
  scanHeaderBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#0a84ff',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  scanHeaderBtnText: {
    color: '#fff',
    fontSize: 12,
    fontWeight: '700',
  },
  toggleContainer: {
    flexDirection: 'row',
    padding: 4,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.12)',
    marginBottom: 14,
  },
  toggleBtn: {
    flex: 1,
    paddingVertical: 9,
    borderRadius: 10,
    alignItems: 'center',
  },
  toggleBtnActive: {
    backgroundColor: '#0a84ff',
  },
  toggleText: {
    fontWeight: '600',
    fontSize: 13,
    color: '#8e8e93',
  },
  toggleTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  smsCard: {
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
  },
  smsHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  smsIconBadge: {
    width: 30,
    height: 30,
    borderRadius: 9,
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  smsTitle: {
    fontSize: 14,
    fontWeight: '700',
  },
  smsBody: {
    marginTop: 12,
  },
  smsInput: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    fontSize: 13,
    minHeight: 80,
    textAlignVertical: 'top',
    marginBottom: 12,
    backgroundColor: 'rgba(150,150,150,0.05)',
  },
  spenderSelectRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
  },
  selectLabel: {
    fontSize: 13,
    fontWeight: '600',
    color: '#8e8e93',
  },
  selectBtn: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: 'rgba(150,150,150,0.1)',
  },
  selectBtnActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.18)',
  },
  selectBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  selectBtnTextActive: {
    color: '#0a84ff',
    fontWeight: '700',
  },
  parseBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#0a84ff',
    paddingVertical: 11,
    borderRadius: 12,
  },
  parseBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },
  pendingHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 12,
    paddingHorizontal: 2,
  },
  pendingCountText: {
    fontSize: 17,
    fontWeight: '800',
  },
  bulkApproveBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(52, 199, 89, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(52, 199, 89, 0.35)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
  },
  bulkApproveText: {
    color: '#34c759',
    fontSize: 12,
    fontWeight: '700',
  },
  card: {
    borderRadius: 22,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.1)',
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 14,
  },
  merchantGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    flex: 1,
    marginRight: 10,
  },
  catBadge: {
    width: 38,
    height: 38,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  merchant: {
    fontSize: 16,
    fontWeight: '700',
  },
  date: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
  },
  amount: {
    fontSize: 18,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  splitRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 12,
  },
  splitPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: 'rgba(150,150,150,0.08)',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  splitPillActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
    borderColor: '#0a84ff',
  },
  splitPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  splitPillTextActive: {
    color: '#0a84ff',
    fontWeight: '700',
  },
  categoryScroll: {
    marginBottom: 12,
  },
  categoryPill: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: 'rgba(150,150,150,0.1)',
    marginRight: 8,
    borderWidth: 1,
    borderColor: 'transparent',
  },
  categoryPillActive: {
    backgroundColor: '#0a84ff',
    borderColor: '#0a84ff',
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  categoryPillTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  commentInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 13,
    marginBottom: 14,
    backgroundColor: 'rgba(150,150,150,0.05)',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
  },
  actionBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: 12,
  },
  discardBtn: {
    backgroundColor: 'rgba(255, 69, 58, 0.12)',
  },
  approveBtn: {
    backgroundColor: 'rgba(52, 199, 89, 0.14)',
  },
  actionText: {
    fontSize: 14,
    fontWeight: '700',
  },
  draftsTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: '#ff9f0a',
    marginBottom: 8,
  },
  draftCard: {
    borderRadius: 16,
    padding: 14,
    marginBottom: 10,
    borderWidth: 1,
    borderColor: 'rgba(255, 159, 10, 0.25)',
  },
  draftMeta: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e8e93',
    marginBottom: 4,
  },
  draftRawText: {
    fontSize: 13,
    fontStyle: 'italic',
    marginBottom: 10,
  },
  draftFormLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: '#8e8e93',
    marginBottom: 4,
  },
  draftInput: {
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.16)',
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 8,
    fontSize: 13,
    backgroundColor: 'rgba(150,150,150,0.05)',
  },
  draftActions: {
    flexDirection: 'row',
    gap: 8,
  },
  draftBtn: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    alignItems: 'center',
  },
  draftCancelBtn: {
    backgroundColor: 'rgba(150,150,150,0.12)',
  },
  draftManualBtn: {
    backgroundColor: 'rgba(10, 132, 255, 0.14)',
  },
  emptyState: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 54,
    gap: 10,
  },
  emptyIconCircle: {
    width: 60,
    height: 60,
    borderRadius: 30,
    backgroundColor: 'rgba(52, 199, 89, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  emptyStateTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  emptyStateText: {
    fontSize: 13,
    color: '#8e8e93',
    textAlign: 'center',
    maxWidth: 280,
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
});
