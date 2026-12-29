import { Linking } from 'react-native';
import { addBookingRequest, setCurrentBooking } from '../redux/slices/bookingSlice';
import { getBookingDetails } from '../services/api';
import { store } from '../redux/store';
import { showAlert } from '../components/common/CustomAlert';
import { isAdminPhone } from '../constants/adminConfig';

const ALLOWED_SCREENS = new Set([
  'AdminBookings',
  'AdminWithdrawalRequests',
  'AdminNeedHelp',
  'AdminDriverVerifications',
  'AdminRefunds',
  'BookingDetails',
  'Tracking',
  'Chat',
  'SupportChat',
  'Support',
  'CustomerWallet',
  'DriverWallet',
  'DriverBookingRequestDetails',
  'Referral',
  'Notifications',
  'EmergencyContacts',
  'Safety',
  'PromoCodes',
  'Rewards',
  'Membership',
  'DriverBadges',
  'DriverEarnings',
  'Earnings',
  'DriverTiers',
]);

let globalNavRef: any = null;

export const setGlobalNotificationNavRef = (ref: any) => {
  globalNavRef = ref;
};

const navigateViaGlobalRef = (screen: string, params?: Record<string, any>) => {
  if (!globalNavRef?.isReady?.()) return false;
  try {
    if (screen === '__TAB_HOME__') {
      globalNavRef.navigate('Main', {
        screen: 'MainTabs',
        params: { screen: 'Tabs', params: { screen: 'Home' } },
      });
      return true;
    }
    if (screen === '__TAB_ACCEPT__') {
      globalNavRef.navigate('Main', {
        screen: 'MainTabs',
        params: { screen: 'Tabs', params: { screen: 'Accept' } },
      });
      return true;
    }
    if (screen === 'DriverEarnings' || screen === 'Earnings') {
      globalNavRef.navigate('Main', {
        screen: 'MainTabs',
        params: { screen: 'Tabs', params: { screen: 'Earnings' } },
      });
      return true;
    }
    globalNavRef.navigate('Main', {
      screen: 'MainTabs',
      params: { screen, params },
    });
    return true;
  } catch {
    return false;
  }
};

export type NotificationRouteOptions = {
  /** Optional screen-local navigation object (e.g. from NotificationsScreen) */
  navigation?: any;
  /** Optional user override (defaults to Redux auth user) */
  user?: any;
};

const ACTIVE_TRIP_STATUSES = new Set([
  'REQUESTED',
  'SEARCHING',
  'ACCEPTED',
  'DRIVER_ARRIVING',
  'ARRIVED',
  'STARTED',
  'IN_PROGRESS',
]);

/**
 * Canonical notification router shared by:
 * - OS push notification taps (warm + cold-start) in AppNavigator
 * - In-app bell inbox taps in NotificationsScreen
 * - In-app floating banner taps in NotificationToast
 */
