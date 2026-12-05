import React, { useEffect, useState } from 'react';
import { Tabs } from 'expo-router';
import { View, Text, StyleSheet, Platform } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';

import { useColorScheme } from '@/components/useColorScheme';
import { supabase } from '@/lib/supabase';

export default function TabLayout() {
  const colorScheme = useColorScheme() ?? 'dark';
  const [pendingCount, setPendingCount] = useState(0);

  const fetchPendingCount = async () => {
    try {
      const { count } = await supabase
        .from('expenses')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'pending');

      let draftCount = 0;
      try {
        const rawDrafts = await AsyncStorage.getItem('failed_sms_drafts');
        if (rawDrafts) {
          const parsed = JSON.parse(rawDrafts);
          if (Array.isArray(parsed)) draftCount = parsed.length;
        }
      } catch {}

      setPendingCount((count || 0) + draftCount);
    } catch {}
  };

  useEffect(() => {
    fetchPendingCount();
    const channel = supabase
      .channel('tab_pending_badge')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'expenses' }, () => {
        fetchPendingCount();
      })
      .subscribe();

    return () => {
      channel.unsubscribe();
    };
  }, []);

  const isDark = colorScheme === 'dark';

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#0a84ff',
        tabBarInactiveTintColor: isDark ? '#7d7f8c' : '#8e8e93',
        tabBarStyle: {
          position: 'absolute',
          bottom: 14,
          left: 16,
          right: 16,
          maxWidth: 520,
          alignSelf: 'center',
          marginHorizontal: Platform.OS === 'web' ? 'auto' : 0,
          backgroundColor: isDark ? 'rgba(20, 22, 30, 0.92)' : 'rgba(255, 255, 255, 0.94)',
          borderRadius: 24,
          borderTopWidth: 1,
          borderWidth: 1,
          borderColor: isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
          height: 70,
          paddingTop: 5,
          paddingBottom: 11,
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 10 },
          shadowOpacity: isDark ? 0.45 : 0.12,
          shadowRadius: 20,
          elevation: 16,
          ...(Platform.OS === 'web' ? ({ backdropFilter: 'blur(18px)' } as any) : {}),
        },
        tabBarLabelStyle: {
          fontSize: 11,
          fontWeight: '700',
          lineHeight: 16,
          paddingBottom: 2,
        },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{
          title: 'Dashboard',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.iconPill, focused && styles.iconPillActive]}>
              <Ionicons name={focused ? 'grid' : 'grid-outline'} size={20} color={color} />
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="inbox"
        options={{
          title: 'Inbox',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.iconPill, focused && styles.iconPillActive]}>
              <Ionicons name={focused ? 'mail' : 'mail-outline'} size={20} color={color} />
              {pendingCount > 0 && (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{pendingCount > 99 ? '99+' : pendingCount}</Text>
                </View>
              )}
            </View>
          ),
        }}
      />
      <Tabs.Screen
        name="insights"
        options={{
          title: 'Insights',
          tabBarIcon: ({ color, focused }) => (
            <View style={[styles.iconPill, focused && styles.iconPillActive]}>
              <Ionicons name={focused ? 'stats-chart' : 'stats-chart-outline'} size={20} color={color} />
            </View>
          ),
        }}
      />
    </Tabs>
  );
}

const styles = StyleSheet.create({
  iconPill: {
    position: 'relative',
    alignItems: 'center',
    justifyContent: 'center',
    width: 44,
    height: 28,
    borderRadius: 14,
  },
  iconPillActive: {
    backgroundColor: 'rgba(10, 132, 255, 0.16)',
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -4,
    minWidth: 18,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#ff453a',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 4,
    borderWidth: 1.5,
    borderColor: '#14161e',
  },
  badgeText: {
    color: '#fff',
    fontSize: 9,
    fontWeight: '800',
  },
});
