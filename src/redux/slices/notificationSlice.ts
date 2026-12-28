import { createSlice, PayloadAction } from '@reduxjs/toolkit';

export type NotificationType =
  | 'success'
  | 'info'
  | 'warning'
  | 'error'
  | 'booking_request'
  | 'support_chat'
  | 'chat'
  | 'BOOKING'
  | 'PAYMENT'
  | 'PROMOTION'
  | 'SYSTEM'
  | 'SAFETY'
  | 'DRIVER_UPDATE'
  | 'DOCUMENT_UPDATE';

export type AppNotification = {
  id: string;
  type: NotificationType;
  title?: string;
  message: string;
  createdAt: string;
  isRead?: boolean;
  bookingId?: string;
  supportThreadUserId?: string;
  data?: Record<string, any>;
  persisted?: boolean;
};

type NotificationState = {
  items: AppNotification[];
};

const initialState: NotificationState = {
  items: [],
};

const notificationSlice = createSlice({
  name: 'notification',
  initialState,
  reducers: {
    addNotification: (
      state,
      action: PayloadAction<{
        id?: string;
        type: NotificationType;
        title?: string;
        message: string;
        bookingId?: string;
        supportThreadUserId?: string;
        data?: Record<string, any>;
        createdAt?: string;
        isRead?: boolean;
        persisted?: boolean;
      }>
    ) => {
      const id = action.payload.id || `${Date.now()}-${Math.random().toString(16).slice(2)}`;
      if (state.items.some((n) => n.id === id)) return;
      state.items.unshift({
        id,
        type: action.payload.type,
        title: action.payload.title,
        message: action.payload.message,
        bookingId: action.payload.bookingId || (action.payload.data?.bookingId ? String(action.payload.data.bookingId) : undefined),
        supportThreadUserId:
          action.payload.supportThreadUserId ||
          (action.payload.data?.threadUserId ? String(action.payload.data.threadUserId) : undefined),
        data: action.payload.data,
        isRead: action.payload.isRead ?? false,
        persisted: action.payload.persisted ?? false,
        createdAt: action.payload.createdAt || new Date().toISOString(),
      });
      state.items = state.items.slice(0, 60);
    },
    setNotifications: (state, action: PayloadAction<AppNotification[]>) => {
      // Keep recent ephemeral live socket notifications that haven't hit DB yet
      const incoming = action.payload || [];
      const incomingIds = new Set(incoming.map((n) => n.id));
      const transient = state.items.filter(
        (n) => !n.persisted && !incomingIds.has(n.id) && ['booking_request', 'support_chat', 'chat'].includes(String(n.type))
      );
      state.items = [...transient, ...incoming]
        .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
        .slice(0, 60);
    },
    markNotificationReadLocal: (state, action: PayloadAction<string>) => {
      const target = state.items.find((n) => n.id === action.payload);
      if (target) target.isRead = true;
    },
    markAllNotificationsReadLocal: (state) => {
      state.items.forEach((n) => {
        n.isRead = true;
      });
    },
    removeNotification: (state, action: PayloadAction<string>) => {
      state.items = state.items.filter((n) => n.id !== action.payload);
    },
    clearNotifications: (state) => {
      state.items = [];
    },
  },
});

export const {
  addNotification,
  setNotifications,
  markNotificationReadLocal,
  markAllNotificationsReadLocal,
  removeNotification,
  clearNotifications,
} = notificationSlice.actions;

export default notificationSlice.reducer;
