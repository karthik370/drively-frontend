import React, { useEffect, useMemo, useState } from 'react';
import { StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppDispatch, useAppSelector } from '../redux/store';
import { removeNotification } from '../redux/slices/notificationSlice';
import { routeNotificationData } from '../utils/notificationRouter';

const NotificationToast = () => {
  const dispatch = useAppDispatch();
  const insets = useSafeAreaInsets();
  const latest = useAppSelector((s) => s.notification.items[0] ?? null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!latest?.id || latest.persisted) {
      setVisible(false);
      return;
    }

    setVisible(true);
    const t = setTimeout(() => {
      setVisible(false);
    }, 3800);

    return () => clearTimeout(t);
  }, [latest?.id, latest?.persisted]);

  const theme = useMemo(() => {
    const type = String(latest?.type || '').toLowerCase();
    const kind = String(latest?.data?.kind || '').toLowerCase();
    if (type === 'error' || kind === 'admin_otp_failed' || kind === 'sos') {
      return { bg: '#fee2e2', fg: '#991b1b', icon: 'alert-circle' as const };
    }
    if (type === 'warning') return { bg: '#fef3c7', fg: '#92400e', icon: 'alert' as const };
    if (type === 'success') return { bg: '#dcfce7', fg: '#166534', icon: 'check-circle' as const };
    if (type === 'booking_request') return { bg: '#dbeafe', fg: '#1e40af', icon: 'car' as const };
    if (type === 'support_chat' || kind === 'support_chat') {
      return { bg: '#dbeafe', fg: '#1e40af', icon: 'headset' as const };
    }
    return { bg: '#e5e7eb', fg: '#111827', icon: 'information' as const };
  }, [latest?.type, latest?.data?.kind]);

  if (!latest || !visible) {
    return null;
  }

  const handleTap = () => {
    const payload: Record<string, any> = {
      ...(latest.data || {}),
      ...(latest.bookingId && !latest.data?.bookingId ? { bookingId: latest.bookingId } : {}),
      ...(latest.supportThreadUserId && !latest.data?.threadUserId
        ? { threadUserId: latest.supportThreadUserId }
        : {}),
      ...(latest.type === 'support_chat' && !latest.data?.kind ? { kind: 'support_chat' } : {}),
      ...(latest.type === 'booking_request' && !latest.data?.kind ? { kind: 'booking_request' } : {}),
    };
    setVisible(false);
    void routeNotificationData(payload);
  };

  return (
    <View style={[styles.wrap, { top: insets.top + 10 }]} pointerEvents="box-none">
      <TouchableOpacity
        activeOpacity={0.9}
        style={[styles.toast, { backgroundColor: theme.bg }]}
        onPress={handleTap}
      >
        <Icon name={theme.icon} size={18} color={theme.fg} />
        <Text style={[styles.text, { color: theme.fg }]} numberOfLines={2}>
          {latest.title ? `${latest.title}: ${latest.message}` : latest.message}
        </Text>
        <TouchableOpacity
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          onPress={(e) => {
            e.stopPropagation?.();
            dispatch(removeNotification(latest.id));
            setVisible(false);
          }}
        >
          <Icon name="close" size={18} color={theme.fg} />
        </TouchableOpacity>
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    left: 10,
    right: 10,
    zIndex: 9999,
  },
  toast: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderWidth: 1,
    borderColor: 'rgba(0,0,0,0.08)',
  },
  text: {
    flex: 1,
    fontSize: 13,
    fontWeight: '700',
  },
});

export default NotificationToast;