export const routeNotificationData = async (
  rawData: Record<string, any> | undefined | null,
  options: NotificationRouteOptions = {}
): Promise<boolean> => {
  if (!rawData || typeof rawData !== 'object') return false;

  const state = store.getState();
  const user = options.user ?? (state.auth.user as any);
  const myId = String(user?.id ?? '');
  const isDriver = String(user?.userType ?? '').toUpperCase() === 'DRIVER';
  const isAdmin = isAdminPhone(String(user?.phoneNumber ?? ''));

  const go = (screen: string, params?: Record<string, any>): boolean => {
    if (options.navigation?.navigate) {
      try {
        if (screen === '__TAB_HOME__') {
          options.navigation.navigate('Tabs', { screen: 'Home' });
          return true;
        }
        if (screen === '__TAB_ACCEPT__') {
          options.navigation.navigate('Tabs', { screen: 'Accept' });
          return true;
        }
        if (screen === 'DriverEarnings' || screen === 'Earnings') {
          options.navigation.navigate('Tabs', { screen: 'Earnings' });
          return true;
        }
        options.navigation.navigate(screen, params);
        return true;
      } catch {
        // Fallback to global navigation ref if local stack cannot resolve route
      }
    }
    return navigateViaGlobalRef(screen, params);
  };

  const kind = String(rawData.kind ?? '').trim().toLowerCase();
  const type = String(rawData.type ?? '').trim().toLowerCase();
  const bookingId = rawData.bookingId ? String(rawData.bookingId).trim() : '';
  const threadUserId = rawData.threadUserId ? String(rawData.threadUserId).trim() : '';

  // ── 1. Admin: OTP / SMS delivery failure (MSG91 webhook) ───────────────────
  if (kind === 'admin_otp_failed') {
    const phone = String(rawData.phone || 'Unknown');
    const status = String(rawData.status || 'FAILED');
    const reason = String(rawData.reason || 'Delivery failed');
    const reqId = String(rawData.requestId || '—');
    const campaign = String(rawData.campaignName || '');
    const details = [
      `Phone: ${phone}`,
      `Status: ${status}`,
      `Reason: ${reason}`,
      `Request ID: ${reqId}`,
      campaign ? `Campaign: ${campaign}` : null,
    ]
      .filter(Boolean)
      .join('\n');

    // If tapped from OS push tray, open Notifications screen first so alert has context
    if (!options.navigation) {
      go('Notifications');
    }
    showAlert('OTP Delivery Failed', details);
    return true;
  }

  // ── 2. Admin: new booking / withdrawal alerts ──────────────────────────────
  if (type === 'admin_new_booking') {
    return go('AdminBookings');
  }
  if (kind === 'admin_withdrawal_request') {
    return go('AdminWithdrawalRequests');
  }
  if (kind === 'admin_driver_verification') {
    return go('AdminDriverVerifications');
  }

  // ── 3. Driver payout / wallet notifications ────────────────────────────────
  if (
    kind === 'payout_approved' ||
    kind === 'payout_rejected' ||
    kind === 'driver_cancellation_credit' ||
    kind === 'driver_refund_created' ||
    kind === 'driver_refund_paid'
  ) {
    return go('DriverWallet');
  }

  // ── 4. Customer wallet cashback ────────────────────────────────────────────
  if (type === 'wallet_cashback' || kind === 'wallet_cashback') {
    return go('CustomerWallet');
  }

  // ── 5. Referrals ───────────────────────────────────────────────────────────
  if (
    kind === 'referral_milestone' ||
    kind === 'referral_progress' ||
    kind === 'referral_reward'
  ) {
    return go('Referral');
  }

  // ── 6. Support chat (trip, onboarding, or general) ─────────────────────────
  if (kind === 'support_chat' && bookingId) {
    const resolvedThreadUserId = threadUserId || (!isAdmin ? myId : '');
    const title = bookingId.startsWith('onboarding:')
      ? 'Onboarding Help'
      : bookingId.startsWith('general:')
        ? 'DriveGaadi Support'
        : 'Trip Support';
    return go('SupportChat', {
      bookingId,
      ...(resolvedThreadUserId ? { threadUserId: resolvedThreadUserId } : {}),
      title,
    });
  }

  // ── 7. Booking chat (customer ↔ driver) ────────────────────────────────────
  if (kind === 'chat' && bookingId) {
    let userType: 'customer' | 'driver' =
      rawData.recipientRole === 'driver' ? 'driver' : 'customer';
    let otherName =
      typeof rawData.senderName === 'string' && rawData.senderName.trim()
        ? rawData.senderName.trim()
        : userType === 'driver'
          ? 'Customer'
          : 'Driver';

    try {
      const raw = await getBookingDetails(bookingId);
      if (raw?.id) {
        store.dispatch(setCurrentBooking(raw as any));
        const isDrv = String((raw as any)?.driverId ?? (raw as any)?.driver?.id ?? '') === myId;
        userType = isDrv ? 'driver' : 'customer';
        const other = isDrv ? (raw as any)?.customer : (raw as any)?.driver;
        const resolved = [other?.firstName, other?.lastName].filter(Boolean).join(' ').trim();
        if (resolved) otherName = resolved;
      }
    } catch {
      // Navigate directly using push metadata if fetch fails
    }

    return go('Chat', { bookingId, userType, otherName });
  }

  // ── 8. SOS / Emergency ─────────────────────────────────────────────────────
  if (kind === 'sos') {
    const mapsLink = typeof rawData.mapsLink === 'string' ? rawData.mapsLink.trim() : '';
    if (isAdmin && mapsLink && !bookingId) {
      showAlert('SOS Emergency Alert', 'Open the user’s live location on Maps or view Live Bookings.', [
        { text: 'Live Bookings', onPress: () => go('AdminBookings') },
        { text: 'Open Maps', onPress: () => void Linking.openURL(mapsLink).catch(() => {}) },
      ]);
      return true;
    }
    if (bookingId) {
      try {
        const raw = await getBookingDetails(bookingId);
        if (raw?.id) store.dispatch(setCurrentBooking(raw as any));
      } catch {}
      return go('Tracking', { bookingId });
    }
    if (mapsLink) {
      void Linking.openURL(mapsLink).catch(() => {});
      return true;
    }
    return go('EmergencyContacts');
  }

  // ── 9. Driver booking offers ───────────────────────────────────────────────
  if ((kind === 'booking_offer' || kind === 'favorite_booking_offer' || kind === 'booking_request') && bookingId) {
    try {
      const raw = await getBookingDetails(bookingId);
      const status = String((raw as any)?.status || '').toUpperCase();
      if (raw?.id && (status === 'REQUESTED' || status === 'SEARCHING')) {
        const pLat = Number((raw as any)?.pickupLocationLat ?? (raw as any)?.pickupLatitude);
        const pLng = Number((raw as any)?.pickupLocationLng ?? (raw as any)?.pickupLongitude);
        const dLatRaw = (raw as any)?.dropLocationLat ?? (raw as any)?.dropLatitude;
        const dLngRaw = (raw as any)?.dropLocationLng ?? (raw as any)?.dropLongitude;
        const dLat = dLatRaw !== undefined && dLatRaw !== null ? Number(dLatRaw) : NaN;
        const dLng = dLngRaw !== undefined && dLngRaw !== null ? Number(dLngRaw) : NaN;

        store.dispatch(
          addBookingRequest({
            id: String(raw.id),
            pickup: {
              address: (raw as any)?.pickupAddress,
              latitude: Number.isFinite(pLat) ? pLat : undefined,
              longitude: Number.isFinite(pLng) ? pLng : undefined,
            },
            drop: Number.isFinite(dLat) && Number.isFinite(dLng)
              ? { address: (raw as any)?.dropAddress, latitude: dLat, longitude: dLng }
              : null,
            fare: Number((raw as any)?.totalAmount || 0),
            vehicleType: (raw as any)?.vehicleType,
            transmissionType: (raw as any)?.transmissionType,
            tripType: (raw as any)?.tripType,
            outstationTripType: (raw as any)?.outstationTripType,
            requestedHours: (raw as any)?.requestedHours,
            scheduledTime: (raw as any)?.scheduledTime,
            createdAt: String((raw as any)?.createdAt || new Date().toISOString()),
          })
        );
        return go('DriverBookingRequestDetails', { bookingId: String(raw.id) });
      }
      if (raw?.id && String((raw as any)?.driverId ?? '') === myId && ACTIVE_TRIP_STATUSES.has(status)) {
        store.dispatch(setCurrentBooking(raw as any));
        return go('Tracking', { bookingId: String(raw.id) });
      }
    } catch {
      // Fallback to driver Accept tab where live available list loads
    }
    return go('__TAB_ACCEPT__');
  }

  // ── 10. Cancelled bookings ─────────────────────────────────────────────────
  if (kind === 'booking_cancelled' && bookingId) {
    return go('BookingDetails', { bookingId });
  }

  // ── 11. Active / status / fare / payment / driver-cancelled bookings ───────
  if (
    bookingId &&
    [
      'booking_status',
      'booking_accepted',
      'booking_driver_cancelled',
      'fare_updated',
      'payment_confirmed',
    ].includes(kind)
  ) {
    try {
      const raw = await getBookingDetails(bookingId);
      if (raw?.id) {
        const status = String((raw as any)?.status || '').toUpperCase();
        const payStatus = String((raw as any)?.paymentStatus || '').toUpperCase();
        const isFinishedAndPaid = status === 'COMPLETED' && payStatus === 'PAID';
        const isCancelled = status === 'CANCELLED';

        if (isFinishedAndPaid || isCancelled) {
          return go('BookingDetails', { bookingId: String(raw.id) });
        }
        store.dispatch(setCurrentBooking(raw as any));
        return go('Tracking', { bookingId: String(raw.id) });
      }
    } catch {}
    return go('Tracking', { bookingId });
  }

  // ── 12. Welcome notification ───────────────────────────────────────────────
  if (kind === 'welcome') {
    return go(isDriver ? '__TAB_ACCEPT__' : '__TAB_HOME__');
  }

  // ── 13. Any bookingId fallback ─────────────────────────────────────────────
  if (bookingId) {
    return go('BookingDetails', { bookingId });
  }

  // ── 14. Allowlisted screen fallback ────────────────────────────────────────
  const explicitScreen = typeof rawData.screen === 'string' ? rawData.screen.trim() : '';
  if (explicitScreen && ALLOWED_SCREENS.has(explicitScreen)) {
    return go(explicitScreen, rawData.params && typeof rawData.params === 'object' ? rawData.params : undefined);
  }

  return false;
};
