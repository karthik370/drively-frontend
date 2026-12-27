import { createSlice, PayloadAction } from '@reduxjs/toolkit';
import { Booking } from '../../types';
import { logout, loadUser } from './authSlice';

export type ChatMessageItem = {
  id: string;
  bookingId: string;
  senderId: string | null;
  clientMessageId?: string | null;
  message: string;
  timestamp: string;
  readAt?: string | null;
  status?: 'sending' | 'sent' | 'read' | 'failed';
};

interface BookingState {
  currentBooking: Booking | null;
  bookingHistory: Booking[];
  bookingRequests: Array<{
    id: string;
    pickup?: { address?: string; latitude?: number; longitude?: number };
    drop?: { address?: string; latitude?: number; longitude?: number } | null;
    distanceKm?: number;
    etaMin?: number;
    fare?: number;
    vehicleType?: string;
    transmissionType?: string;
    tripType?: string;
    outstationTripType?: string;
    requestedHours?: number;
    scheduledTime?: string;
    createdAt: string;
  }>;
  isLoading: boolean;
  error: string | null;
  chatMessages: Record<string, ChatMessageItem[]>;
}

const initialState: BookingState = {
  currentBooking: null,
  bookingHistory: [],
  bookingRequests: [],
  isLoading: false,
  error: null,
  chatMessages: {},
};

