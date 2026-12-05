import React, { createContext, useContext, useState, useCallback, useRef } from 'react';
import { StyleSheet, Text, View, Animated, Pressable, Modal } from 'react-native';
import { Ionicons } from '@expo/vector-icons';

type ToastType = 'success' | 'error' | 'info';

type ToastMessage = {
  id: number;
  text: string;
  type: ToastType;
};

type ConfirmOptions = {
  title: string;
  message: string;
  confirmLabel?: string;
  destructive?: boolean;
  onConfirm: () => void | Promise<void>;
};

type ToastContextValue = {
  showToast: (text: string, type?: ToastType) => void;
  confirm: (options: ConfirmOptions) => void;
};

const ToastContext = createContext<ToastContextValue>({
  showToast: () => {},
  confirm: () => {},
});

export const useToast = () => useContext(ToastContext);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [confirmState, setConfirmState] = useState<ConfirmOptions | null>(null);
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(20)).current;
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = useCallback(
    (text: string, type: ToastType = 'success') => {
      if (timerRef.current) clearTimeout(timerRef.current);

      setToast({ id: Date.now(), text, type });
      opacity.setValue(0);
      translateY.setValue(18);

      Animated.parallel([
        Animated.timing(opacity, { toValue: 1, duration: 180, useNativeDriver: true }),
        Animated.timing(translateY, { toValue: 0, duration: 180, useNativeDriver: true }),
      ]).start();

      timerRef.current = setTimeout(() => {
        Animated.parallel([
          Animated.timing(opacity, { toValue: 0, duration: 220, useNativeDriver: true }),
          Animated.timing(translateY, { toValue: 14, duration: 220, useNativeDriver: true }),
        ]).start(() => setToast(null));
      }, 2800);
    },
    [opacity, translateY]
  );

  const confirm = useCallback((options: ConfirmOptions) => {
    setConfirmState(options);
  }, []);

  const iconName =
    toast?.type === 'error'
      ? 'alert-circle'
      : toast?.type === 'info'
      ? 'information-circle'
      : 'checkmark-circle';

  const accentColor =
    toast?.type === 'error' ? '#ff453a' : toast?.type === 'info' ? '#0a84ff' : '#34c759';

  return (
    <ToastContext.Provider value={{ showToast, confirm }}>
      {children}

      {toast && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.toastWrapper,
            { opacity, transform: [{ translateY }] },
          ]}
        >
          <View style={styles.toastPill}>
            <Ionicons name={iconName} size={18} color={accentColor} />
            <Text style={styles.toastText} numberOfLines={2}>
              {toast.text}
            </Text>
          </View>
        </Animated.View>
      )}

      <Modal
        visible={!!confirmState}
        transparent
        animationType="fade"
        onRequestClose={() => setConfirmState(null)}
      >
        <View style={styles.confirmOverlay}>
          <View style={styles.confirmCard}>
            <Text style={styles.confirmTitle}>{confirmState?.title}</Text>
            <Text style={styles.confirmMessage}>{confirmState?.message}</Text>
            <View style={styles.confirmActions}>
              <Pressable
                style={({ pressed }) => [
                  styles.confirmBtn,
                  styles.cancelBtn,
                  { opacity: pressed ? 0.7 : 1 },
                ]}
                onPress={() => setConfirmState(null)}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </Pressable>
              <Pressable
                style={({ pressed }) => [
                  styles.confirmBtn,
                  confirmState?.destructive ? styles.destructiveBtn : styles.primaryBtn,
                  { opacity: pressed ? 0.8 : 1 },
                ]}
                onPress={async () => {
                  const fn = confirmState?.onConfirm;
                  setConfirmState(null);
                  if (fn) await fn();
                }}
              >
                <Text style={styles.confirmBtnText}>
                  {confirmState?.confirmLabel || 'Confirm'}
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  toastWrapper: {
    position: 'absolute',
    bottom: 86,
    left: 16,
    right: 16,
    alignItems: 'center',
    zIndex: 9999,
  },
  toastPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#1c1d26',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.12)',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 16,
    maxWidth: 440,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.35,
    shadowRadius: 16,
    elevation: 12,
  },
  toastText: {
    color: '#f5f6fa',
    fontSize: 13,
    fontWeight: '600',
    flexShrink: 1,
  },
  confirmOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.65)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  confirmCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#16171d',
    borderRadius: 22,
    padding: 22,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  confirmTitle: {
    color: '#f5f6fa',
    fontSize: 18,
    fontWeight: '700',
    marginBottom: 8,
  },
  confirmMessage: {
    color: '#9a9aa4',
    fontSize: 14,
    lineHeight: 20,
    marginBottom: 20,
  },
  confirmActions: {
    flexDirection: 'row',
    gap: 10,
  },
  confirmBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    alignItems: 'center',
  },
  cancelBtn: {
    backgroundColor: 'rgba(255,255,255,0.08)',
  },
  cancelBtnText: {
    color: '#ccc',
    fontWeight: '600',
    fontSize: 14,
  },
  primaryBtn: {
    backgroundColor: '#0a84ff',
  },
  destructiveBtn: {
    backgroundColor: '#ff453a',
  },
  confirmBtnText: {
    color: '#fff',
    fontWeight: '700',
    fontSize: 14,
  },
});
