import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  AppState,
  AppStateStatus,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { Text } from 'react-native-paper';
import socketService from '../../services/socketService';
import {
  getBookingChatMessages,
  getBookingDetails,
  markBookingChatMessagesRead,
  sendBookingChatMessage,
} from '../../services/api';
import { useAppDispatch, useAppSelector } from '../../redux/store';
import {
  addChatMessage,
  ChatMessageItem,
  mergeChatMessages,
  updateChatMessageStatus,
} from '../../redux/slices/bookingSlice';
import { G } from '../../constants/glassStyles';
import SOSButton from '../../components/common/SOSButton';

// ── Quick-reply chips (Uber / Rapido / Ola style) ─────────────────────────────
const QUICK_REPLIES: Record<string, { icon: string; text: string }[]> = {
  customer: [
    { icon: '📍', text: 'Where are you?' },
    { icon: '🚪', text: "I'm at the gate" },
    { icon: '🏢', text: "I'm at the main entrance" },
    { icon: '⏱️', text: "I'll be there in 2 mins" },
    { icon: '🙏', text: 'Please hurry' },
    { icon: '📞', text: 'Please call me' },
    { icon: '🅿️', text: 'Can you come to parking?' },
    { icon: '✅', text: 'I can see you' },
    { icon: '🔄', text: "I'm on my way down" },
    { icon: '❓', text: 'Which car are you in?' },
  ],
  driver: [
    { icon: '✅', text: 'I have arrived' },
    { icon: '🚗', text: "I'm on my way" },
    { icon: '📍', text: "Can't find the location" },
    { icon: '⏳', text: 'Please wait 2 mins' },
    { icon: '🗺️', text: 'Please share exact pin' },
    { icon: '📞', text: 'Please call me' },
    { icon: '🅿️', text: "I'm in the parking area" },
    { icon: '👀', text: "I'm outside, look for me" },
    { icon: '🚦', text: 'Stuck in traffic, coming' },
    { icon: '🏁', text: 'Starting your trip now' },
  ],
};

const toIso = (v: unknown) => {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  if (typeof v === 'number') {
    const d = new Date(v);
    if (!Number.isNaN(d.getTime())) return d.toISOString();
  }
  return new Date().toISOString();
};

