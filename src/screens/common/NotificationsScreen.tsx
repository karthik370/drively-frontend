import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useAppDispatch, useAppSelector } from '../../redux/store';
import {
  clearNotifications,
  markAllNotificationsReadLocal,
  markNotificationReadLocal,
  removeNotification,
  setNotifications,
  type AppNotification,
} from '../../redux/slices/notificationSlice';
import {
  clearAllNotificationsApi,
  getNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../../services/api';
import { routeNotificationData } from '../../utils/notificationRouter';
import { G } from '../../constants/glassStyles';

const NotificationsScreen = ({ navigation }: any) => {
  const dispatch = useAppDispatch();
  const items = useAppSelector((s) => s.notification.items);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const unreadCount = useMemo(() => items.filter((n) => !n.isRead).length, [items]);

  const loadPersisted = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else if (items.length === 0) setLoading(true);

      try {
        const res = await getNotifications(60);
        const rows = Array.isArray(res?.notifications) ? res.notifications : [];
        const mapped: AppNotification[] = rows.map((r) => ({
          id: r.id,
          type: r.type,
          title: r.title,
          message: r.body,
          data: r.data || {},
          bookingId: r.data?.bookingId ? String(r.data.bookingId) : undefined,
          supportThreadUserId: r.data?.threadUserId ? String(r.data.threadUserId) : undefined,
          isRead: Boolean(r.isRead),
          persisted: true,
          createdAt: r.createdAt,
        }));
        dispatch(setNotifications(mapped));
      } catch {
        // Keep whatever live notifications are already loaded
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [dispatch, items.length]
  );

  useFocusEffect(
    useCallback(() => {
      void loadPersisted(false);
    }, [loadPersisted])
  );

  const getVisuals = (item: AppNotification) => {
    const kind = String(item.data?.kind || '').toLowerCase();
    const type = String(item.type || '').toLowerCase();

    if (kind === 'admin_otp_failed' || type === 'error') {
      return { icon: 'alert-circle' as const, color: '#ef4444', bg: 'rgba(239,68,68,0.16)' };
    }
    if (kind === 'sos' || type === 'safety') {
      return { icon: 'shield-alert' as const, color: '#ef4444', bg: 'rgba(239,68,68,0.18)' };
    }
    if (kind === 'support_chat' || type === 'support_chat') {
      return { icon: 'headset' as const, color: '#3b82f6', bg: 'rgba(59,130,246,0.16)' };
    }
    if (kind === 'chat' || type === 'chat') {
      return { icon: 'chat' as const, color: '#3b82f6', bg: 'rgba(59,130,246,0.16)' };
    }
    if (type === 'payment' || kind.includes('payout') || kind.includes('cashback') || kind.includes('credit')) {
      return { icon: 'wallet' as const, color: '#10b981', bg: 'rgba(16,185,129,0.16)' };
    }
    if (type === 'promotion' || kind.startsWith('referral_')) {
      return { icon: 'gift' as const, color: '#C9A84C', bg: 'rgba(201,168,76,0.16)' };
    }
    if (type === 'booking' || type === 'booking_request' || kind.startsWith('booking_') || kind === 'fare_updated') {
      return { icon: 'car' as const, color: '#C9A84C', bg: 'rgba(201,168,76,0.16)' };
    }
    if (type === 'warning') {
      return { icon: 'alert' as const, color: '#f59e0b', bg: 'rgba(245,158,11,0.16)' };
    }
    if (type === 'success') {
      return { icon: 'check-circle' as const, color: '#10b981', bg: 'rgba(16,185,129,0.16)' };
    }
    return { icon: 'bell' as const, color: '#C9A84C', bg: 'rgba(201,168,76,0.14)' };
  };

  const handlePressItem = async (item: AppNotification) => {
    if (!item.isRead) {
      dispatch(markNotificationReadLocal(item.id));
      if (item.persisted) {
        void markNotificationRead(item.id).catch(() => {});
      }
    }

    const payload: Record<string, any> = {
      ...(item.data || {}),
      ...(item.bookingId && !item.data?.bookingId ? { bookingId: item.bookingId } : {}),
      ...(item.supportThreadUserId && !item.data?.threadUserId
        ? { threadUserId: item.supportThreadUserId }
        : {}),
      ...(item.type === 'support_chat' && !item.data?.kind ? { kind: 'support_chat' } : {}),
      ...(item.type === 'booking_request' && !item.data?.kind ? { kind: 'booking_request' } : {}),
    };

    const routed = await routeNotificationData(payload, { navigation });
    if (!routed && !item.persisted) {
      dispatch(removeNotification(item.id));
    }
  };

  const handleMarkAllRead = () => {
    if (unreadCount === 0) return;
    dispatch(markAllNotificationsReadLocal());
    void markAllNotificationsRead().catch(() => {});
  };

  const handleClearAll = () => {
    if (items.length === 0) return;
    dispatch(clearNotifications());
    void clearAllNotificationsApi().catch(() => {});
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.headerRow}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <View style={styles.header}>
          <Icon name="bell" size={22} color="#C9A84C" />
          <Text style={styles.title}>Notifications</Text>
          {unreadCount > 0 ? (
            <View style={styles.countPill}>
              <Text style={styles.countText}>{unreadCount}</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.headerActions}>
          {unreadCount > 0 ? (
            <TouchableOpacity style={styles.clearBtn} onPress={handleMarkAllRead}>
              <Icon name="check-all" size={16} color={G.accent} />
            </TouchableOpacity>
          ) : null}
          <TouchableOpacity
            style={[styles.clearBtn, items.length === 0 ? styles.clearBtnDisabled : null]}
            disabled={items.length === 0}
            onPress={handleClearAll}
          >
            <Text style={[styles.clearText, items.length === 0 ? styles.clearTextDisabled : null]}>
              Clear
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.loadingWrap}>
          <ActivityIndicator color="#C9A84C" />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.emptyCard}>
          <Icon name="bell-outline" size={32} color={G.textSecondary} style={{ marginBottom: 8 }} />
          <Text style={styles.cardTitle}>No notifications</Text>
          <Text style={styles.cardSub}>
            You’ll see booking updates, wallet credits, offers, and alerts here.
          </Text>
        </View>
      ) : (
        <FlatList
          removeClippedSubviews={true}
          maxToRenderPerBatch={10}
          windowSize={5}
          initialNumToRender={10}
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.list}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => void loadPersisted(true)}
              tintColor="#C9A84C"
            />
          }
          renderItem={({ item }) => {
            const v = getVisuals(item);
            return (
              <TouchableOpacity
                activeOpacity={0.85}
                style={[styles.item, !item.isRead && styles.itemUnread]}
                onPress={() => void handlePressItem(item)}
              >
                <View style={[styles.itemIcon, { backgroundColor: v.bg }]}>
                  <Icon name={v.icon} size={18} color={v.color} />
                </View>
                <View style={styles.itemBody}>
                  <View style={styles.itemTitleRow}>
                    <Text style={styles.itemTitle} numberOfLines={1}>
                      {item.title || 'Update'}
                    </Text>
                    {!item.isRead ? <View style={styles.unreadDot} /> : null}
                  </View>
                  <Text style={styles.itemMessage} numberOfLines={2}>
                    {item.message}
                  </Text>
                  <Text style={styles.itemMeta} numberOfLines={1}>
                    {new Date(item.createdAt).toLocaleString()}
                  </Text>
                </View>
                <Icon name="chevron-right" size={18} color="#9ca3af" />
              </TouchableOpacity>
            );
          }}
        />
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bgAlt },
  headerRow: {
    padding: 16,
    paddingBottom: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerActions: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 19, fontWeight: '800', color: G.textPrimary },
  countPill: {
    minWidth: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: G.accent,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  countText: { color: '#0A0A0A', fontSize: 11, fontWeight: '800' },
  clearBtn: {
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: G.glass3,
  },
  clearBtnDisabled: { opacity: 0.45 },
  clearText: { color: G.textPrimary, fontWeight: '800', fontSize: 12 },
  clearTextDisabled: { color: G.textSecondary },
  loadingWrap: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  emptyCard: {
    marginHorizontal: 16,
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 24,
    alignItems: 'center',
  },
  cardTitle: { fontSize: 16, fontWeight: '700', color: G.textPrimary },
  cardSub: {
    marginTop: 6,
    fontSize: 13,
    color: G.textSecondary,
    lineHeight: 18,
    textAlign: 'center',
  },
  list: { paddingHorizontal: 16, paddingBottom: 16, gap: 10 },
  item: {
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  itemUnread: {
    borderColor: 'rgba(201,168,76,0.45)',
    backgroundColor: 'rgba(201,168,76,0.06)',
  },
  itemIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    alignItems: 'center',
    justifyContent: 'center',
  },
  itemBody: { flex: 1, minWidth: 0 },
  itemTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  itemTitle: { fontSize: 13, fontWeight: '800', color: G.textPrimary, flexShrink: 1 },
  unreadDot: { width: 7, height: 7, borderRadius: 4, backgroundColor: G.accent },
  itemMessage: { fontSize: 12, color: G.textSecondary, marginTop: 3, lineHeight: 17 },
  itemMeta: { marginTop: 5, fontSize: 11, color: G.textSecondary, opacity: 0.75 },
});

export default NotificationsScreen;
