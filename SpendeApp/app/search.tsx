import React, { useState, useEffect, useCallback } from 'react';
import {
  StyleSheet,
  TextInput,
  FlatList,
  Modal,
  Pressable,
  ScrollView,
  Platform,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';

import { Text, View } from '@/components/Themed';
import { supabase } from '@/lib/supabase';
import Colors from '@/constants/Colors';
import { useColorScheme } from '@/components/useColorScheme';
import { useToast } from '@/components/Toast';
import { updateExpenseResilient } from '@/lib/expenses';
import { saveMerchantRule } from '@/lib/merchantRules';
import {
  CATEGORIES,
  getCategoryMeta,
  formatINR,
  isSettlementRow,
  SplitType,
} from '@/constants/categories';

export default function SearchScreen() {
  const router = useRouter();
  const { showToast, confirm } = useToast();
  const colorScheme = useColorScheme() ?? 'dark';
  const isDark = colorScheme === 'dark';

  const [query, setQuery] = useState('');
  const [spenderFilter, setSpenderFilter] = useState<'All' | 'Mohit' | 'Ankita'>('All');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [results, setResults] = useState<any[]>([]);

  // Full Edit Modal State
  const [editingTransaction, setEditingTransaction] = useState<any>(null);
  const [editMerchant, setEditMerchant] = useState('');
  const [editAmount, setEditAmount] = useState('');
  const [selectedCat, setSelectedCat] = useState<string>('Misc');
  const [selectedUser, setSelectedUser] = useState<'Mohit' | 'Ankita'>('Mohit');
  const [editSplitType, setEditSplitType] = useState<SplitType>('shared');
  const [commentText, setCommentText] = useState('');

  const searchTransactions = useCallback(async () => {
    const trimmed = query.trim();
    const hasFilter = trimmed.length > 0 || spenderFilter !== 'All' || categoryFilter !== 'All';
    if (!hasFilter) {
      setResults([]);
      return;
    }

    let req = supabase
      .from('expenses')
      .select('*')
      .eq('status', 'approved')
      .order('created_at', { ascending: false })
      .limit(100);

    if (trimmed.length > 0) {
      req = req.or(`merchant.ilike.%${trimmed}%,category.ilike.%${trimmed}%,comment.ilike.%${trimmed}%`);
    }
    if (spenderFilter !== 'All') {
      req = req.eq('user_id', spenderFilter.toLowerCase());
    }
    if (categoryFilter !== 'All') {
      req = req.eq('category', categoryFilter);
    }

    const { data } = await req;
    if (data) {
      setResults(data.filter((d) => !isSettlementRow(d)));
    }
  }, [query, spenderFilter, categoryFilter]);

  useEffect(() => {
    const t = setTimeout(() => {
      searchTransactions();
    }, 180);
    return () => clearTimeout(t);
  }, [searchTransactions]);

  const openEdit = (item: any) => {
    setEditingTransaction(item);
    setEditMerchant(item.merchant || '');
    setEditAmount(String(item.amount || ''));
    setSelectedCat(item.category || 'Misc');
    setSelectedUser(item.user_id === 'mohit' ? 'Mohit' : 'Ankita');
    setEditSplitType((item.split_type as SplitType) || 'shared');
    setCommentText(item.comment || '');
  };

  const handleUpdateTransaction = async () => {
    if (!editingTransaction) return;
    const amt = Number(editAmount);
    if (isNaN(amt) || amt <= 0) {
      showToast('Enter a valid amount', 'error');
      return;
    }
    const dbUserId = selectedUser === 'Mohit' ? 'mohit' : 'ankita';
    const txId = editingTransaction.id;
    setEditingTransaction(null);

    const { error } = await updateExpenseResilient(txId, {
      merchant: editMerchant.trim() || editingTransaction.merchant,
      amount: amt,
      category: selectedCat,
      user_id: dbUserId,
      comment: commentText.trim(),
      split_type: editSplitType,
    });

    if (error) {
      showToast('Failed to update: ' + error.message, 'error');
    } else {
      await saveMerchantRule(editMerchant.trim(), selectedCat);
      showToast(`Updated ${editMerchant.trim()}`, 'success');
      searchTransactions();
    }
  };

  const handleDeleteTransaction = () => {
    if (!editingTransaction) return;
    const tx = editingTransaction;
    confirm({
      title: 'Delete Transaction',
      message: `Remove "${tx.merchant}" (${formatINR(Number(tx.amount))})?`,
      confirmLabel: 'Delete',
      destructive: true,
      onConfirm: async () => {
        setEditingTransaction(null);
        const { error } = await supabase.from('expenses').delete().eq('id', tx.id);
        if (!error) {
          showToast('Transaction deleted', 'info');
          searchTransactions();
        } else {
          showToast('Failed to delete', 'error');
        }
      },
    });
  };

  const filteredTotal = results.reduce((sum, r) => sum + Number(r.amount || 0), 0);

  const renderItem = ({ item }: { item: any }) => {
    const meta = getCategoryMeta(item.category);
    const isMohit = item.user_id === 'mohit';
    return (
      <Pressable
        onPress={() => openEdit(item)}
        style={({ pressed }) => [styles.transactionRow, { opacity: pressed ? 0.7 : 1 }]}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 11, flex: 1, marginRight: 10 }} lightColor="transparent" darkColor="transparent">
          <View style={[styles.catBadge, { backgroundColor: meta.bg }]}>
            <Ionicons name={meta.icon} size={17} color={meta.color} />
          </View>
          <View style={{ flex: 1 }} lightColor="transparent" darkColor="transparent">
            <Text style={styles.merchant} numberOfLines={1}>
              {item.merchant}
            </Text>
            <Text style={styles.category} numberOfLines={1}>
              {item.category} • {new Date(item.created_at).toLocaleDateString()}
              {item.comment ? ` • "${item.comment}"` : ''}
            </Text>
          </View>
        </View>
        <View style={{ alignItems: 'flex-end' }} lightColor="transparent" darkColor="transparent">
          <Text style={styles.amount}>{formatINR(Number(item.amount))}</Text>
          <Text style={{ fontSize: 11, fontWeight: '600', color: isMohit ? '#ff9f0a' : '#0a84ff', marginTop: 2 }}>
            {isMohit ? 'Mohit' : 'Ankita'}
          </Text>
        </View>
      </Pressable>
    );
  };

  return (
    <View style={styles.container} lightColor="#f8f9fa" darkColor="#0c0d12">
      {/* Custom Back Header */}
      <View style={styles.backHeader} lightColor="#ffffff" darkColor="#111218">
        <View style={styles.headerInner} lightColor="transparent" darkColor="transparent">
          <Pressable
            onPress={() => router.back()}
            style={({ pressed }) => [styles.backBtn, { opacity: pressed ? 0.6 : 1 }]}
          >
            <Ionicons name="chevron-back" size={20} color="#0a84ff" />
            <Text style={styles.backText}>Back</Text>
          </Pressable>
          <Text style={styles.headerTitle}>Search</Text>
          <View style={{ width: 64 }} lightColor="transparent" darkColor="transparent" />
        </View>
      </View>

      <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
        {/* Search Bar */}
        <View
          style={[
            styles.searchBarContainer,
            { backgroundColor: isDark ? '#16171d' : '#ffffff' },
          ]}
        >
          <Ionicons name="search-outline" size={18} color="#8e8e93" />
          <TextInput
            style={[styles.searchInput, { color: Colors[colorScheme].text }]}
            placeholder="Search merchants, categories, or notes..."
            placeholderTextColor="#8e8e93"
            value={query}
            onChangeText={setQuery}
            autoFocus
          />
          {query.length > 0 && (
            <Pressable onPress={() => setQuery('')}>
              <Ionicons name="close-circle" size={18} color="#8e8e93" />
            </Pressable>
          )}
        </View>

        {/* Spender Filter Chips */}
        <View style={styles.spenderRow} lightColor="transparent" darkColor="transparent">
          {(['All', 'Mohit', 'Ankita'] as const).map((sp) => (
            <Pressable
              key={sp}
              onPress={() => setSpenderFilter(sp)}
              style={[styles.filterChip, spenderFilter === sp && styles.filterChipActive]}
            >
              <Text style={[styles.filterChipText, spenderFilter === sp && styles.filterChipTextActive]}>
                {sp}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Category Filter Pills */}
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.catFilterScroll}>
          {['All', ...CATEGORIES].map((cat) => (
            <Pressable
              key={cat}
              onPress={() => setCategoryFilter(cat)}
              style={[styles.catChip, categoryFilter === cat && styles.catChipActive]}
            >
              <Text style={[styles.catChipText, categoryFilter === cat && styles.catChipTextActive]}>
                {cat}
              </Text>
            </Pressable>
          ))}
        </ScrollView>

        {/* Filtered Results Summary Banner */}
        {results.length > 0 && (
          <View style={styles.summaryBanner} lightColor="rgba(0,122,255,0.08)" darkColor="rgba(10,132,255,0.12)">
            <Text style={styles.summaryBannerText}>
              {results.length} {results.length === 1 ? 'result' : 'results'}
            </Text>
            <Text style={styles.summaryBannerTotal}>{formatINR(filteredTotal)}</Text>
          </View>
        )}
      </View>

      <FlatList
        data={results}
        keyExtractor={(item: any) => item.id}
        renderItem={({ item }) => (
          <View style={styles.centeredContainer} lightColor="transparent" darkColor="transparent">
            {renderItem({ item })}
          </View>
        )}
        contentContainerStyle={styles.listContainer}
        ListEmptyComponent={
          query.length > 0 || spenderFilter !== 'All' || categoryFilter !== 'All' ? (
            <Text style={styles.emptyText}>No matching transactions found.</Text>
          ) : (
            <Text style={styles.emptyText}>Type a merchant, note, or pick a filter above.</Text>
          )
        }
      />

      {/* Full Edit & Delete Modal */}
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
                <View style={{ flex: 1.5 }} lightColor="transparent" darkColor="transparent">
                  <Text style={styles.fieldLabel}>Merchant</Text>
                  <TextInput
                    style={[styles.modalInput, { color: Colors[colorScheme].text }]}
                    value={editMerchant}
                    onChangeText={setEditMerchant}
                  />
                </View>
              </View>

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
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 14 }} lightColor="transparent" darkColor="transparent">
                {(
                  [
                    { key: 'shared', label: '50/50 Shared' },
                    { key: 'personal', label: 'Personal' },
                  ] as const
                ).map((opt) => (
                  <Pressable
                    key={opt.key}
                    style={[styles.modalUserBtn, editSplitType === opt.key && styles.modalUserBtnActive]}
                    onPress={() => setEditSplitType(opt.key)}
                  >
                    <Text style={[styles.modalUserText, editSplitType === opt.key && styles.modalUserTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                ))}
              </View>

              <Text style={styles.fieldLabel}>Note / Comment</Text>
              <TextInput
                style={[styles.modalInput, { color: Colors[colorScheme].text, marginBottom: 18 }]}
                placeholder="Add note/comment..."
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
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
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
    gap: 2,
    width: 64,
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
  centeredContainer: {
    width: '100%',
    maxWidth: 720,
    alignSelf: 'center',
    paddingHorizontal: 16,
  },
  searchBarContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 11,
    marginTop: 14,
    marginBottom: 12,
    borderRadius: 16,
    gap: 8,
    borderWidth: 1,
    borderColor: 'rgba(150,150,150,0.14)',
  },
  searchInput: {
    flex: 1,
    fontSize: 14,
    fontWeight: '500',
  },
  spenderRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 10,
  },
  filterChip: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(150,150,150,0.1)',
  },
  filterChipActive: {
    backgroundColor: '#0a84ff',
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  filterChipTextActive: {
    color: '#fff',
    fontWeight: '700',
  },
  catFilterScroll: {
    marginBottom: 12,
  },
  catChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 12,
    backgroundColor: 'rgba(150,150,150,0.08)',
    marginRight: 8,
  },
  catChipActive: {
    backgroundColor: 'rgba(10,132,255,0.18)',
  },
  catChipText: {
    fontSize: 12,
    fontWeight: '600',
    color: '#8e8e93',
  },
  catChipTextActive: {
    color: '#0a84ff',
    fontWeight: '700',
  },
  summaryBanner: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    marginBottom: 8,
  },
  summaryBannerText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#0a84ff',
  },
  summaryBannerTotal: {
    fontSize: 14,
    fontWeight: '800',
    color: '#0a84ff',
    fontVariant: ['tabular-nums'],
  },
  listContainer: {
    paddingBottom: 40,
  },
  transactionRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(150,150,150,0.08)',
  },
  catBadge: {
    width: 36,
    height: 36,
    borderRadius: 11,
    alignItems: 'center',
    justifyContent: 'center',
  },
  merchant: {
    fontSize: 14,
    fontWeight: '700',
  },
  category: {
    fontSize: 12,
    color: '#8e8e93',
    marginTop: 2,
  },
  amount: {
    fontSize: 14,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  emptyText: {
    textAlign: 'center',
    color: '#8e8e93',
    marginTop: 44,
    fontSize: 14,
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
    maxHeight: '85%',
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
  fieldLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: '#8e8e93',
    textTransform: 'uppercase',
    marginBottom: 6,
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
});