const bookingSlice = createSlice({
  name: 'booking',
  initialState,
  reducers: {
    setCurrentBooking: (state, action: PayloadAction<Booking>) => {
      state.currentBooking = action.payload;
    },
    clearCurrentBooking: (state) => {
      state.currentBooking = null;
    },
    updateBookingStatus: (state, action: PayloadAction<{ id: string; status: string }>) => {
      if (state.currentBooking && state.currentBooking.id === action.payload.id) {
        state.currentBooking.status = action.payload.status as any;
      }
    },
    updateBookingOtp: (state, action: PayloadAction<{ id: string; otp: string | null }>) => {
      if (state.currentBooking && state.currentBooking.id === action.payload.id) {
        (state.currentBooking as any).otp = action.payload.otp;
      }
    },
    updateBookingCustomerRating: (state, action: PayloadAction<{ id: string; rating: number; review?: string | null }>) => {
      if (state.currentBooking && state.currentBooking.id === action.payload.id) {
        (state.currentBooking as any).customerRating = action.payload.rating;
        (state.currentBooking as any).customerReview = action.payload.review ?? null;
      }
    },
    updateBookingFare: (
      state,
      action: PayloadAction<{ id: string; totalAmount?: number; discountAmount?: number; pricingBreakdown?: any }>
    ) => {
      if (!state.currentBooking) return;
      if (state.currentBooking.id !== action.payload.id) return;

      if (typeof action.payload.totalAmount === 'number') {
        state.currentBooking.totalAmount = action.payload.totalAmount;
      }
      if (typeof action.payload.discountAmount === 'number') {
        (state.currentBooking as any).discountAmount = action.payload.discountAmount;
      }
      if (action.payload.pricingBreakdown !== undefined) {
        (state.currentBooking as any).pricingBreakdown = action.payload.pricingBreakdown;
      }
    },
    updateBookingPayment: (
      state,
      action: PayloadAction<{
        id: string;
        paymentStatus: string;
        paymentMethod?: string;
        paymentId?: string | null;
        totalAmount?: number;
      }>
    ) => {
      if (!state.currentBooking) return;
      if (state.currentBooking.id !== action.payload.id) return;

      (state.currentBooking as any).paymentStatus = action.payload.paymentStatus;
      if (action.payload.paymentMethod) {
        state.currentBooking.paymentMethod = action.payload.paymentMethod as any;
      }
      if (action.payload.paymentId !== undefined) {
        (state.currentBooking as any).paymentId = action.payload.paymentId;
      }
      if (typeof action.payload.totalAmount === 'number') {
        state.currentBooking.totalAmount = action.payload.totalAmount;
      }
    },
    setDriverInfo: (state, action: PayloadAction<{ bookingId: string; driver: any }>) => {
      if (state.currentBooking && state.currentBooking.id === action.payload.bookingId) {
        (state.currentBooking as any).driver = action.payload.driver;
      }
    },
    addBookingRequest: (state, action: PayloadAction<any>) => {
      const bookingId = String(action.payload?.bookingId ?? action.payload?.id ?? '');
      if (!bookingId) return;

      const existing = state.bookingRequests.find((r) => r.id === bookingId);
      if (existing) {
        // Booking already in list (added by socket). Merge/update fields that
        // may be missing or stale — primarily fare, which the poll has as a DB value.
        const newFare = typeof action.payload?.fare === 'number' ? action.payload.fare : undefined;
        if (typeof newFare === 'number' && newFare > 0 && !existing.fare) {
          existing.fare = newFare;
        }
        return; // don't re-add, don't re-trigger haptic in BookingRequestCard
      }

      state.bookingRequests.unshift({
        id: bookingId,
        pickup: action.payload?.pickup,
        drop: action.payload?.drop ?? null,
        distanceKm: typeof action.payload?.distanceKm === 'number' ? action.payload.distanceKm : undefined,
        etaMin: typeof action.payload?.etaMin === 'number' ? action.payload.etaMin : undefined,
        fare: typeof action.payload?.fare === 'number' ? action.payload.fare : undefined,
        vehicleType: typeof action.payload?.vehicleType === 'string' ? action.payload.vehicleType : undefined,
        transmissionType: typeof action.payload?.transmissionType === 'string' ? action.payload.transmissionType : undefined,
        tripType: typeof action.payload?.tripType === 'string' ? action.payload.tripType : undefined,
        outstationTripType: typeof action.payload?.outstationTripType === 'string' ? action.payload.outstationTripType : undefined,
        requestedHours: typeof action.payload?.requestedHours === 'number' ? action.payload.requestedHours : undefined,
        scheduledTime: typeof action.payload?.scheduledTime === 'string' ? action.payload.scheduledTime : undefined,
        // Use server createdAt if the backend sends it (needed for the driver-online-timestamp
        // notification guard in BookingRequestCard). Fall back to local time if missing.
        createdAt: typeof action.payload?.createdAt === 'string' ? action.payload.createdAt : new Date().toISOString(),
      });
      state.bookingRequests = state.bookingRequests.slice(0, 30);
    },
    removeBookingRequest: (state, action: PayloadAction<string>) => {
      state.bookingRequests = state.bookingRequests.filter((r) => r.id !== action.payload);
    },
    clearBookingRequests: (state) => {
      state.bookingRequests = [];
    },
    setBookingHistory: (state, action: PayloadAction<Booking[]>) => {
      state.bookingHistory = action.payload;
    },
    setLoading: (state, action: PayloadAction<boolean>) => {
      state.isLoading = action.payload;
    },
    setError: (state, action: PayloadAction<string | null>) => {
      state.error = action.payload;
    },
    addChatMessage: (
      state,
      action: PayloadAction<ChatMessageItem>
    ) => {
      const { bookingId, ...msg } = action.payload;
      if (!bookingId || !msg.message) return;
      if (!state.chatMessages[bookingId]) {
        state.chatMessages[bookingId] = [];
      }
      const msgs = state.chatMessages[bookingId];
      // Deduplicate by authoritative id OR optimistic clientMessageId
      const existingIdx = msgs.findIndex(
        (m) =>
          m.id === msg.id ||
          (Boolean(msg.clientMessageId) &&
            (m.clientMessageId === msg.clientMessageId || m.id === msg.clientMessageId)) ||
          (Boolean(m.clientMessageId) && m.clientMessageId === msg.id)
      );
      if (existingIdx >= 0) {
        const prev = msgs[existingIdx];
        const nextReadAt = msg.readAt ?? prev.readAt ?? null;
        const nextStatus = nextReadAt
          ? 'read'
          : msg.status ?? (prev.status === 'read' ? 'read' : 'sent');
        msgs[existingIdx] = {
          ...prev,
          ...msg,
          bookingId,
          clientMessageId: msg.clientMessageId ?? prev.clientMessageId ?? null,
          readAt: nextReadAt,
          status: nextStatus,
        };
      } else {
        msgs.push({
          bookingId,
          ...msg,
          clientMessageId: msg.clientMessageId ?? null,
          readAt: msg.readAt ?? null,
          status: msg.readAt ? 'read' : msg.status ?? 'sent',
        });
      }
      msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      if (msgs.length > 200) {
        state.chatMessages[bookingId] = msgs.slice(-200);
      }
    },
    mergeChatMessages: (
      state,
      action: PayloadAction<{ bookingId: string; messages: ChatMessageItem[] }>
    ) => {
      const { bookingId, messages } = action.payload;
      if (!bookingId || !Array.isArray(messages)) return;
      if (!state.chatMessages[bookingId]) {
        state.chatMessages[bookingId] = [];
      }
      const msgs = state.chatMessages[bookingId];
      for (const incoming of messages) {
        if (!incoming?.id || !incoming?.message) continue;
        const existingIdx = msgs.findIndex(
          (m) =>
            m.id === incoming.id ||
            (Boolean(incoming.clientMessageId) &&
              (m.clientMessageId === incoming.clientMessageId || m.id === incoming.clientMessageId))
        );
        if (existingIdx >= 0) {
          const prev = msgs[existingIdx];
          const nextReadAt = incoming.readAt ?? prev.readAt ?? null;
          msgs[existingIdx] = {
            ...prev,
            ...incoming,
            bookingId,
            clientMessageId: incoming.clientMessageId ?? prev.clientMessageId ?? null,
            readAt: nextReadAt,
            status: nextReadAt ? 'read' : 'sent',
          };
        } else {
          msgs.push({
            ...incoming,
            bookingId,
            clientMessageId: incoming.clientMessageId ?? null,
            readAt: incoming.readAt ?? null,
            status: incoming.readAt ? 'read' : 'sent',
          });
        }
      }
      msgs.sort((a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime());
      if (msgs.length > 200) {
        state.chatMessages[bookingId] = msgs.slice(-200);
      }
    },
    markBookingChatRead: (
      state,
      action: PayloadAction<{ bookingId: string; readerId: string; readAt: string }>
    ) => {
      const { bookingId, readerId, readAt } = action.payload;
      const msgs = state.chatMessages[bookingId];
      if (!msgs) return;
      for (const m of msgs) {
        if (m.senderId && m.senderId !== readerId && !m.readAt) {
          m.readAt = readAt;
          m.status = 'read';
        }
      }
    },
    updateChatMessageStatus: (
      state,
      action: PayloadAction<{ bookingId: string; id: string; status: 'sending' | 'sent' | 'read' | 'failed' }>
    ) => {
      const msgs = state.chatMessages[action.payload.bookingId];
      if (!msgs) return;
      const target = msgs.find((m) => m.id === action.payload.id || m.clientMessageId === action.payload.id);
      if (target && target.status !== 'read') {
        target.status = action.payload.status;
      }
    },
    clearChatMessages: (state, action: PayloadAction<string>) => {
      delete state.chatMessages[action.payload];
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(logout.pending, (state) => {
        state.currentBooking = null;
        state.bookingRequests = [];
        state.chatMessages = {};
      })
      .addCase(logout.fulfilled, (state) => {
        state.currentBooking = null;
        state.bookingRequests = [];
        state.chatMessages = {};
      })
      .addCase(logout.rejected, (state) => {
        state.currentBooking = null;
        state.bookingRequests = [];
        state.chatMessages = {};
      })
      .addCase(loadUser.rejected, (state) => {
        state.currentBooking = null;
        state.bookingRequests = [];
      });
  },
});

export const {
  setCurrentBooking,
  clearCurrentBooking,
  updateBookingStatus,
  updateBookingOtp,
  updateBookingCustomerRating,
  updateBookingFare,
  updateBookingPayment,
  setDriverInfo,
  addBookingRequest,
  removeBookingRequest,
  clearBookingRequests,
  setBookingHistory,
  setLoading,
  setError,
  addChatMessage,
  mergeChatMessages,
  markBookingChatRead,
  updateChatMessageStatus,
  clearChatMessages,
} = bookingSlice.actions;

export default bookingSlice.reducer;
