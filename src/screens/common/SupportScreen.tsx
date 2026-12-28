import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { APP_CONFIG } from '../../constants/config';
import { G } from '../../constants/glassStyles';
import {
  createGeneralSupportTicket,
  listSupportThreads,
  type SupportThread,
} from '../../services/api';
import { useAppSelector } from '../../redux/store';
import socketService from '../../services/socketService';
import SOSButton from '../../components/common/SOSButton';
import { showAlert } from '../../components/common/CustomAlert';

const FAQ_ITEMS = [
  {
    q: 'How do I report an issue with a ride?',
    a: 'Open My Rides, tap the ride, and choose "Need Help?". All your trip help chats also appear right here so you never lose track of replies.',
  },
  {
    q: 'Payment or refund issue?',
    a: 'Tap "Start a Support Chat" above and share your trip ID or payment time. Our team replies directly in-app.',
  },
  {
    q: 'Driver verification or onboarding help?',
    a: 'If your KYC or document upload is stuck, use your onboarding thread below or start a new chat with our team.',
  },
];

const SupportScreen = ({ navigation }: any) => {
  const user = useAppSelector((s) => s.auth.user as any);
  const myUserId = String(user?.id ?? '');

  const [threads, setThreads] = useState<SupportThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [startingChat, setStartingChat] = useState(false);
  const [expandedFaq, setExpandedFaq] = useState<number | null>(0);

  const loadThreads = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const items = await listSupportThreads();
      setThreads(Array.isArray(items) ? items : []);
    } catch {
      // keep existing list if temporarily offline
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadThreads(false);

      const onSupportMessage = (payload: any) => {
        if (!payload?.bookingId) return;
        const incomingThreadUser = String(payload?.threadUserId ?? '');
        if (myUserId && incomingThreadUser && incomingThreadUser !== myUserId) return;
        void loadThreads(true);
      };

      void socketService
        .connect()
        .then(() => {
          if (active) socketService.on('support:message', onSupportMessage);
        })
        .catch(() => {});

      return () => {
        active = false;
        socketService.off('support:message', onSupportMessage);
      };
    }, [loadThreads, myUserId])
  );

  const handleOpenThread = (t: SupportThread) => {
    const title = t.bookingId.startsWith('onboarding:')
      ? 'Onboarding Help'
      : t.bookingId.startsWith('general:')
        ? 'DriveGaadi Support'
        : t.booking?.bookingNumber
          ? `Ride #${String(t.booking.bookingNumber).slice(0, 10)}`
          : 'Trip Support';

    navigation.navigate('SupportChat', {
      bookingId: t.bookingId,
      threadUserId: t.threadUserId || myUserId,
      title,
    });
  };

  const handleStartGeneralChat = async () => {
    if (!myUserId) return;
    setStartingChat(true);
    try {
      const res = await createGeneralSupportTicket();
      navigation.navigate('SupportChat', {
        bookingId: res?.bookingId || `general:${myUserId}`,
        threadUserId: res?.threadUserId || myUserId,
        title: 'DriveGaadi Support',
      });
    } catch (e: any) {
      showAlert('Error', e?.message || 'Could not open support chat right now.');
    } finally {
      setStartingChat(false);
    }
  };

  const getThreadMeta = (t: SupportThread) => {
    if (t.isOnboarding || t.bookingId.startsWith('onboarding:')) {
      return { icon: 'shield-account' as const, label: 'Driver Verification Help', badge: 'KYC' };
    }
    if (t.isGeneral || t.bookingId.startsWith('general:')) {
      return { icon: 'chat-processing' as const, label: 'General Support', badge: 'CHAT' };
    }
    const bookingNum = t.booking?.bookingNumber
      ? `#${String(t.booking.bookingNumber).slice(0, 10)}`
      : `#${t.bookingId.slice(0, 8)}`;
    return {
      icon: 'car' as const,
      label: `Ride ${bookingNum}`,
      badge: t.booking?.status ? String(t.booking.status) : 'TRIP',
    };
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
          <Icon name="headset" size={22} color="#C9A84C" />
          <Text style={styles.title}>Help & Support</Text>
        </View>
        <SOSButton compact />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => void loadThreads(true)}
            tintColor="#C9A84C"
          />
        }
      >
        {/* Primary CTA: Start or resume general support chat */}
        <TouchableOpacity
          activeOpacity={0.9}
          style={styles.ctaCard}
          disabled={startingChat}
          onPress={() => void handleStartGeneralChat()}
        >
          <View style={styles.ctaIconWrap}>
            <Icon name="message-text" size={22} color="#0A0A0A" />
          </View>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.ctaTitle}>Chat with Support</Text>
            <Text style={styles.ctaSub}>Fastest way to resolve billing, account, or trip issues</Text>
          </View>
          {startingChat ? (
            <ActivityIndicator size="small" color="#0A0A0A" />
          ) : (
            <Icon name="chevron-right" size={22} color="#0A0A0A" />
          )}
        </TouchableOpacity>

        {/* Active & past support conversations (Trip Need Help, Onboarding, General) */}
        <View style={styles.sectionHeader}>
          <Text style={styles.sectionTitle}>Your Support Conversations</Text>
          <TouchableOpacity onPress={() => void loadThreads(true)} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}>
            <Icon name="refresh" size={18} color="#C9A84C" />
          </TouchableOpacity>
        </View>

        {loading ? (
          <View style={styles.loadingCard}>
            <ActivityIndicator size="small" color="#C9A84C" />
            <Text style={styles.loadingText}>Loading conversations…</Text>
          </View>
        ) : threads.length === 0 ? (
          <View style={styles.emptyCard}>
            <Icon name="inbox-outline" size={28} color={G.textSecondary} />
            <Text style={styles.emptyTitle}>No open conversations yet</Text>
            <Text style={styles.emptySub}>
              Whenever you tap "Need Help?" on a ride or start a support chat, replies will appear right here.
            </Text>
          </View>
        ) : (
          <View style={styles.threadList}>
            {threads.map((t) => {
              const meta = getThreadMeta(t);
              const fromSupport = Boolean(t.lastSenderId && myUserId && t.lastSenderId !== myUserId);
              return (
                <TouchableOpacity
                  key={`${t.bookingId}:${t.threadUserId}`}
                  activeOpacity={0.85}
                  style={styles.threadCard}
                  onPress={() => handleOpenThread(t)}
                >
                  <View style={[styles.threadIcon, fromSupport && styles.threadIconReply]}>
                    <Icon
                      name={meta.icon}
                      size={18}
                      color={fromSupport ? '#0A0A0A' : '#C9A84C'}
                    />
                  </View>
                  <View style={styles.threadBody}>
                    <View style={styles.threadTopRow}>
                      <Text style={styles.threadTitle} numberOfLines={1}>
                        {meta.label}
                      </Text>
                      <View style={[styles.badge, fromSupport && styles.badgeReply]}>
                        <Text style={[styles.badgeText, fromSupport && styles.badgeTextReply]}>
                          {fromSupport ? 'NEW REPLY' : meta.badge}
                        </Text>
                      </View>
                    </View>
                    <Text style={styles.threadMsg} numberOfLines={2}>
                      {t.lastMessage}
                    </Text>
                    <Text style={styles.threadTime}>
                      {new Date(t.lastAt).toLocaleString()}
                    </Text>
                  </View>
                  <Icon name="chevron-right" size={18} color={G.textSecondary} />
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Quick Help FAQ */}
        <Text style={[styles.sectionTitle, { marginTop: 8 }]}>Quick Help</Text>
        <View style={styles.card}>
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = expandedFaq === idx;
            return (
              <TouchableOpacity
                key={item.q}
                activeOpacity={0.8}
                style={[styles.faqRow, idx > 0 && styles.faqDivider]}
                onPress={() => setExpandedFaq(isOpen ? null : idx)}
              >
                <View style={styles.faqHeader}>
                  <Text style={styles.faqQ}>{item.q}</Text>
                  <Icon
                    name={isOpen ? 'chevron-up' : 'chevron-down'}
                    size={18}
                    color={G.textSecondary}
                  />
                </View>
                {isOpen ? <Text style={styles.faqA}>{item.a}</Text> : null}
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Direct contact options */}
        <Text style={[styles.sectionTitle, { marginTop: 8 }]}>Contact Us Directly</Text>
        <View style={styles.card}>
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.action}
              onPress={() => {
                Linking.openURL(`tel:${APP_CONFIG.supportPhone}`).catch(() => undefined);
              }}
            >
              <Icon name="phone" size={18} color="#C9A84C" />
              <Text style={styles.actionText}>{APP_CONFIG.supportPhone}</Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.action}
              onPress={() => {
                Linking.openURL(`mailto:${APP_CONFIG.supportEmail}`).catch(() => undefined);
              }}
            >
              <Icon name="email" size={18} color="#C9A84C" />
              <Text style={styles.actionText}>{APP_CONFIG.supportEmail}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bgAlt },
  content: { padding: 16, gap: 12, paddingBottom: 28 },
  headerRow: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  backBtn: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontSize: 20, fontWeight: '800', color: G.textPrimary },

  ctaCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: G.accent,
    borderRadius: 16,
    padding: 16,
  },
  ctaIconWrap: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: 'rgba(0,0,0,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaTitle: { fontSize: 16, fontWeight: '800', color: '#0A0A0A' },
  ctaSub: { fontSize: 12, color: 'rgba(10,10,10,0.75)', marginTop: 2 },

  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 4,
  },
  sectionTitle: { fontSize: 14, fontWeight: '800', color: G.textSecondary, letterSpacing: 0.3 },

  loadingCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 20,
  },
  loadingText: { color: G.textSecondary, fontSize: 13 },

  emptyCard: {
    alignItems: 'center',
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 20,
    gap: 6,
  },
  emptyTitle: { fontSize: 14, fontWeight: '700', color: G.textPrimary },
  emptySub: { fontSize: 12, color: G.textSecondary, textAlign: 'center', lineHeight: 18 },

  threadList: { gap: 10 },
  threadCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 14,
  },
  threadIcon: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(201,168,76,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  threadIconReply: {
    backgroundColor: G.accent,
  },
  threadBody: { flex: 1, minWidth: 0 },
  threadTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  threadTitle: { fontSize: 14, fontWeight: '800', color: G.textPrimary, flexShrink: 1 },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 8,
    backgroundColor: G.glass3,
  },
  badgeReply: { backgroundColor: 'rgba(201,168,76,0.22)' },
  badgeText: { fontSize: 10, fontWeight: '800', color: G.textSecondary },
  badgeTextReply: { color: G.accent },
  threadMsg: { fontSize: 13, color: G.textSecondary, marginTop: 4, lineHeight: 18 },
  threadTime: { fontSize: 11, color: G.textSecondary, opacity: 0.75, marginTop: 5 },

  card: {
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 14,
  },
  faqRow: { paddingVertical: 8 },
  faqDivider: { borderTopWidth: 1, borderTopColor: G.border3 },
  faqHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  faqQ: { flex: 1, fontSize: 13, fontWeight: '700', color: G.textPrimary },
  faqA: { fontSize: 12, color: G.textSecondary, lineHeight: 18, marginTop: 6 },

  actions: { gap: 10 },
  action: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: G.glass2,
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.25)',
  },
  actionText: { color: G.textPrimary, fontWeight: '700', fontSize: 14 },
});

export default SupportScreen;
