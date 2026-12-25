/**
 * AdminBookingsScreen
 * ─────────────────────────────────────────────
 * Live monitor for all bookings — admin-only.
 * Shows full details: customer, driver, route, fare.
 * Auto-refreshes via:
 *   • socket event  admin:booking_created
 *   • pull-to-refresh
 *   • 30-second polling timer
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { G } from '../../constants/glassStyles';
import { getAdminBookings } from '../../services/api';
import socketService from '../../services/socketService';

// ─── Status badge helpers ────────────────────────────────────────────────────
const STATUS_META: Record<string, { label: string; color: string }> = {
  REQUESTED:  { label: 'Requested',  color: '#F59E0B' },
  SEARCHING:  { label: 'Searching',  color: '#3B82F6' },
  ACCEPTED:   { label: 'Accepted',   color: '#10B981' },
  ARRIVED:    { label: 'Arrived',    color: '#6366F1' },
  STARTED:    { label: 'In Progress',color: '#8B5CF6' },
  COMPLETED:  { label: 'Completed',  color: '#22C55E' },
  CANCELLED:  { label: 'Cancelled',  color: '#EF4444' },
  NO_DRIVER:  { label: 'No Driver',  color: '#6B7280' },
};

const FILTER_TABS = [
  { key: 'all',    label: 'All' },
  { key: 'live',   label: 'Live' },
  { key: 'done',   label: 'Done' },
];

const liveStatuses   = 'REQUESTED,SEARCHING,ACCEPTED,ARRIVED,STARTED';
const doneStatuses   = 'COMPLETED,CANCELLED,NO_DRIVER';

const fmt = (d: string | null | undefined): string => {
  if (!d) return '—';
  const dt = new Date(d);
  return dt.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
};

const trunc = (s: string | null | undefined, n = 40): string =>
  !s ? '—' : s.length > n ? s.slice(0, n) + '…' : s;

// ─── Single booking card ─────────────────────────────────────────────────────
const BookingCard = ({ item }: { item: any }) => {
  const [expanded, setExpanded] = useState(false);
  const meta = STATUS_META[item.status] ?? { label: item.status, color: '#9CA3AF' };

  const customer = item.customer;
  const driver   = item.driver;
  const fare     = Number(item.totalAmount || 0);
  const earnings = Number(item.driverEarnings || 0);
  const comm     = Number(item.platformCommission || 0);

  return (
    <TouchableOpacity
      style={styles.card}
      activeOpacity={0.85}
      onPress={() => setExpanded(e => !e)}
    >
      {/* Row 1 – booking number + status */}
      <View style={styles.cardTop}>
        <View style={styles.cardTopLeft}>
          <Text style={styles.bookingNum}>#{String(item.bookingNumber || item.id).slice(-8).toUpperCase()}</Text>
          <Text style={styles.cardTime}>{fmt(item.createdAt)}</Text>
        </View>
        <View style={[styles.badge, { backgroundColor: meta.color + '25', borderColor: meta.color + '60' }]}>
          <Text style={[styles.badgeText, { color: meta.color }]}>{meta.label}</Text>
        </View>
      </View>

      {/* Row 2 – route */}
      <View style={styles.routeRow}>
        <Icon name="map-marker" size={14} color="#22C55E" />
        <Text style={styles.routeText} numberOfLines={1}>{trunc(item.pickupAddress, 50)}</Text>
      </View>
      {item.dropAddress ? (
        <View style={styles.routeRow}>
          <Icon name="map-marker-check" size={14} color="#EF4444" />
          <Text style={styles.routeText} numberOfLines={1}>{trunc(item.dropAddress, 50)}</Text>
        </View>
      ) : null}

      {/* Row 3 – fare summary */}
      <View style={styles.fareRow}>
        <View style={styles.fareChip}>
          <Icon name="currency-inr" size={12} color="#C9A84C" />
          <Text style={styles.fareChipText}>₹{fare.toFixed(0)} · {item.paymentMethod || 'CASH'}</Text>
        </View>
        {item.tripType ? (
          <View style={[styles.fareChip, { backgroundColor: G.glass2 }]}>
            <Text style={styles.fareChipText}>{item.tripType.replace('_', ' ')}</Text>
          </View>
        ) : null}
      </View>

      {/* Expanded details */}
      {expanded && (
        <View style={styles.expanded}>
          {/* Customer */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>👤 Customer</Text>
            <Text style={styles.detail}>{customer?.firstName} {customer?.lastName}</Text>
            <Text style={styles.detail}>{customer?.phoneNumber || '—'}</Text>
          </View>

          {/* Driver */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>🚗 Driver</Text>
            {driver ? (
              <>
                <Text style={styles.detail}>{driver.firstName} {driver.lastName}</Text>
                <Text style={styles.detail}>{driver.phoneNumber}</Text>
              </>
            ) : (
              <Text style={[styles.detail, { color: G.textSecondary }]}>Not assigned yet</Text>
            )}
          </View>

          {/* Fare breakdown */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>💰 Fare Breakdown</Text>
            <View style={styles.fareBreakRow}>
              <Text style={styles.fareBreakLabel}>Total fare</Text>
              <Text style={styles.fareBreakVal}>₹{fare.toFixed(2)}</Text>
            </View>
            <View style={styles.fareBreakRow}>
              <Text style={styles.fareBreakLabel}>Driver earnings</Text>
              <Text style={[styles.fareBreakVal, { color: '#22C55E' }]}>₹{earnings.toFixed(2)}</Text>
            </View>
            <View style={styles.fareBreakRow}>
              <Text style={styles.fareBreakLabel}>Platform commission</Text>
              <Text style={[styles.fareBreakVal, { color: '#C9A84C' }]}>₹{comm.toFixed(2)}</Text>
            </View>
            <View style={styles.fareBreakRow}>
              <Text style={styles.fareBreakLabel}>Payment status</Text>
              <Text style={styles.fareBreakVal}>{item.paymentStatus || '—'}</Text>
            </View>
          </View>

          {/* Timestamps */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>⏱ Timestamps</Text>
            {[
              ['Created',   item.createdAt],
              ['Accepted',  item.acceptedAt],
              ['Started',   item.startedAt],
              ['Completed', item.completedAt],
              ['Cancelled', item.cancelledAt],
            ].map(([label, val]) => val ? (
              <View key={label as string} style={styles.fareBreakRow}>
                <Text style={styles.fareBreakLabel}>{label}</Text>
                <Text style={styles.fareBreakVal}>{fmt(val as string)}</Text>
              </View>
            ) : null)}
          </View>

          {/* Special requests */}
          {item.specialRequests ? (
            <View style={styles.section}>
              <Text style={styles.sectionTitle}>📝 Special Requests</Text>
              <Text style={styles.detail}>{item.specialRequests}</Text>
            </View>
          ) : null}

          {/* Vehicle */}
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>🚙 Vehicle</Text>
            <Text style={styles.detail}>{item.vehicleType || '—'} · {item.transmissionType || '—'}</Text>
            {item.estimatedDistance ? (
              <Text style={styles.detail}>Est. {Number(item.estimatedDistance).toFixed(1)} km</Text>
            ) : null}
          </View>
        </View>
      )}

      <View style={styles.expandHint}>
        <Icon name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={G.textSecondary} />
      </View>
    </TouchableOpacity>
  );
};

// ─── Main screen ─────────────────────────────────────────────────────────────
const AdminBookingsScreen = ({ navigation }: any) => {
  const [items, setItems]           = useState<any[]>([]);
  const [isLoading, setIsLoading]   = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filter, setFilter]         = useState<'all' | 'live' | 'done'>('all');
  const [newCount, setNewCount]     = useState(0); // badge for new live bookings
  const pollTimer = useRef<ReturnType<typeof setInterval> | null>(null);

  const statusParam =
    filter === 'live' ? liveStatuses :
    filter === 'done' ? doneStatuses :
    undefined;

  const load = useCallback(async (silent = false) => {
    if (!silent) setIsLoading(true);
    try {
      const data = await getAdminBookings({ limit: 100, status: statusParam });
      setItems(Array.isArray(data) ? data : []);
      if (!silent) setNewCount(0);
    } catch {
      // keep previous data on silent refresh
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, [statusParam]);

  // Initial load + filter change
  useEffect(() => { void load(); }, [load]);

  // Socket: new booking arrives → bump badge + reload
  useEffect(() => {
    const handler = () => {
      setNewCount(n => n + 1);
      void load(true);
    };
    socketService.on('admin:booking_created', handler);
    return () => socketService.off('admin:booking_created', handler);
  }, [load]);

  // 30-second polling fallback
  useEffect(() => {
    pollTimer.current = setInterval(() => { void load(true); }, 30_000);
    return () => { if (pollTimer.current) clearInterval(pollTimer.current); };
  }, [load]);

  const onRefresh = useCallback(() => {
    setIsRefreshing(true);
    setNewCount(0);
    void load();
  }, [load]);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.backBtn}
          onPress={() => navigation.goBack()}
          hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
        >
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Icon name="car-multiple" size={20} color="#C9A84C" />
          <Text style={styles.title}>Live Bookings</Text>
          {newCount > 0 && (
            <View style={styles.newBadge}>
              <Text style={styles.newBadgeText}>{newCount} new</Text>
            </View>
          )}
        </View>
        <TouchableOpacity
          style={styles.refreshBtn}
          onPress={() => { setNewCount(0); void load(); }}
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <Icon name="refresh" size={20} color="#C9A84C" />
        </TouchableOpacity>
      </View>

      {/* Filter tabs */}
      <View style={styles.tabs}>
        {FILTER_TABS.map(tab => (
          <TouchableOpacity
            key={tab.key}
            style={[styles.tab, filter === tab.key && styles.tabActive]}
            onPress={() => setFilter(tab.key as any)}
          >
            <Text style={[styles.tabText, filter === tab.key && styles.tabTextActive]}>
              {tab.label}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Content */}
      {isLoading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color="#C9A84C" />
          <Text style={styles.centerText}>Loading bookings…</Text>
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={item => item.id}
          renderItem={({ item }) => <BookingCard item={item} />}
          contentContainerStyle={styles.list}
          removeClippedSubviews
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onRefresh}
              tintColor="#C9A84C"
              colors={['#C9A84C']}
            />
          }
          ListEmptyComponent={
            <View style={styles.empty}>
              <Icon name="calendar-blank-outline" size={40} color={G.textSecondary} />
              <Text style={styles.emptyTitle}>No bookings found</Text>
              <Text style={styles.emptySub}>Pull down to refresh</Text>
            </View>
          }
        />
      )}
    </SafeAreaView>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
  container:      { flex: 1, backgroundColor: G.bgAlt },
  header: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderBottomWidth: 1,
    borderBottomColor: G.border3,
  },
  backBtn:        { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  headerCenter:   { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 8 },
  title:          { fontSize: 18, fontWeight: '900', color: G.textPrimary },
  refreshBtn:     { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  newBadge: {
    backgroundColor: '#EF4444',
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  newBadgeText:   { fontSize: 11, fontWeight: '900', color: '#fff' },

  // Tabs
  tabs: {
    flexDirection: 'row',
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
  },
  tab: {
    flex: 1,
    paddingVertical: 8,
    alignItems: 'center',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: G.border3,
    backgroundColor: G.glass2,
  },
  tabActive:      { backgroundColor: '#C9A84C20', borderColor: '#C9A84C80' },
  tabText:        { fontSize: 13, fontWeight: '700', color: G.textSecondary },
  tabTextActive:  { color: '#C9A84C', fontWeight: '900' },

  // List
  list:           { paddingHorizontal: 16, paddingBottom: 24, gap: 10 },
  center:         { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  centerText:     { color: G.textSecondary, fontWeight: '700' },

  empty:          { alignItems: 'center', paddingTop: 60, gap: 8 },
  emptyTitle:     { fontSize: 16, fontWeight: '800', color: G.textPrimary },
  emptySub:       { fontSize: 13, color: G.textSecondary },

  // Card
  card: {
    backgroundColor: G.bg,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 14,
  },
  cardTop:        { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  cardTopLeft:    { gap: 2 },
  bookingNum:     { fontSize: 13, fontWeight: '900', color: G.textPrimary },
  cardTime:       { fontSize: 11, fontWeight: '600', color: G.textSecondary },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  badgeText:      { fontSize: 11, fontWeight: '900' },

  routeRow:       { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 4 },
  routeText:      { flex: 1, fontSize: 12, fontWeight: '700', color: G.textPrimary },

  fareRow:        { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  fareChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#C9A84C20',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: '#C9A84C40',
  },
  fareChipText:   { fontSize: 12, fontWeight: '800', color: G.textPrimary },

  expandHint:     { alignItems: 'center', marginTop: 8 },

  // Expanded
  expanded: {
    marginTop: 12,
    borderTopWidth: 1,
    borderTopColor: G.border3,
    paddingTop: 12,
    gap: 12,
  },
  section:        { gap: 4 },
  sectionTitle:   { fontSize: 12, fontWeight: '900', color: G.textSecondary, marginBottom: 4 },
  detail:         { fontSize: 13, fontWeight: '700', color: G.textPrimary },
  fareBreakRow:   { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 },
  fareBreakLabel: { fontSize: 12, fontWeight: '700', color: G.textSecondary },
  fareBreakVal:   { fontSize: 12, fontWeight: '900', color: G.textPrimary },
});

export default AdminBookingsScreen;