const ChatScreen = ({ navigation, route }: any) => {
  const bookingId = String(route?.params?.bookingId ?? '');
  const initialUserType: 'customer' | 'driver' = route?.params?.userType || 'customer';
  const initialOtherName: string =
    route?.params?.otherName || (initialUserType === 'customer' ? 'Driver' : 'Customer');

  const userId = useAppSelector((s) => s.auth.user?.id ?? null);
  const currentBooking = useAppSelector((s) => s.booking.currentBooking);
  const dispatch = useAppDispatch();

  const [userType, setUserType] = useState<'customer' | 'driver'>(initialUserType);
  const [otherName, setOtherName] = useState<string>(initialOtherName);
  const [isLoadingHistory, setIsLoadingHistory] = useState<boolean>(true);
  const [otherIsTyping, setOtherIsTyping] = useState<boolean>(false);

  const EMPTY: ChatMessageItem[] = useMemo(() => [], []);
  const stored = useAppSelector((s) => s.booking.chatMessages[bookingId]);
  const messages = (stored ?? EMPTY) as ChatMessageItem[];

  const [text, setText] = useState<string>('');
  const [usedChips, setUsedChips] = useState<Set<number>>(new Set());
  const listRef = useRef<FlatList<ChatMessageItem> | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const otherTypingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastTypingEmitRef = useRef<number>(0);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      if (otherTypingTimeoutRef.current) clearTimeout(otherTypingTimeoutRef.current);
    };
  }, []);

  const quickReplies = QUICK_REPLIES[userType] ?? QUICK_REPLIES.customer;

  const canSend = useMemo(() => {
    return Boolean(bookingId) && text.trim().length > 0;
  }, [bookingId, text]);

  // ── Hydrate missing participant name (e.g. cold-start push notification) ─────
  useEffect(() => {
    if (!bookingId) return;
    if (route?.params?.otherName && route?.params?.userType) return;

    const source = currentBooking?.id === bookingId ? (currentBooking as any) : null;
    const applyBooking = (b: any) => {
      if (!b || !userId || !isMountedRef.current) return;
      const isDriver = String(b.driverId ?? b.driver?.id ?? '') === String(userId);
      setUserType(isDriver ? 'driver' : 'customer');
      const other = isDriver ? b.customer ?? b.user : b.driver;
      const resolved = [other?.firstName, other?.lastName].filter(Boolean).join(' ').trim();
      if (resolved) setOtherName(resolved);
    };

    if (source) {
      applyBooking(source);
    } else {
      getBookingDetails(bookingId)
        .then(applyBooking)
        .catch(() => {});
    }
  }, [bookingId, currentBooking, route?.params?.otherName, route?.params?.userType, userId]);

  // ── Sync persisted history from DB + mark incoming messages read ─────────────
  const syncFromServer = useCallback(async () => {
    if (!bookingId) return;
    try {
      const res = await getBookingChatMessages(bookingId);
      if (!isMountedRef.current) return;
      if (Array.isArray(res?.messages)) {
        dispatch(
          mergeChatMessages({
            bookingId,
            messages: res.messages.map((m) => ({
              id: m.id,
              bookingId: m.bookingId,
              senderId: m.senderId,
              clientMessageId: m.clientMessageId,
              message: m.message,
              timestamp: toIso(m.timestamp),
              readAt: m.readAt,
              status: m.readAt ? 'read' : 'sent',
            })),
          })
        );
      }
      if ((res?.unreadCount ?? 0) > 0) {
        socketService.emitChatRead(bookingId);
        void markBookingChatMessagesRead(bookingId).catch(() => {});
      }
    } catch {
      // Non-fatal: cached Redux messages remain visible
    } finally {
      if (isMountedRef.current) setIsLoadingHistory(false);
    }
  }, [bookingId, dispatch]);

  useFocusEffect(
    useCallback(() => {
      void syncFromServer();
    }, [syncFromServer])
  );

  // Re-sync whenever the app returns from background (Android / iOS)
  useEffect(() => {
    const onAppState = (state: AppStateStatus) => {
      if (state === 'active') {
        void (async () => {
          try {
            await socketService.connect();
            socketService.joinBooking(bookingId);
          } catch {}
          await syncFromServer();
        })();
      }
    };
    const sub = AppState.addEventListener('change', onAppState);
    return () => sub.remove();
  }, [bookingId, syncFromServer]);

  // ── Socket: connect, join room, listen for messages + typing + reconnect ─────
  useEffect(() => {
    if (!bookingId) return;
    let active = true;

    const onMessage = (payload: any) => {
      if (!active) return;
      const incomingBookingId = String(payload?.bookingId ?? '');
      if (incomingBookingId !== bookingId) return;

      const incomingSenderId = typeof payload?.senderId === 'string' ? payload.senderId : null;
      const incomingClientId = typeof payload?.clientMessageId === 'string' ? payload.clientMessageId : null;
      const msgText = String(payload?.message ?? '');
      if (!msgText) return;

      const ts = toIso(payload?.timestamp);
      const serverId = typeof payload?.id === 'string' && payload.id ? payload.id : null;
      const stableId = serverId || incomingClientId || `${incomingSenderId ?? 'unknown'}-${ts}-${msgText.slice(0, 12)}`;

      dispatch(
        addChatMessage({
          bookingId,
          id: stableId,
          clientMessageId: incomingClientId,
          senderId: incomingSenderId,
          message: msgText,
          timestamp: ts,
          readAt: typeof payload?.readAt === 'string' ? payload.readAt : null,
          status: payload?.readAt ? 'read' : 'sent',
        })
      );

      // Immediately acknowledge read if the other party messaged while we're on ChatScreen
      if (incomingSenderId && userId && incomingSenderId !== userId) {
        setOtherIsTyping(false);
        socketService.emitChatRead(bookingId);
        void markBookingChatMessagesRead(bookingId).catch(() => {});
      }
    };

    const onTyping = (payload: any) => {
      if (!active) return;
      if (String(payload?.bookingId ?? '') !== bookingId) return;
      if (userId && String(payload?.userId ?? '') === String(userId)) return;
      const isTyping = Boolean(payload?.isTyping);
      setOtherIsTyping(isTyping);
      if (otherTypingTimeoutRef.current) clearTimeout(otherTypingTimeoutRef.current);
      if (isTyping) {
        otherTypingTimeoutRef.current = setTimeout(() => {
          if (isMountedRef.current) setOtherIsTyping(false);
        }, 4000);
      }
    };

    const onReconnect = () => {
      if (!active) return;
      socketService.joinBooking(bookingId);
      void syncFromServer();
    };

    const start = async () => {
      try {
        await socketService.connect();
        if (!active) return;
        socketService.joinBooking(bookingId);
        socketService.on('chat:message', onMessage);
        socketService.on('chat:typing', onTyping);
        socketService.on('connect', onReconnect);
      } catch {}
    };

    void start();

    return () => {
      active = false;
      try {
        socketService.emitChatTyping(bookingId, false);
        socketService.off('chat:message', onMessage);
        socketService.off('chat:typing', onTyping);
        socketService.off('connect', onReconnect);
        // NOTE: Do NOT call leaveBooking here — TrackingScreen still needs the room
      } catch {}
    };
  }, [bookingId, dispatch, syncFromServer, userId]);

  // ── Typing indicator emitter (throttled) ─────────────────────────────────────
  const handleChangeText = useCallback(
    (val: string) => {
      setText(val);
      if (!bookingId) return;
      const now = Date.now();
      if (val.trim().length > 0 && now - lastTypingEmitRef.current > 2000) {
        lastTypingEmitRef.current = now;
        socketService.emitChatTyping(bookingId, true);
      }
      if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
      typingTimeoutRef.current = setTimeout(() => {
        socketService.emitChatTyping(bookingId, false);
      }, 2500);
    },
    [bookingId]
  );

  // ── Deliver message via Socket Ack → automatic REST fallback ─────────────────
  const deliverMessage = useCallback(
    async (msg: string, clientMessageId: string) => {
      try {
        await socketService.connect();
        const ack = await socketService.sendMessageWithAck(bookingId, msg, clientMessageId, 4000);
        if (ack?.ok && ack.message) {
          dispatch(
            addChatMessage({
              bookingId,
              id: ack.message.id,
              clientMessageId: ack.message.clientMessageId ?? clientMessageId,
              senderId: ack.message.senderId,
              message: ack.message.message,
              timestamp: toIso(ack.message.timestamp),
              readAt: ack.message.readAt ?? null,
              status: ack.message.readAt ? 'read' : 'sent',
            })
          );
          return;
        }
      } catch {
        // Fall through to REST fallback
      }

      try {
        const saved = await sendBookingChatMessage(bookingId, msg, clientMessageId);
        dispatch(
          addChatMessage({
            bookingId,
            id: saved.id,
            clientMessageId: saved.clientMessageId ?? clientMessageId,
            senderId: saved.senderId,
            message: saved.message,
            timestamp: toIso(saved.timestamp),
            readAt: saved.readAt ?? null,
            status: saved.readAt ? 'read' : 'sent',
          })
        );
      } catch {
        dispatch(updateChatMessageStatus({ bookingId, id: clientMessageId, status: 'failed' }));
      }
    },
    [bookingId, dispatch]
  );

  const send = useCallback(
    async (overrideText?: string) => {
      const msg = (overrideText ?? text).trim();
      if (!bookingId || !msg) return;

      const clientMessageId = `${String(userId ?? 'u')}-${Date.now()}-${Math.random()
        .toString(16)
        .slice(2, 10)}`;

      dispatch(
        addChatMessage({
          bookingId,
          id: clientMessageId,
          clientMessageId,
          senderId: userId,
          message: msg,
          timestamp: new Date().toISOString(),
          readAt: null,
          status: 'sending',
        })
      );
      if (!overrideText) {
        setText('');
        socketService.emitChatTyping(bookingId, false);
      }

      await deliverMessage(msg, clientMessageId);
    },
    [bookingId, deliverMessage, dispatch, text, userId]
  );

  const retryMessage = useCallback(
    (item: ChatMessageItem) => {
      const cId = item.clientMessageId || item.id;
      dispatch(updateChatMessageStatus({ bookingId, id: cId, status: 'sending' }));
      void deliverMessage(item.message, cId);
    },
    [bookingId, deliverMessage, dispatch]
  );

  const sendQuickReply = useCallback(
    (chipText: string, index: number) => {
      void send(chipText);
      setUsedChips((prev) => new Set(prev).add(index));
    },
    [send]
  );

  // ── Render message bubble with delivery/read ticks ───────────────────────────
  const renderItem = useCallback(
    ({ item }: { item: ChatMessageItem }) => {
      const mine = Boolean(userId && item.senderId && item.senderId === userId);
      const timeStr = (() => {
        try {
          return new Date(item.timestamp).toLocaleTimeString('en-US', {
            hour: 'numeric',
            minute: '2-digit',
            hour12: true,
          });
        } catch {
          return '';
        }
      })();
      const isFailed = mine && item.status === 'failed';
      const statusIcon = (() => {
        if (!mine) return null;
        if (item.status === 'failed') return <Icon name="alert-circle" size={13} color="#dc2626" />;
        if (item.status === 'sending') return <Icon name="clock-outline" size={12} color="rgba(0,0,0,0.45)" />;
        if (item.status === 'read' || item.readAt) return <Icon name="check-all" size={14} color="#065f46" />;
        return <Icon name="check" size={13} color="rgba(0,0,0,0.55)" />;
      })();

      return (
        <View style={[styles.bubbleRow, { justifyContent: mine ? 'flex-end' : 'flex-start' }]}>
          {!mine && (
            <View style={styles.avatarDot}>
              <Icon name={userType === 'customer' ? 'car' : 'account'} size={12} color="#C9A84C" />
            </View>
          )}
          <TouchableOpacity
            activeOpacity={isFailed ? 0.7 : 1}
            disabled={!isFailed}
            onPress={() => retryMessage(item)}
            style={[
              styles.bubble,
              mine ? styles.bubbleMine : styles.bubbleOther,
              isFailed ? styles.bubbleFailed : null,
            ]}
          >
            <Text style={[styles.bubbleText, mine ? styles.bubbleTextMine : styles.bubbleTextOther]}>
              {item.message}
            </Text>
            <View style={styles.metaRow}>
              <Text
                style={[
                  styles.timeText,
                  { color: mine ? 'rgba(0,0,0,0.48)' : '#6b7280' },
                ]}
              >
                {isFailed ? 'Tap to retry' : timeStr}
              </Text>
              {statusIcon}
            </View>
          </TouchableOpacity>
        </View>
      );
    },
    [retryMessage, userId, userType]
  );

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.container}>
      {/* ── Header ── */}
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.headerBtn}>
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <View style={styles.headerAvatar}>
            <Icon
              name={userType === 'customer' ? 'car' : 'account-circle'}
              size={18}
              color="#C9A84C"
            />
          </View>
          <View>
            <Text style={styles.headerTitle} numberOfLines={1}>
              {otherName}
            </Text>
            <View style={styles.activeDot}>
              <View style={styles.greenDot} />
              <Text style={styles.headerSub}>{otherIsTyping ? 'Typing…' : 'Active trip'}</Text>
            </View>
          </View>
        </View>
        <SOSButton bookingId={bookingId || undefined} compact />
      </View>

      {/* ── Safety banner ── */}
      <View style={styles.safetyBanner}>
        <Icon name="shield-check" size={12} color="#C9A84C" />
        <Text style={styles.safetyText}>Messages are saved for this trip</Text>
      </View>

      <KeyboardAvoidingView
        style={styles.body}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        keyboardVerticalOffset={Platform.OS === 'ios' ? 0 : 0}
      >
        {/* ── Messages ── */}
        <View style={styles.listWrap}>
          {isLoadingHistory && messages.length === 0 ? (
            <View style={styles.emptyWrap}>
              <ActivityIndicator size="small" color="#C9A84C" />
              <Text style={styles.emptySub}>Loading messages…</Text>
            </View>
          ) : (
            <FlatList
              removeClippedSubviews={Platform.OS === 'android'}
              maxToRenderPerBatch={12}
              windowSize={7}
              initialNumToRender={15}
              ref={(r) => {
                listRef.current = r;
              }}
              data={messages}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              contentContainerStyle={messages.length ? styles.messages : styles.messagesEmpty}
              keyboardShouldPersistTaps="handled"
              ListEmptyComponent={
                <View style={styles.emptyWrap}>
                  <Icon name="chat-outline" size={48} color="#333" />
                  <Text style={styles.emptyText}>No messages yet</Text>
                  <Text style={styles.emptySub}>Tap a quick reply or type a message</Text>
                </View>
              }
              onContentSizeChange={() => {
                try {
                  listRef.current?.scrollToEnd({ animated: true });
                } catch {}
              }}
            />
          )}
        </View>

        {/* ── Bottom panel ── */}
        <View style={styles.bottomPanel}>
          <View style={styles.quickReplySection}>
            <Text style={styles.quickReplyLabel}>Quick replies</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              keyboardShouldPersistTaps="handled"
              contentContainerStyle={styles.quickReplyList}
            >
              {quickReplies.map((qr, i) => {
                if (usedChips.has(i)) return null;
                return (
                  <TouchableOpacity
                    key={i}
                    style={styles.quickReplyChip}
                    onPress={() => sendQuickReply(qr.text, i)}
                    activeOpacity={0.65}
                  >
                    <Text style={styles.chipEmoji}>{qr.icon}</Text>
                    <Text style={styles.chipText}>{qr.text}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
          </View>

          <View style={styles.inputRow}>
            <TextInput
              value={text}
              onChangeText={handleChangeText}
              placeholder={`Message ${otherName}\u2026`}
              placeholderTextColor="#666"
              style={styles.input}
              multiline
              maxLength={2000}
            />
            <TouchableOpacity
              onPress={() => void send()}
              disabled={!canSend}
              style={[styles.sendBtn, { opacity: canSend ? 1 : 0.4 }]}
            >
              <Icon name="send" size={18} color="#ffffff" />
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bgAlt },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: G.bg,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.06)',
    height: 64,
  },
  headerBtn: {
    width: 40,
    height: 40,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    justifyContent: 'center',
  },
  headerAvatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(201,168,76,0.12)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: 'rgba(201,168,76,0.35)',
  },
  headerTitle: { fontSize: 14, fontWeight: '800', color: G.textPrimary },
  activeDot: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  greenDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: '#10b981' },
  headerSub: { fontSize: 10, color: '#10b981', fontWeight: '600' },

  safetyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: 'rgba(201,168,76,0.07)',
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(201,168,76,0.1)',
  },
  safetyText: { fontSize: 11, color: '#888', flex: 1 },

  body: { flex: 1 },
  listWrap: { flex: 1, paddingHorizontal: 12, paddingTop: 10 },
  messages: { paddingBottom: 10, gap: 10 },
  messagesEmpty: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  emptyWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8 },
  emptyText: { fontSize: 15, fontWeight: '700', color: G.textSecondary, marginTop: 8 },
  emptySub: {
    fontSize: 12,
    color: G.textMuted,
    textAlign: 'center',
    paddingHorizontal: 32,
  },

  bubbleRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 6,
    marginBottom: 2,
  },
  avatarDot: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(201,168,76,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.2)',
    marginBottom: 2,
  },
  bubble: {
    maxWidth: '78%',
    borderRadius: 18,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  bubbleMine: { backgroundColor: '#C9A84C', borderBottomRightRadius: 5 },
  bubbleOther: {
    backgroundColor: G.bg,
    borderBottomLeftRadius: 5,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.08)',
  },
  bubbleFailed: {
    borderWidth: 1.5,
    borderColor: '#dc2626',
  },
  bubbleText: { fontSize: 14, lineHeight: 20 },
  bubbleTextMine: { color: '#0A0A0A', fontWeight: '600' },
  bubbleTextOther: { color: '#E5E7EB', fontWeight: '500' },
  metaRow: {
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    gap: 4,
  },
  timeText: { fontSize: 10 },

  bottomPanel: {
    backgroundColor: G.bg,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.07)',
  },
  quickReplySection: {
    paddingTop: 10,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.05)',
  },
  quickReplyLabel: {
    fontSize: 10,
    fontWeight: '700',
    color: '#555',
    textTransform: 'uppercase',
    letterSpacing: 0.8,
    paddingHorizontal: 14,
    marginBottom: 6,
  },
  quickReplyList: { paddingHorizontal: 12, paddingBottom: 10, gap: 6 },
  quickReplyChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: G.glass2,
    borderRadius: 22,
    paddingHorizontal: 13,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.28)',
    marginRight: 6,
  },
  chipEmoji: { fontSize: 13 },
  chipText: { fontSize: 12, fontWeight: '600', color: '#D4AF62' },

  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 10,
    padding: 12,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.05)',
    backgroundColor: G.bg,
  },
  input: {
    flex: 1,
    minHeight: 44,
    maxHeight: 120,
    borderWidth: 1,
    borderColor: G.border3,
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    color: G.textPrimary,
    backgroundColor: G.glass2,
  },
  sendBtn: {
    width: 44,
    height: 44,
    borderRadius: 14,
    backgroundColor: '#C9A84C',
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#C9A84C',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 4,
  },
});

export default ChatScreen;
