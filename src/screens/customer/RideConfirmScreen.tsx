import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ActivityIndicator,
  Alert,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import MapView, { Marker, Polyline } from 'react-native-maps';
import * as Location from 'expo-location';
import DateTimePicker, { DateTimePickerEvent } from '@react-native-community/datetimepicker';
import { G } from '../../constants/glassStyles';

import api, { getWalletBalance, getDiscountPreview, type DiscountPreview } from '../../services/api';
import PaymentMethodSelector, { type PaymentOption } from '../../components/customer/PaymentMethodSelector';
import { useAppDispatch, useAppSelector } from '../../redux/store';
import { BookingStatus, PaymentMethod, TransmissionType, TripType, VehicleType } from '../../types';
import { decodePolyline } from '../../utils/decodePolyline';
import { setCurrentBooking } from '../../redux/slices/bookingSlice';
import { calculateRoute, getActiveBooking, getNearbyDrivers, type NearbyDriver, validatePromoCode } from '../../services/api';
import {
  setDropAddress,
  setDropLocation,
  setPickupAddress,
  setPickupLocation,
  setUserLocation,
} from '../../redux/slices/locationSlice';
import { showAlert } from '../../components/common/CustomAlert';
import { NearbyDriverMarker } from '../../components/maps/DriverMarker';
import LocationMarker from '../../components/maps/LocationMarker';

type Props = {
  navigation: any;
  route?: any;
};

const distanceApproxMeters = (a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) => {
  const dLat = a.latitude - b.latitude;
  const dLng = a.longitude - b.longitude;
  return Math.sqrt(dLat * dLat + dLng * dLng) * 111_000;
};

const HYDERABAD_ORR_POLYGON: Array<{ lat: number; lng: number }> = [
  { lat: 17.4269, lng: 78.3425 },
  { lat: 17.485, lng: 78.285 },
  { lat: 17.534, lng: 78.265 },
  { lat: 17.58, lng: 78.31 },
  { lat: 17.61, lng: 78.38 },
  { lat: 17.625, lng: 78.48 },
  { lat: 17.61, lng: 78.56 },
  { lat: 17.56, lng: 78.64 },
  { lat: 17.49, lng: 78.68 },
  { lat: 17.42, lng: 78.69 },
  { lat: 17.35, lng: 78.67 },
  { lat: 17.29, lng: 78.63 },
  { lat: 17.24, lng: 78.57 },
  { lat: 17.21, lng: 78.49 },
  { lat: 17.2, lng: 78.42 },
  { lat: 17.24, lng: 78.38 },
  { lat: 17.3233, lng: 78.376 },
  { lat: 17.39, lng: 78.35 },
  { lat: 17.42, lng: 78.35 },
];

const isPointInPolygon = (lat: number, lng: number, polygon: Array<{ lat: number; lng: number }>) => {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
  if (!Array.isArray(polygon) || polygon.length < 3) return false;

  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].lng;
    const yi = polygon[i].lat;
    const xj = polygon[j].lng;
    const yj = polygon[j].lat;

    const intersect = yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
};

type RouteInfo = {
  polyline: { latitude: number; longitude: number }[];
  distanceMeters: number;
  durationSeconds: number;
  oneWayCharge?: number | null;
};

const withTimeout = async <T,>(promise: Promise<T>, ms: number): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | null = null;
  const timeout = new Promise<T>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('timeout')), ms);
  });

  try {
    return (await Promise.race([promise, timeout])) as T;
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

const RideConfirmScreen = ({ navigation, route }: Props) => {
  const dispatch = useAppDispatch();
  const { user } = useAppSelector((s) => s.auth);
  const { pickupLocation, pickupAddress, dropLocation, dropAddress } = useAppSelector((s) => s.location);

  const LOCAL_PACKAGES = useMemo(() => [1, 2, 3, 4, 5, 6, 7, 8], []);

  // ── Screen-ready gate: defer heavy work until navigation transition completes ──
  const [screenReady, setScreenReady] = useState(false);
  useEffect(() => {
    let cancelled = false;
    const markReady = () => {
      if (!cancelled) setScreenReady(true);
    };
    if (typeof requestIdleCallback === 'function') {
      const id = requestIdleCallback(markReady);
      return () => {
        cancelled = true;
        if (typeof cancelIdleCallback === 'function') cancelIdleCallback(id);
      };
    }
    const timer = setTimeout(markReady, 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const [isLoadingRoute, setIsLoadingRoute] = useState(false);
  const [routeInfo, setRouteInfo] = useState<RouteInfo | null>(null);
  const [tripType, setTripType] = useState<TripType | null>(null);
  const [outstationTripType, setOutstationTripType] = useState<'ROUND_TRIP' | 'ONE_WAY'>('ROUND_TRIP');
  const [vehicleType, setVehicleType] = useState<VehicleType>(VehicleType.CAR);
  const [transmissionType, setTransmissionType] = useState<TransmissionType>(TransmissionType.MANUAL);
  const [requestedHours, setRequestedHours] = useState<number>(1);
  const [hoursInputText, setHoursInputText] = useState<string>('1');
  const [promoCode, setPromoCode] = useState<string>('');
  const [promoInfo, setPromoInfo] = useState<{
    code: string;
    discountAmount: number;
    walletCashback: number;
    finalAmount: number;
  } | null>(null);
  const [isApplyingPromo, setIsApplyingPromo] = useState(false);
  const [requireExperienced, setRequireExperienced] = useState(false);
  const [useWallet, setUseWallet] = useState(false);
  const [mapSelectTarget, setMapSelectTarget] = useState<'pickup' | 'drop'>('pickup');
  const [isPicking, setIsPicking] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [nearbyDrivers, setNearbyDrivers] = useState<NearbyDriver[]>([]);
  const nearbyFetchRef = useRef<{ inFlight: boolean }>({ inFlight: false });

  const [paymentMethod, setPaymentMethod] = useState<PaymentOption>('CASH');
  const [walletBalance, setWalletBalance] = useState<number>(0);

  const [discountPreview, setDiscountPreview] = useState<DiscountPreview | null>(null);

  const [timingMode, setTimingMode] = useState<'NOW' | 'SCHEDULED'>('NOW');
  const [scheduledTime, setScheduledTime] = useState<Date | null>(null);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [pendingScheduleTime, setPendingScheduleTime] = useState<Date | null>(null);
  const [androidPickerMode, setAndroidPickerMode] = useState<'date' | 'time' | null>(null);
  const [showFareModal, setShowFareModal] = useState(false);

  useEffect(() => {
    let alive = true;
    getWalletBalance()
      .then((b) => { if (alive) setWalletBalance(Number(b?.balance || 0)); })
      .catch(() => { });
    return () => { alive = false; };
  }, []);

  const minScheduledTime = useMemo(() => new Date(Date.now() + 90 * 60 * 1000), [showScheduleModal, timingMode]);

  useEffect(() => {
    if (!pickupLocation) {
      setNearbyDrivers([]);
      return;
    }

    let mounted = true;
    let timer: ReturnType<typeof setInterval> | null = null;

    const run = async () => {
      if (!mounted) return;
      if (!pickupLocation) return;
      if (nearbyFetchRef.current.inFlight) return;

      nearbyFetchRef.current.inFlight = true;
      try {
        const res = await getNearbyDrivers(pickupLocation.latitude, pickupLocation.longitude, 6);
        if (!mounted) return;
        setNearbyDrivers(Array.isArray(res) ? res : []);
      } catch {
        if (!mounted) return;
        setNearbyDrivers([]);
      } finally {
        nearbyFetchRef.current.inFlight = false;
      }
    };

    run();
    timer = setInterval(run, 6000);

    return () => {
      mounted = false;
      if (timer) clearInterval(timer);
    };
  }, [pickupLocation?.latitude, pickupLocation?.longitude]);

  const formatDateTime = useCallback((d: Date) => {
    const dd = String(d.getDate()).padStart(2, '0');
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const yyyy = d.getFullYear();
    let hh = d.getHours();
    const ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12;
    if (hh === 0) hh = 12;
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd}/${mm}/${yyyy} • ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
  }, []);

  const schedulePickerDate = useMemo(() => {
    if (pendingScheduleTime) return pendingScheduleTime;
    if (scheduledTime) return scheduledTime;
    return new Date(minScheduledTime.getTime());
  }, [minScheduledTime, pendingScheduleTime, scheduledTime]);

  const isScheduleSelectionValid = useMemo(() => {
    // 60s tolerance to prevent race condition when modal opens and minScheduledTime recalculates
    return schedulePickerDate.getTime() >= minScheduledTime.getTime() - 60_000;
  }, [minScheduledTime, schedulePickerDate]);

  const formatScheduleButtonTime = useCallback((d: Date) => {
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const dd = String(d.getDate()).padStart(2, '0');
    const mon = months[d.getMonth()] ?? '';
    let hh = d.getHours();
    const ampm = hh >= 12 ? 'PM' : 'AM';
    hh = hh % 12;
    if (hh === 0) hh = 12;
    const min = String(d.getMinutes()).padStart(2, '0');
    return `${dd} ${mon}, ${String(hh).padStart(2, '0')}:${min} ${ampm}`;
  }, []);

  useEffect(() => {
    const initial = route?.params?.serviceType as any;
    if (String(initial).toUpperCase() === 'SCHEDULE') {
      setTimingMode('SCHEDULED');
    }
  }, [route?.params?.serviceType]);

  useEffect(() => {
    if (timingMode === 'NOW') {
      setScheduledTime(null);
      return;
    }

    const current = scheduledTime;
    if (!current || current.getTime() < minScheduledTime.getTime()) {
      setScheduledTime(new Date(minScheduledTime.getTime()));
    }
  }, [minScheduledTime, scheduledTime, timingMode]);

  const mapRef = useRef<MapView | null>(null);
  const lastCameraKeyRef = useRef<string | null>(null);
  const lastCameraTsRef = useRef<number>(0);
  const lastCameraCenterRef = useRef<{ latitude: number; longitude: number } | null>(null);
  const lastServiceAlertKeyRef = useRef<string | null>(null);

  const isSingleLocationRoundTrip = tripType === TripType.ROUND_TRIP;

  const canConfirm =
    Boolean(tripType) && (isSingleLocationRoundTrip ? Boolean(pickupLocation) : Boolean(pickupLocation && dropLocation));

  const effectiveDropLocation = isSingleLocationRoundTrip ? pickupLocation : dropLocation;
  const effectiveDropAddress = isSingleLocationRoundTrip ? pickupAddress : dropAddress;

  const pickupInsideServiceArea = useMemo(() => {
    if (tripType !== TripType.ONE_WAY) return true;
    if (!pickupLocation) return true;
    return isPointInPolygon(pickupLocation.latitude, pickupLocation.longitude, HYDERABAD_ORR_POLYGON);
  }, [pickupLocation, tripType]);

  const dropInsideServiceArea = useMemo(() => {
    if (tripType !== TripType.ONE_WAY) return true;
    if (!dropLocation) return true;
    return isPointInPolygon(dropLocation.latitude, dropLocation.longitude, HYDERABAD_ORR_POLYGON);
  }, [dropLocation, tripType]);

  const isServiceable = useMemo(() => {
    if (tripType !== TripType.ONE_WAY) return true;
    if (!pickupLocation || !dropLocation) return true;
    return pickupInsideServiceArea && dropInsideServiceArea;
  }, [dropInsideServiceArea, dropLocation, pickupInsideServiceArea, pickupLocation, tripType]);

  useEffect(() => {
    if (tripType !== TripType.ONE_WAY) {
      lastServiceAlertKeyRef.current = null;
      return;
    }

    const pickupKey = pickupLocation
      ? `${pickupLocation.latitude.toFixed(5)},${pickupLocation.longitude.toFixed(5)}`
      : 'none';
    const dropKey = dropLocation ? `${dropLocation.latitude.toFixed(5)},${dropLocation.longitude.toFixed(5)}` : 'none';
    const alertKey = `${pickupKey}|${dropKey}|${pickupInsideServiceArea ? 'in' : 'out'}|${dropInsideServiceArea ? 'in' : 'out'}`;

    if (lastServiceAlertKeyRef.current === alertKey) return;

    if ((pickupLocation && !pickupInsideServiceArea) || (dropLocation && !dropInsideServiceArea)) {
      lastServiceAlertKeyRef.current = alertKey;
      showAlert('Not serviceable area', 'We will be available soon. Please choose locations within Hyderabad (ORR).');
    }
  }, [dropInsideServiceArea, dropLocation, pickupInsideServiceArea, pickupLocation, tripType]);

  useEffect(() => {
    const initial = route?.params?.serviceType as TripType | undefined;
    if (initial && Object.values(TripType).includes(initial)) {
      setTripType(initial);
    }
  }, [route?.params?.serviceType]);

  // ── Airport transfer handling ──
  useEffect(() => {
    const at = route?.params?.airportTransfer;
    if (!at) return;

    // Airport GPS coordinates
    const AIRPORT_COORDS: Record<string, { latitude: number; longitude: number }> = {
      HYD: { latitude: 17.2403, longitude: 78.4294 },
      BLR: { latitude: 13.1986, longitude: 77.7066 },
      DEL: { latitude: 28.5562, longitude: 77.1000 },
      BOM: { latitude: 19.0896, longitude: 72.8656 },
      MAA: { latitude: 12.9941, longitude: 80.1709 },
    };

    const coords = AIRPORT_COORDS[at.airportCode] || AIRPORT_COORDS.HYD;
    const label = at.addressLabel || `${at.airportCode} Airport`;

    setTripType(TripType.ONE_WAY);

    if (at.type === 'PICKUP') {
      // Airport pickup  → airport is pickup, user selects drop
      dispatch(setPickupLocation(coords));
      dispatch(setPickupAddress(label));
    } else {
      // Airport drop → user selects pickup, airport is drop
      dispatch(setDropLocation(coords));
      dispatch(setDropAddress(label));
    }
  }, [route?.params?.airportTransfer, dispatch]);

  useEffect(() => {
    if (!tripType) return;

    if (tripType === TripType.ONE_WAY) {
      if (!LOCAL_PACKAGES.includes(requestedHours)) setRequestedHours(1);
      return;
    }

    if (tripType === TripType.OUTSTATION) {
      if (requestedHours < 4) setRequestedHours(4);
      return;
    }

    if (requestedHours < 1) setRequestedHours(1);
  }, [LOCAL_PACKAGES, requestedHours, tripType]);

  useEffect(() => {
    if (tripType !== TripType.OUTSTATION) return;
    // Default: ROUND_TRIP starts at 12hrs, ONE_WAY starts at 4hrs
    setRequestedHours(outstationTripType === 'ONE_WAY' ? 4 : 12);
  }, [outstationTripType, tripType]);

  useEffect(() => {
    if (isSingleLocationRoundTrip && mapSelectTarget !== 'pickup') {
      setMapSelectTarget('pickup');
    }
  }, [isSingleLocationRoundTrip, mapSelectTarget]);

  useEffect(() => {
    if (!mapRef.current) return;
    if (isPicking) return;

    if (isSingleLocationRoundTrip && pickupLocation) {
      const key = `one:${pickupLocation.latitude.toFixed(5)},${pickupLocation.longitude.toFixed(5)}`;
      const now = Date.now();
      const prev = lastCameraCenterRef.current;
      const movedMeters = prev ? distanceApproxMeters(prev, pickupLocation) : Number.POSITIVE_INFINITY;
      if (lastCameraKeyRef.current === key && now - lastCameraTsRef.current < 900) {
        return;
      }
      if (now - lastCameraTsRef.current < 900 && Number.isFinite(movedMeters) && movedMeters < 30) {
        return;
      }
      lastCameraKeyRef.current = key;
      lastCameraTsRef.current = now;
      lastCameraCenterRef.current = { latitude: pickupLocation.latitude, longitude: pickupLocation.longitude };
      mapRef.current.animateToRegion(
        {
          latitude: pickupLocation.latitude,
          longitude: pickupLocation.longitude,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        },
        650
      );
      return;
    }

    if (pickupLocation && effectiveDropLocation) {
      const key = `fit:${pickupLocation.latitude.toFixed(5)},${pickupLocation.longitude.toFixed(5)}->${effectiveDropLocation.latitude.toFixed(
        5
      )},${effectiveDropLocation.longitude.toFixed(5)}`;
      const now = Date.now();
      if (lastCameraKeyRef.current === key && now - lastCameraTsRef.current < 900) {
        return;
      }
      lastCameraKeyRef.current = key;
      lastCameraTsRef.current = now;
      mapRef.current.fitToCoordinates([pickupLocation, effectiveDropLocation], {
        edgePadding: { top: 90, right: 70, bottom: 90, left: 70 },
        animated: true,
      });
      return;
    }

    const base = pickupLocation ?? effectiveDropLocation;
    if (!base) return;

    const key = `base:${base.latitude.toFixed(5)},${base.longitude.toFixed(5)}`;
    const now = Date.now();
    const prev = lastCameraCenterRef.current;
    const movedMeters = prev ? distanceApproxMeters(prev, base) : Number.POSITIVE_INFINITY;
    if (lastCameraKeyRef.current === key && now - lastCameraTsRef.current < 900) {
      return;
    }
    if (now - lastCameraTsRef.current < 900 && Number.isFinite(movedMeters) && movedMeters < 30) {
      return;
    }
    lastCameraKeyRef.current = key;
    lastCameraTsRef.current = now;
    lastCameraCenterRef.current = { latitude: base.latitude, longitude: base.longitude };

    mapRef.current.animateToRegion(
      {
        latitude: base.latitude,
        longitude: base.longitude,
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
      },
      650
    );
  }, [effectiveDropLocation, isPicking, isSingleLocationRoundTrip, pickupLocation]);

  const setTargetFromCoords = useCallback(
    async (target: 'pickup' | 'drop', coords: { latitude: number; longitude: number }) => {
      if (target === 'pickup') {
        dispatch(setPickupLocation(coords));
      } else {
        dispatch(setDropLocation(coords));
      }

      const items = await Location.reverseGeocodeAsync(coords);
      const a = items?.[0];
      const formatted = [a?.name, a?.street, a?.subregion, a?.city].filter(Boolean).join(', ');
      const text = formatted || 'Selected location';

      if (target === 'pickup') {
        dispatch(setPickupAddress(text));
      } else {
        dispatch(setDropAddress(text));
      }
    },
    [dispatch]
  );

  const onMapPress = useCallback(
    async (e: any) => {
      const coordinate = e?.nativeEvent?.coordinate;
      if (typeof coordinate?.latitude !== 'number' || typeof coordinate?.longitude !== 'number') return;

      setIsPicking(true);
      try {
        const target = isSingleLocationRoundTrip ? 'pickup' : mapSelectTarget;
        await setTargetFromCoords(target, {
          latitude: coordinate.latitude,
          longitude: coordinate.longitude,
        });
      } catch {
        showAlert('Map', 'Could not fetch address for that point.');
      } finally {
        setIsPicking(false);
      }
    },
    [isSingleLocationRoundTrip, mapSelectTarget, setTargetFromCoords]
  );

  const useCurrentLocation = useCallback(async () => {
    if (isPicking) return;
    setIsPicking(true);
    try {
      const servicesEnabled = await Location.hasServicesEnabledAsync();
      if (!servicesEnabled) {
        showAlert('Location services', 'Turn on GPS/location services to detect your current location');
        return;
      }

      const perm = await Location.getForegroundPermissionsAsync();
      let status = perm.status;
      if (status !== 'granted') {
        const req = await Location.requestForegroundPermissionsAsync();
        status = req.status;
      }

      if (status !== 'granted') {
        showAlert('Location permission', 'Enable location permission to detect your current location');
        return;
      }

      const last = await Location.getLastKnownPositionAsync();
      const lastCoords = last?.coords
        ? { latitude: last.coords.latitude, longitude: last.coords.longitude }
        : null;

      let coords: { latitude: number; longitude: number };
      if (lastCoords) {
        coords = lastCoords;
      } else {
        const pos = await withTimeout(
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
          12000
        );
        coords = { latitude: pos.coords.latitude, longitude: pos.coords.longitude };
      }

      dispatch(setUserLocation(coords));

      mapRef.current?.animateToRegion(
        {
          latitude: coords.latitude,
          longitude: coords.longitude,
          latitudeDelta: 0.02,
          longitudeDelta: 0.02,
        },
        650
      );

      const target = isSingleLocationRoundTrip ? 'pickup' : mapSelectTarget;
      await setTargetFromCoords(target, coords);
    } catch {
      showAlert('Location', 'Could not detect current location.');
    } finally {
      setIsPicking(false);
    }
  }, [dispatch, isPicking, isSingleLocationRoundTrip, mapSelectTarget, setTargetFromCoords]);

  const estimate = useMemo(() => {
    const km = routeInfo ? Math.max(0, routeInfo.distanceMeters / 1000) : 0;
    const min = routeInfo ? Math.max(0, routeInfo.durationSeconds / 60) : 0;
    const hours = Math.max(1, Math.round(requestedHours || 1));
    const taxesFee = 50;

    const isNightTime = (d: Date) => {
      const h = d.getHours();
      return h >= 22 || h < 6;
    };

    const overlapsNightWindow = (startTime: Date, durationHours: number) => {
      const startMs = startTime.getTime();
      const endMs = startMs + Math.max(1, durationHours) * 60 * 60 * 1000;
      const stepMs = 30 * 60 * 1000;
      for (let t = startMs; t <= endMs; t += stepMs) {
        if (isNightTime(new Date(t))) return true;
      }
      return false;
    };

    const startTime = timingMode === 'SCHEDULED' && scheduledTime ? scheduledTime : new Date();
    const routeSeconds = routeInfo ? Math.max(0, routeInfo.durationSeconds) : 0;

    const endSeconds = Math.max(routeSeconds, Math.round(hours * 3600));
    const endTime = new Date(startTime.getTime() + endSeconds * 1000);
    const nightChargeRaw = isNightTime(endTime) ? 200 : 0;
    const nightCharge = tripType === TripType.OUTSTATION ? 0 : nightChargeRaw;

    const EXPERIENCED_FEE = requireExperienced ? 75 : 0;

    if (!tripType) {
      return {
        distanceKm: km,
        durationMin: min,
        durationHours: hours,
        subtotal: 0,
        nightCharge,
        taxesFee,
        experiencedFee: EXPERIENCED_FEE,
        total: 0,
        label: '—',
      };
    }

    if (tripType === TripType.OUTSTATION) {
      if (outstationTripType === 'ROUND_TRIP') {
        const taxesFee = 89;
        const extraHourRate = 60;
        const allowed = [12, 16, 20, 24, 48, 72, 96, 120];
        const priceByHour: Record<number, number> = {
          12: 1499,
          16: 1739,
          20: 1979,
          24: 2219,
          48: 3659,
          72: 5099,
          96: 6539,
          120: 7979,
        };

        const chosen = allowed.reduce((best, h) => (Math.abs(h - hours) < Math.abs(best - hours) ? h : best), allowed[0]);
        const packageHours = chosen;
        const packagePrice = priceByHour[packageHours] ?? 1499;

        const extraHours = Math.max(0, hours - packageHours);
        const extraHourCharge = extraHours * extraHourRate;

        const extras = extraHourCharge;
        const subtotal = packagePrice + extras;
        const total = Math.round(subtotal + nightCharge + taxesFee);

        return {
          distanceKm: km,
          durationMin: min,
          durationHours: hours,
          packageHours,
          packagePrice,
          extras: Math.round(extras),
          subtotal: Math.round(subtotal),
          nightCharge,
          taxesFee,
          experiencedFee: EXPERIENCED_FEE,
          total: total + EXPERIENCED_FEE,
          label: 'Outstation Round Trip',
        };
      }

      const taxesFee = 109;
      const allowed = [4, 6, 8, 10, 12, 14, 16, 18];
      const priceByHour: Record<number, number> = {
        4: 1750, 6: 1750, 8: 1750, 10: 1750,
        12: 1750, 14: 1959, 16: 2159, 18: 2359,
      };
      const chosen = allowed.reduce((best, h) => (Math.abs(h - hours) < Math.abs(best - hours) ? h : best), allowed[0]);
      const packageHours = chosen;
      const packagePrice = priceByHour[packageHours] ?? 1800;

      const distanceFromPickupKm = km;
      const overThresholdKm = Math.max(0, distanceFromPickupKm - 200);
      const oneWayCharge = Math.round(overThresholdKm * 6);
      const extras = 0;
      const subtotal = packagePrice + oneWayCharge + extras;
      const baseTotal = Math.round(subtotal + nightCharge + taxesFee);
      const total = baseTotal + EXPERIENCED_FEE;

      return {
        distanceKm: km,
        durationMin: min,
        durationHours: hours,
        packageHours,
        packagePrice,
        oneWayCharge,
        extras,
        subtotal: Math.round(subtotal),
        nightCharge,
        taxesFee,
        experiencedFee: EXPERIENCED_FEE,
        total,
        label: 'Outstation One Way',
      };
    }

    if (tripType === TripType.ROUND_TRIP) {
      const getRoundTripPackagePrice = (hrs: number) => {
        const h = Math.max(1, Math.round(hrs));
        const points = [
          { h: 1, p: 259 },
          { h: 2, p: 289 },
          { h: 4, p: 469 },
          { h: 6, p: 679 },
          { h: 8, p: 869 },
          { h: 12, p: 1219 },
        ];
        const exact = points.find((pt) => pt.h === h);
        if (exact) return { hours: h, price: exact.p };
        const lower = [...points].reverse().find((pt) => pt.h < h) ?? points[0];
        const upper = points.find((pt) => pt.h > h) ?? points[points.length - 1];
        if (lower.h === upper.h) return { hours: h, price: upper.p };
        const t = (h - lower.h) / (upper.h - lower.h);
        const price = lower.p + t * (upper.p - lower.p);
        return { hours: h, price: Math.round(price) };
      };

      const pkg = getRoundTripPackagePrice(hours);
      const packageHours = pkg.hours;
      const packagePrice = pkg.price;

      const timeBufferMinutes = packageHours === 1 ? 30 : 0;
      const includedMinutesLimit = packageHours * 60 + timeBufferMinutes;
      const extraMinuteRate = 2.15;
      const extraMinutes = Math.max(0, Math.ceil(min - includedMinutesLimit));
      const extraMinuteCharge = extraMinutes * extraMinuteRate;

      const extras = extraMinuteCharge;
      const subtotal = packagePrice + extras;
      const total = Math.round(subtotal + nightCharge + taxesFee);

      return {
        distanceKm: km,
        durationMin: min,
        durationHours: hours,
        packageHours,
        packagePrice,
        subtotal: Math.round(subtotal),
        nightCharge,
        timeBufferMinutes,
        includedMinutesLimit,
        extraMinuteRate,
        extraMinutes,
        extraMinuteCharge: Math.round(extraMinuteCharge * 100) / 100,
        extras: Math.round(extras * 100) / 100,
        taxesFee,
        experiencedFee: EXPERIENCED_FEE,
        total: total + EXPERIENCED_FEE,
        label: 'Pay as you go',
      };
    }

    const effectiveHours = Math.min(8, Math.max(1, Math.round(hours)));
    const packagePrice =
      effectiveHours === 1
        ? 279
        : effectiveHours === 2
          ? 344
          : effectiveHours === 3
            ? 472
            : effectiveHours === 4
              ? 601
              : effectiveHours === 5
                ? 729
                : effectiveHours === 6
                  ? 869
                  : effectiveHours === 7
                    ? 989
                    : 1119;

    const distanceBufferKm = 0;
    const includedKmLimit = Math.max(0, km);
    const extraKmRate = 7.5;

    const timeBufferMinutes = effectiveHours === 1 ? 30 : 0;
    const includedMinutesLimit = effectiveHours * 60 + timeBufferMinutes;
    const extraMinuteRate = 2.15;

    const extraMinutes = Math.max(0, Math.ceil(min - includedMinutesLimit));
    const extraKm = Math.max(0, km - includedKmLimit);
    const extraMinuteCharge = extraMinutes * extraMinuteRate;
    const extraKmCharge = extraKm * extraKmRate;
    const extras = extraMinuteCharge + extraKmCharge;

    const oneWayCharge = routeInfo && typeof routeInfo.oneWayCharge === 'number' ? routeInfo.oneWayCharge : 0;
    const subtotal = packagePrice + oneWayCharge + extras;
    const total = Math.round(subtotal + nightCharge + taxesFee);

    return {
      distanceKm: km,
      durationMin: min,
      durationHours: hours,
      subtotal: Math.round(subtotal),
      nightCharge,
      packageHours: effectiveHours,
      packagePrice,
      oneWayCharge,
      distanceBufferKm,
      timeBufferMinutes,
      includedKmLimit,
      includedMinutesLimit,
      extraMinuteRate,
      extraKmRate,
      extraMinutes,
      extraKm: Math.round(extraKm * 100) / 100,
      extraMinuteCharge: Math.round(extraMinuteCharge * 100) / 100,
      extraKmCharge: Math.round(extraKmCharge * 100) / 100,
      extras: Math.round(extras * 100) / 100,
      taxesFee,
      experiencedFee: EXPERIENCED_FEE,
      total: total + EXPERIENCED_FEE,
      label: 'Local',
    };
  }, [LOCAL_PACKAGES, outstationTripType, routeInfo, requestedHours, scheduledTime, timingMode, tripType, requireExperienced]);

  // Base fare before experienced driver fee (matches backend fare.total for exact promo/discount consistency)
  const estimateBaseFare = useMemo(() => {
    const expFee = Number((estimate as any).experiencedFee || 0);
    return Math.max(0, Math.round((estimate.total - expFee) * 100) / 100);
  }, [estimate.total, (estimate as any).experiencedFee]);

  // Single source of truth for all fare numbers shown in RideConfirmScreen
  const fareSummary = useMemo(() => {
    const round2 = (n: number) => Math.round(n * 100) / 100;
    const expFee = Number((estimate as any).experiencedFee || 0);
    const promoDiscount = promoInfo ? Math.min(promoInfo.discountAmount, estimateBaseFare) : 0;
    const promoCashback = promoInfo ? Number(promoInfo.walletCashback || 0) : 0;
    const autoDiscount = promoInfo ? 0 : Math.min(Number(discountPreview?.totalDiscount || 0), estimateBaseFare);
    const totalDiscount = round2(promoDiscount + autoDiscount);
    const afterDiscounts = Math.max(0, round2(estimateBaseFare - totalDiscount + expFee));
    const availableWallet = Math.max(0, Number(walletBalance || 0));
    const walletApplied = useWallet && paymentMethod !== 'WALLET'
      ? Math.min(availableWallet, afterDiscounts)
      : 0;
    const walletAppliedRounded = round2(walletApplied);
    const payableTotal = Math.max(0, round2(afterDiscounts - walletAppliedRounded));

    return {
      baseFare: estimateBaseFare,
      experiencedFee: expFee,
      promoDiscount: round2(promoDiscount),
      promoCashback: round2(promoCashback),
      autoDiscount: round2(autoDiscount),
      totalDiscount,
      afterDiscounts,
      walletApplied: walletAppliedRounded,
      payableTotal,
    };
  }, [estimate, estimateBaseFare, promoInfo, discountPreview, walletBalance, useWallet, paymentMethod]);

  const applyPromoCode = useCallback(async (rawCode: string, silent = false) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      if (!silent) showAlert('Promo', 'Select or enter a promo code first');
      return;
    }
    if (estimateBaseFare <= 0) {
      if (!silent) showAlert('Promo', 'Select pickup and drop locations first');
      return;
    }
    setIsApplyingPromo(true);
    try {
      const res = await validatePromoCode(code, estimateBaseFare);
      setPromoCode(res.code);
      setPromoInfo({
        code: res.code,
        discountAmount: res.discountAmount,
        walletCashback: Number(res.walletCashback || 0),
        finalAmount: res.finalAmount,
      });
      if (!silent) {
        const cb = Number(res.walletCashback || 0);
        showAlert(
          'Promo Applied',
          cb > 0
            ? `${res.code}: ₹${Math.round(res.discountAmount)} instant discount + ₹${Math.round(cb)} wallet cashback after trip!`
            : `${res.code}: ₹${Math.round(res.discountAmount)} discount applied!`
        );
      }
    } catch (e: any) {
      setPromoInfo(null);
      if (!silent) showAlert('Promo', e?.message || 'Invalid promo code');
    } finally {
      setIsApplyingPromo(false);
    }
  }, [estimateBaseFare]);

  // Clear stale promo only when base fare actually changes (fixes bug where promoInfo cleared itself immediately)
  const prevBaseFareRef = useRef<number>(estimateBaseFare);
  useEffect(() => {
    if (prevBaseFareRef.current === estimateBaseFare) return;
    prevBaseFareRef.current = estimateBaseFare;
    if (promoInfo) {
      void applyPromoCode(promoInfo.code, true);
    }
  }, [estimateBaseFare, promoInfo, applyPromoCode]);

  // Fetch discount preview when fare changes
  useEffect(() => {
    if (!estimate.total || estimate.total <= 0) {
      setDiscountPreview(null);
      return;
    }

    let alive = true;
    const fetchDiscounts = async () => {
      try {
        const preview = await getDiscountPreview(estimate.total);
        if (!alive) return;
        setDiscountPreview(preview);
        // Auto-enable experienced driver for Premium members
        if (preview.isPremium && preview.requireExperienced) {
          setRequireExperienced(true);
        }
      } catch {
        if (alive) setDiscountPreview(null);
      }
    };

    void fetchDiscounts();
    return () => { alive = false; };
  }, [estimate.total]);

  useEffect(() => {
    let alive = true;

    const fetchDirections = async () => {
      if (!pickupLocation || !effectiveDropLocation) {
        setRouteInfo(null);
        if (alive) setIsLoadingRoute(false);
        return;
      }

      if (isSingleLocationRoundTrip) {
        setRouteInfo(null);
        if (alive) setIsLoadingRoute(false);
        return;
      }

      setIsLoadingRoute(true);

      try {
        const r = await withTimeout(calculateRoute(pickupLocation, effectiveDropLocation), 12000);
        if (!alive) return;

        const distanceMeters = typeof r?.distance === 'number' ? r.distance : 0;
        const durationSeconds = typeof r?.duration === 'number' ? r.duration : 0;
        const polyline = typeof r?.polyline === 'string' && r.polyline ? decodePolyline(r.polyline) : [];

        setRouteInfo({ polyline, distanceMeters, durationSeconds, oneWayCharge: r?.oneWayCharge ?? null });
      } catch {
        if (!alive) return;
        setRouteInfo(null);
      } finally {
        if (!alive) return;
        setIsLoadingRoute(false);
      }
    };

    fetchDirections();
    return () => {
      alive = false;
    };
  }, [effectiveDropLocation, isSingleLocationRoundTrip, pickupLocation]);

  useEffect(() => {
    if (tripType !== TripType.OUTSTATION) return;
    if (outstationTripType !== 'ONE_WAY') return;
    if (dropLocation) return;
    setMapSelectTarget('drop');
  }, [dropLocation, outstationTripType, tripType]);

  useEffect(() => {
    if (tripType !== TripType.OUTSTATION) return;
    if (outstationTripType !== 'ROUND_TRIP') return;
    if (!pickupLocation) return;
    if (dropLocation) return;
    setMapSelectTarget('drop');
  }, [dropLocation, outstationTripType, pickupLocation, tripType]);

  // Guard: prevent duplicate bookings if one was just created
  const bookingCreatedRef = useRef(false);

  const requestDriver = async () => {
    if (!user) {
      showAlert('Error', 'User not loaded');
      return;
    }

    if (!pickupLocation) {
      showAlert('Missing pickup', 'Please select pickup location');
      return;
    }

    if (!isSingleLocationRoundTrip && !dropLocation) {
      showAlert('Missing destination', 'Please select destination');
      return;
    }

    if (!tripType) {
      showAlert('Select trip type', 'Please select One Way, Round Trip or Outstation');
      return;
    }

    if (tripType === TripType.ONE_WAY && pickupLocation && dropLocation) {
      const pickupInside = isPointInPolygon(pickupLocation.latitude, pickupLocation.longitude, HYDERABAD_ORR_POLYGON);
      const dropInside = isPointInPolygon(dropLocation.latitude, dropLocation.longitude, HYDERABAD_ORR_POLYGON);

      if (!pickupInside) {
        // Pickup outside ORR — plain not serviceable, no Outstation hint
        showAlert('Not Serviceable', 'We currently serve only within Hyderabad (ORR). Please set your pickup location within Hyderabad.');
        return;
      }

      if (!dropInside) {
        // Pickup inside ORR, drop outside — suggest Outstation
        showAlert(
          'Drop Point Outside Service Area',
          'Your drop location is outside Hyderabad (ORR).\n\nTry Outstation trip type for destinations beyond the city! 🚗',
          [
            { text: 'Cancel', style: 'cancel' },
            {
              text: 'Switch to Outstation',
              onPress: () => {
                setTripType(TripType.OUTSTATION);
                setOutstationTripType('ONE_WAY');
                setRequestedHours(4);
              },
            },
          ]
        );
        return;
      }
    }

    if (timingMode === 'SCHEDULED') {
      if (!scheduledTime) {
        showAlert('Schedule time', 'Please select a scheduled time');
        return;
      }
      if (scheduledTime.getTime() < Date.now() + 90 * 60 * 1000) {
        showAlert('Schedule time', 'Scheduled time must be at least 1 hour 30 minutes from now');
        return;
      }
    }

    if (paymentMethod === 'WALLET' && walletBalance < fareSummary.afterDiscounts) {
      showAlert(
        'Insufficient Wallet Balance',
        `Your wallet balance (₹${walletBalance.toFixed(0)}) is less than the fare (₹${Math.round(fareSummary.afterDiscounts)}). Please top up your wallet, tick "Use Wallet Balance" with Cash/UPI, or choose another method.`,
      );
      return;
    }

    if (isSubmitting) return;

    // Block duplicate requests if a booking was just created
    if (bookingCreatedRef.current) {
      // Check redux store for an active booking
      try {
        const active = await getActiveBooking();
        if (active?.id) {
          navigation.navigate('Tracking', { bookingId: String(active.id) });
          return;
        }
      } catch {}
      // Reset if no active booking found
      bookingCreatedRef.current = false;
    }

    setIsSubmitting(true);

    try {
      const payload = {
        pickup: {
          latitude: pickupLocation.latitude,
          longitude: pickupLocation.longitude,
          address: pickupAddress ?? 'Pickup location',
        },
        drop: {
          latitude: (effectiveDropLocation ?? pickupLocation).latitude,
          longitude: (effectiveDropLocation ?? pickupLocation).longitude,
          address: effectiveDropAddress ?? pickupAddress ?? 'Destination',
        },
        vehicleType,
        transmissionType,
        paymentMethod: paymentMethod === 'WALLET' ? PaymentMethod.WALLET
          : paymentMethod === 'UPI' ? PaymentMethod.UPI
            : paymentMethod === 'CARD' ? PaymentMethod.CARD
              : PaymentMethod.CASH,
        tripType,
        outstationTripType: tripType === TripType.OUTSTATION ? outstationTripType : undefined,
        requestedHours,
        scheduledTime: timingMode === 'SCHEDULED' && scheduledTime ? scheduledTime.toISOString() : undefined,
        promoCode: promoInfo?.code || undefined,
        requireExperienced,
        useWallet: useWallet && paymentMethod !== 'WALLET' && fareSummary.walletApplied > 0,
      };

      const res = await api.post('/bookings', payload);
      const created = (res.data?.data ?? res.data) as any;

      // Keep local wallet balance in sync after atomic server deduction
      if (fareSummary.walletApplied > 0 && useWallet && paymentMethod !== 'WALLET') {
        setWalletBalance((prev) => Math.max(0, Math.round((prev - fareSummary.walletApplied) * 100) / 100));
        setUseWallet(false);
      }

      // Mark booking as created to prevent duplicates
      bookingCreatedRef.current = true;

      const now = new Date().toISOString();

      dispatch(
        setCurrentBooking({
          id: String(created?.id ?? created?.bookingId ?? ''),
          bookingNumber: String(created?.bookingNumber ?? ''),
          status: (created?.status ?? BookingStatus.SEARCHING) as any,
          customer: user,
          pickupLocation,
          pickupAddress: pickupAddress ?? 'Pickup location',
          dropLocation: effectiveDropLocation ?? pickupLocation,
          dropAddress: effectiveDropAddress ?? pickupAddress ?? 'Destination',
          scheduledTime: created?.scheduledTime ? String(created.scheduledTime) : payload.scheduledTime,
          vehicleType,
          transmissionType: (created?.transmissionType ?? transmissionType) as any,
          tripType,
          totalAmount:
            typeof created?.totalAmount === 'number'
              ? created.totalAmount
              : Number(created?.totalAmount ?? fareSummary.payableTotal),
          paymentMethod: paymentMethod === 'WALLET' ? PaymentMethod.WALLET
            : paymentMethod === 'UPI' ? PaymentMethod.UPI
              : paymentMethod === 'CARD' ? PaymentMethod.CARD
                : PaymentMethod.CASH,
          createdAt: created?.createdAt ? String(created.createdAt) : now,
          updatedAt: created?.updatedAt ? String(created.updatedAt) : now,
        })
      );

      const bookingId = String(created?.id ?? created?.bookingId ?? '');
      if (!bookingId) {
        throw new Error('Booking created but bookingId missing');
      }

      navigation.navigate('Tracking', { bookingId });
    } catch (e: any) {
      // On network error, the booking may have been created server-side
      // Check for active booking before showing error
      try {
        const active = await getActiveBooking();
        if (active?.id) {
          bookingCreatedRef.current = true;
          const now = new Date().toISOString();
          dispatch(
            setCurrentBooking({
              id: String(active.id),
              bookingNumber: String((active as any)?.bookingNumber ?? ''),
              status: ((active as any)?.status ?? BookingStatus.SEARCHING) as any,
              customer: user,
              pickupLocation,
              pickupAddress: pickupAddress ?? 'Pickup location',
              dropLocation: effectiveDropLocation ?? pickupLocation,
              dropAddress: effectiveDropAddress ?? pickupAddress ?? 'Destination',
              vehicleType,
              tripType: tripType!,
              totalAmount: Number((active as any)?.totalAmount || estimate.total || 0),
              paymentMethod: PaymentMethod.CASH,
              createdAt: (active as any)?.createdAt ? String((active as any).createdAt) : now,
              updatedAt: now,
            })
          );
          navigation.navigate('Tracking', { bookingId: String(active.id) });
          return;
        }
      } catch {}

      showAlert('Booking', e?.response?.data?.message || e?.message || 'Failed to create booking');
    } finally {
      setIsSubmitting(false);
    }
  };

  const initialRegion = useMemo(() => {
    const base = pickupLocation ?? dropLocation;
    if (!base) {
      return {
        latitude: 12.9716,
        longitude: 77.5946,
        latitudeDelta: 0.02,
        longitudeDelta: 0.02,
      };
    }

    return {
      latitude: base.latitude,
      longitude: base.longitude,
      latitudeDelta: 0.015,
      longitudeDelta: 0.015,
    };
  }, [pickupLocation, dropLocation]);

  // Show minimal loading UI during navigation transition
  if (!screenReady) {
    return (
      <SafeAreaView edges={['top','bottom']} style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
            <Icon name="arrow-left" size={22} color="#C9A84C" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Confirm Ride</Text>
          <View style={{ width: 40 }} />
        </View>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center' }}>
          <ActivityIndicator size="large" color="#C9A84C" />
          <Text style={{ color: '#8A8A8A', marginTop: 12, fontSize: 14, fontWeight: '600' }}>Loading…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView edges={['top', 'bottom']} style={styles.container}>
      {/* Compact Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={20} color="#C9A84C" />
        </TouchableOpacity>
        <View style={styles.headerCenter}>
          <Text style={styles.headerTitle}>Confirm Ride</Text>
          {discountPreview?.isPremium ? (
            <View style={styles.headerPremiumPill}>
              <Icon name="crown" size={11} color="#C9A84C" />
              <Text style={styles.headerPremiumText}>Premium</Text>
            </View>
          ) : null}
        </View>
        <View style={styles.headerSpacer} />
      </View>

      {/* Compact Map Preview */}
      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          initialRegion={initialRegion}
          onPress={onMapPress}
          onMapReady={() => {
            const pts: { latitude: number; longitude: number }[] = [];
            if (pickupLocation) pts.push(pickupLocation);
            if (effectiveDropLocation && !isSingleLocationRoundTrip) pts.push(effectiveDropLocation);
            if (pts.length >= 2) {
              setTimeout(() => {
                mapRef.current?.fitToCoordinates(pts, {
                  edgePadding: { top: 36, bottom: 48, left: 36, right: 36 },
                  animated: true,
                });
              }, 400);
            }
          }}
        >
          {pickupLocation ? (
            <LocationMarker type="pickup" latitude={pickupLocation.latitude} longitude={pickupLocation.longitude} zIndex={10} />
          ) : null}
          {effectiveDropLocation && !isSingleLocationRoundTrip ? (
            <LocationMarker type="drop" latitude={effectiveDropLocation.latitude} longitude={effectiveDropLocation.longitude} zIndex={10} />
          ) : null}
          {routeInfo?.polyline?.length ? (
            <Polyline coordinates={routeInfo.polyline} strokeColor="#C9A84C" strokeWidth={4} />
          ) : null}
          {nearbyDrivers.map((d) => {
            const lat = Number((d as any)?.location?.latitude);
            const lng = Number((d as any)?.location?.longitude);
            if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
            return (
              <NearbyDriverMarker
                key={String((d as any)?.id)}
                latitude={lat}
                longitude={lng}
                heading={(d as any)?.heading}
                zIndex={3}
              />
            );
          })}
        </MapView>

        {/* Floating hint pill */}
        <View style={styles.mapTopBar} pointerEvents="box-none">
          <View style={styles.mapHintPill}>
            <Icon name="gesture-tap" size={14} color="#C9A84C" />
            <Text style={styles.mapHint} numberOfLines={1}>
              Tap map: {isSingleLocationRoundTrip ? 'Pickup' : mapSelectTarget === 'pickup' ? 'Pickup' : 'Drop'}
            </Text>
          </View>
          {isLoadingRoute || isPicking ? (
            <View style={styles.mapLoading}>
              <ActivityIndicator size="small" color="#C9A84C" />
              <Text style={styles.mapLoadingText}>{isPicking ? 'Updating' : 'Route…'}</Text>
            </View>
          ) : null}
        </View>

        {/* Bottom overlay: compact Pickup/Drop switcher + GPS button */}
        <View style={styles.mapBottomBar} pointerEvents="box-none">
          <View style={styles.mapSelectPillWrap}>
            <TouchableOpacity
              style={[styles.mapSelectChip, mapSelectTarget === 'pickup' && styles.mapSelectChipActive]}
              onPress={() => setMapSelectTarget('pickup')}
            >
              <Text style={[styles.mapSelectChipText, mapSelectTarget === 'pickup' && styles.mapSelectChipTextActive]}>
                Pickup
              </Text>
            </TouchableOpacity>
            {!isSingleLocationRoundTrip ? (
              <TouchableOpacity
                style={[styles.mapSelectChip, mapSelectTarget === 'drop' && styles.mapSelectChipActive]}
                onPress={() => setMapSelectTarget('drop')}
              >
                <Text style={[styles.mapSelectChipText, mapSelectTarget === 'drop' && styles.mapSelectChipTextActive]}>
                  Drop
                </Text>
              </TouchableOpacity>
            ) : null}
          </View>
          <TouchableOpacity style={styles.mapLocateIcon} onPress={useCurrentLocation}>
            <Icon name="crosshairs-gps" size={18} color="#C9A84C" />
          </TouchableOpacity>
        </View>
      </View>

      {/* Main Sheet */}
      <View style={styles.sheetWrap}>
        <ScrollView
          style={styles.sheet}
          contentContainerStyle={styles.sheetContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          {/* 1. Route Card + Inline Trip Metrics */}
          <View style={styles.addressCard}>
            <View style={styles.routeTimelineWrap}>
              <View style={styles.routeDotCol}>
                <View style={[styles.routeDot, { backgroundColor: '#10b981' }]} />
                {!isSingleLocationRoundTrip ? <View style={styles.routeLine} /> : null}
                {!isSingleLocationRoundTrip ? <View style={[styles.routeDot, styles.routeDotDrop]} /> : null}
              </View>
              <View style={styles.routeInputsCol}>
                <TouchableOpacity
                  style={styles.addressRow}
                  onPress={() => {
                    setMapSelectTarget('pickup');
                    navigation.navigate('LocationSearch', { target: 'pickup', initialValue: pickupAddress ?? '' });
                  }}
                >
                  <Text style={styles.addressText} numberOfLines={1}>
                    {pickupAddress ?? 'Search pickup location'}
                  </Text>
                  <Icon name="magnify" size={16} color={G.accent} />
                </TouchableOpacity>
                {!isSingleLocationRoundTrip ? (
                  <>
                    <View style={styles.addressDivider} />
                    <TouchableOpacity
                      style={styles.addressRow}
                      onPress={() => {
                        setMapSelectTarget('drop');
                        navigation.navigate('LocationSearch', { target: 'drop', initialValue: dropAddress ?? '' });
                      }}
                    >
                      <Text style={[styles.addressText, !dropAddress && { color: G.accent }]} numberOfLines={1}>
                        {dropAddress ?? 'Search drop location'}
                      </Text>
                      <Icon name="magnify" size={16} color={G.accent} />
                    </TouchableOpacity>
                  </>
                ) : null}
              </View>
            </View>

            <View style={styles.routeMetaStrip}>
              <View style={styles.routeMetaItem}>
                <Icon name="map-marker-distance" size={14} color="#8A8A8A" />
                <Text style={styles.routeMetaText}>{routeInfo ? `${estimate.distanceKm.toFixed(1)} km` : '—'}</Text>
              </View>
              <View style={styles.routeMetaDot} />
              <View style={styles.routeMetaItem}>
                <Icon name="clock-outline" size={14} color="#8A8A8A" />
                <Text style={styles.routeMetaText}>{routeInfo ? `${Math.round(estimate.durationMin)} min` : '—'}</Text>
              </View>
              <View style={styles.routeMetaDot} />
              <View style={styles.routeMetaItem}>
                <Icon name="shield-check" size={14} color="#10b981" />
                <Text style={[styles.routeMetaText, { color: '#10b981' }]}>No surge</Text>
              </View>
            </View>
          </View>

          {/* 2. Trip Type + Duration (Grouped Card) */}
          <View style={[styles.card, !tripType && styles.cardRequired]}>
            <View style={styles.cardHeaderRow}>
              <Text style={styles.cardLabel}>Trip Type</Text>
              {!tripType ? (
                <View style={styles.requiredBadge}>
                  <Text style={styles.requiredBadgeText}>Required</Text>
                </View>
              ) : (
                <Text style={styles.cardSubHint}>{estimate.label}</Text>
              )}
            </View>

            <View style={styles.segmentedRow}>
              {[TripType.ONE_WAY, TripType.ROUND_TRIP, TripType.OUTSTATION].map((t) => {
                const active = tripType === t;
                const label = t === TripType.ONE_WAY ? 'One Way' : t === TripType.ROUND_TRIP ? 'Round Trip' : 'Outstation';
                return (
                  <TouchableOpacity
                    key={t}
                    onPress={() => {
                      setTripType(t);
                      if (t === TripType.OUTSTATION) setRequestedHours(12);
                    }}
                    style={[styles.segBtn, active && styles.segBtnActive]}
                  >
                    <Text style={[styles.segText, active && styles.segTextActive]} numberOfLines={1}>
                      {label}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {!tripType ? (
              <Text style={styles.tripTypeHint}>Pick a trip type to enable booking</Text>
            ) : null}

            {tripType === TripType.OUTSTATION ? (
              <View style={[styles.segmentedRow, { marginTop: 8 }]}>
                {([
                  { key: 'ROUND_TRIP', label: 'Round Trip' },
                  { key: 'ONE_WAY', label: 'One Way Trip' },
                ] as const).map((opt) => {
                  const active = outstationTripType === opt.key;
                  return (
                    <TouchableOpacity
                      key={opt.key}
                      onPress={() => {
                        setOutstationTripType(opt.key);
                        setRequestedHours(opt.key === 'ONE_WAY' ? 4 : 12);
                        if (opt.key === 'ROUND_TRIP') setMapSelectTarget('pickup');
                      }}
                      style={[styles.segBtn, active && styles.segBtnActive]}
                    >
                      <Text style={[styles.segText, active && styles.segTextActive]}>{opt.label}</Text>
                    </TouchableOpacity>
                  );
                })}
              </View>
            ) : null}

            {/* Inline Duration / Hours */}
            <View style={styles.cardInlineDivider} />
            {tripType === TripType.OUTSTATION ? (
              <>
                <View style={styles.cardHeaderRow}>
                  <Text style={styles.cardMiniLabel}>Usage Package</Text>
                  <TouchableOpacity
                    onPress={() => {
                      if (outstationTripType === 'ROUND_TRIP') {
                        showAlert('Outstation Charges', 'Extra time is charged at ₹60/hr only if trip exceeds the selected package hours.');
                        return;
                      }
                      showAlert(
                        'Outstation Charges',
                        'One-way charge applies only after 200 km from pickup: ₹6/km above 200 km. Extra time is charged at ₹99/hr only if trip exceeds the selected package hours.'
                      );
                    }}
                  >
                    <Text style={styles.chargesLink}>Charges info</Text>
                  </TouchableOpacity>
                </View>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.hScrollRow}
                >
                  {(outstationTripType === 'ROUND_TRIP'
                    ? [
                      { h: 12, label: '12 Hrs' },
                      { h: 16, label: '16 Hrs' },
                      { h: 20, label: '20 Hrs' },
                      { h: 24, label: '1 Day' },
                      { h: 48, label: '2 Days' },
                      { h: 72, label: '3 Days' },
                      { h: 96, label: '4 Days' },
                      { h: 120, label: '5 Days' },
                    ]
                    : [
                      { h: 4, label: '4 Hrs' },
                      { h: 6, label: '6 Hrs' },
                      { h: 8, label: '8 Hrs' },
                      { h: 10, label: '10 Hrs' },
                      { h: 12, label: '12 Hrs' },
                      { h: 14, label: '14 Hrs' },
                      { h: 16, label: '16 Hrs' },
                      { h: 18, label: '18 Hrs' },
                    ]
                  ).map((opt) => {
                    const active = Math.round(requestedHours || 12) === opt.h;
                    return (
                      <TouchableOpacity
                        key={String(opt.h)}
                        onPress={() => setRequestedHours(opt.h)}
                        style={[styles.hChip, active && styles.hChipActive]}
                      >
                        <Text style={[styles.hChipText, active && styles.hChipTextActive]}>{opt.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
                <Text style={styles.outstationNote}>
                  Food & accommodation must be provided for the driver
                </Text>
              </>
            ) : (
              <View style={styles.hoursCompactRow}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.cardMiniLabel}>Duration</Text>
                  <Text style={styles.hoursHintText} numberOfLines={1}>
                    {tripType === TripType.ONE_WAY
                      ? `${(estimate as any).packageHours || 1} hr package`
                      : estimate.label}
                  </Text>
                </View>
                <View style={styles.hoursStepper}>
                  <TouchableOpacity
                    style={styles.hoursBtn}
                    onPress={() => {
                      if (tripType === TripType.ONE_WAY) {
                        const idx = LOCAL_PACKAGES.indexOf(Math.max(1, Math.round(requestedHours || 1)));
                        const next = idx <= 0 ? LOCAL_PACKAGES[0] : LOCAL_PACKAGES[idx - 1];
                        setRequestedHours(next);
                        setHoursInputText(String(next));
                        return;
                      }
                      const next = Math.max(1, Math.round(requestedHours || 1) - 1);
                      setRequestedHours(next);
                      setHoursInputText(String(next));
                    }}
                  >
                    <Icon name="minus" size={16} color={G.textPrimary} />
                  </TouchableOpacity>

                  {tripType === TripType.ONE_WAY ? (
                    <Text style={styles.hoursStepperVal}>{(estimate as any).packageHours || 1} hr</Text>
                  ) : (
                    <View style={styles.hoursInputRow}>
                      <TextInput
                        style={styles.hoursInput}
                        keyboardType="number-pad"
                        value={hoursInputText}
                        onChangeText={(txt) => setHoursInputText(txt.replace(/[^0-9]/g, ''))}
                        onBlur={() => {
                          const parsed = parseInt(hoursInputText, 10);
                          const clamped = Number.isFinite(parsed) ? Math.max(1, Math.min(12, parsed)) : 1;
                          setRequestedHours(clamped);
                          setHoursInputText(String(clamped));
                        }}
                        selectTextOnFocus
                        maxLength={2}
                        returnKeyType="done"
                      />
                      <Text style={styles.hoursInputSuffix}>hr</Text>
                    </View>
                  )}

                  <TouchableOpacity
                    style={styles.hoursBtn}
                    onPress={() => {
                      if (tripType === TripType.ONE_WAY) {
                        const idx = LOCAL_PACKAGES.indexOf(Math.max(1, Math.round(requestedHours || 1)));
                        const next =
                          idx >= LOCAL_PACKAGES.length - 1 ? LOCAL_PACKAGES[LOCAL_PACKAGES.length - 1] : LOCAL_PACKAGES[idx + 1];
                        setRequestedHours(next);
                        setHoursInputText(String(next));
                        return;
                      }
                      const next = Math.min(12, Math.round(requestedHours || 1) + 1);
                      setRequestedHours(next);
                      setHoursInputText(String(next));
                    }}
                  >
                    <Icon name="plus" size={16} color={G.textPrimary} />
                  </TouchableOpacity>
                </View>
              </View>
            )}
          </View>

          {/* 3. Car Type (Single-line Horizontal) + Transmission & When (2-col) */}
          <View style={styles.card}>
            <Text style={styles.cardMiniLabel}>Vehicle</Text>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              contentContainerStyle={styles.hScrollRow}
            >
              {([VehicleType.CAR, VehicleType.SEDAN, VehicleType.HATCHBACK, VehicleType.SUV, VehicleType.LUXURY] as const).map((t) => {
                const active = vehicleType === t;
                const label =
                  t === VehicleType.CAR ? 'Car'
                    : t === VehicleType.SEDAN ? 'Sedan'
                      : t === VehicleType.HATCHBACK ? 'Hatch'
                        : t === VehicleType.SUV ? 'SUV'
                          : 'Luxury';
                return (
                  <TouchableOpacity
                    key={t}
                    onPress={() => setVehicleType(t)}
                    style={[styles.hChip, active && styles.hChipActive]}
                  >
                    <Text style={[styles.hChipText, active && styles.hChipTextActive]}>{label}</Text>
                  </TouchableOpacity>
                );
              })}
            </ScrollView>

            <View style={styles.twoColRow}>
              <View style={styles.twoColItem}>
                <Text style={styles.cardMiniLabel}>Transmission</Text>
                <View style={[styles.segmentedRow, { marginTop: 6 }]}>
                  {[TransmissionType.MANUAL, TransmissionType.AUTOMATIC].map((t) => {
                    const active = transmissionType === t;
                    const label = t === TransmissionType.MANUAL ? 'Manual' : 'Auto';
                    return (
                      <TouchableOpacity
                        key={t}
                        onPress={() => setTransmissionType(t)}
                        style={[styles.segBtnCompact, active && styles.segBtnActive]}
                      >
                        <Text style={[styles.segTextCompact, active && styles.segTextActive]}>{label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>
              </View>

              <View style={styles.twoColItem}>
                <Text style={styles.cardMiniLabel}>When</Text>
                <View style={[styles.segmentedRow, { marginTop: 6 }]}>
                  <TouchableOpacity
                    onPress={() => setTimingMode('NOW')}
                    style={[styles.segBtnCompact, timingMode === 'NOW' && styles.segBtnActive]}
                  >
                    <Text style={[styles.segTextCompact, timingMode === 'NOW' && styles.segTextActive]}>Now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    onPress={() => {
                      setTimingMode('SCHEDULED');
                      setPendingScheduleTime(scheduledTime ?? new Date(minScheduledTime.getTime()));
                      setShowScheduleModal(true);
                    }}
                    style={[styles.segBtnCompact, timingMode === 'SCHEDULED' && styles.segBtnActive]}
                  >
                    <Text style={[styles.segTextCompact, timingMode === 'SCHEDULED' && styles.segTextActive]}>Later</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>

            {timingMode === 'SCHEDULED' ? (
              <TouchableOpacity
                style={styles.scheduleSummaryBar}
                onPress={() => {
                  setPendingScheduleTime(scheduledTime ?? new Date(minScheduledTime.getTime()));
                  setShowScheduleModal(true);
                }}
              >
                <Icon name="calendar-clock" size={16} color="#C9A84C" />
                <Text style={styles.scheduleSummaryText} numberOfLines={1}>
                  {scheduledTime ? formatDateTime(scheduledTime) : 'Select scheduled time'}
                </Text>
                <Text style={styles.scheduleChangeLink}>Change</Text>
              </TouchableOpacity>
            ) : null}
          </View>

          {/* 4. Options, Offers & Wallet (Grouped Compact Rows) */}
          <View style={styles.groupedCard}>
            {/* Experienced Driver */}
            <TouchableOpacity
              style={styles.listRow}
              activeOpacity={0.75}
              onPress={() => setRequireExperienced((prev) => !prev)}
            >
              <View style={[styles.rowIconBox, requireExperienced && styles.rowIconBoxGold]}>
                <Icon name="shield-account" size={17} color="#C9A84C" />
              </View>
              <View style={styles.rowTextCol}>
                <Text style={styles.rowTitle} numberOfLines={1}>Experienced Driver</Text>
                <Text style={styles.rowSub} numberOfLines={1}>
                  {discountPreview?.isPremium ? 'Included free with Premium' : 'Top-rated drivers (+₹75)'}
                </Text>
              </View>
              {discountPreview?.isPremium && requireExperienced ? (
                <Text style={styles.freePill}>FREE</Text>
              ) : null}
              <View style={[styles.checkboxContainer, requireExperienced && styles.checkboxActive]}>
                {requireExperienced ? <Icon name="check" size={13} color="#0A0A0A" /> : null}
              </View>
            </TouchableOpacity>

            <View style={styles.rowDivider} />

            {/* Promo Code */}
            <View style={styles.listRow}>
              <TouchableOpacity
                style={styles.listRowMainTap}
                activeOpacity={0.75}
                onPress={() =>
                  navigation.navigate('PromoCodes', {
                    onSelect: (code: string) => {
                      setPromoCode(code);
                      void applyPromoCode(code, false);
                    },
                  })
                }
              >
                <View style={[styles.rowIconBox, promoInfo && styles.rowIconBoxGreen]}>
                  <Icon name="ticket-percent" size={17} color={promoInfo ? '#10b981' : '#C9A84C'} />
                </View>
                <View style={styles.rowTextCol}>
                  <Text style={[styles.rowTitle, promoInfo && { color: '#10b981' }]} numberOfLines={1}>
                    {promoInfo ? `${promoInfo.code} applied` : promoCode ? promoCode : 'Apply Promo Code'}
                  </Text>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {promoInfo
                      ? `₹${Math.round(fareSummary.promoDiscount)} off${fareSummary.promoCashback > 0 ? ` + ₹${Math.round(fareSummary.promoCashback)} cashback` : ''}`
                      : 'Tap to browse offers (try FIRSTRIDE)'}
                  </Text>
                </View>
              </TouchableOpacity>
              {promoInfo ? (
                <TouchableOpacity
                  style={styles.inlineRemoveBtn}
                  onPress={() => {
                    setPromoCode('');
                    setPromoInfo(null);
                  }}
                >
                  <Icon name="close" size={16} color="#ef4444" />
                </TouchableOpacity>
              ) : promoCode ? (
                <TouchableOpacity
                  style={[styles.inlineApplyBtn, isApplyingPromo && { opacity: 0.6 }]}
                  disabled={isApplyingPromo}
                  onPress={() => void applyPromoCode(promoCode, false)}
                >
                  <Text style={styles.inlineApplyText}>{isApplyingPromo ? '…' : 'Apply'}</Text>
                </TouchableOpacity>
              ) : (
                <Icon name="chevron-right" size={18} color="#6b7280" />
              )}
            </View>

            {/* Use Wallet Balance */}
            {paymentMethod !== 'WALLET' ? (
              <>
                <View style={styles.rowDivider} />
                <TouchableOpacity
                  style={[styles.listRow, walletBalance <= 0 && { opacity: 0.55 }]}
                  activeOpacity={0.75}
                  disabled={walletBalance <= 0}
                  onPress={() => setUseWallet((prev) => !prev)}
                >
                  <View style={[styles.rowIconBox, useWallet && walletBalance > 0 && styles.rowIconBoxGreen]}>
                    <Icon name="wallet-outline" size={17} color={useWallet && walletBalance > 0 ? '#10b981' : '#C9A84C'} />
                  </View>
                  <View style={styles.rowTextCol}>
                    <Text style={styles.rowTitle} numberOfLines={1}>Use Wallet Balance</Text>
                    <Text style={styles.rowSub} numberOfLines={1}>
                      {walletBalance > 0
                        ? useWallet
                          ? `₹${Math.round(fareSummary.walletApplied)} of ₹${Math.round(walletBalance)} applied`
                          : `Available: ₹${Math.round(walletBalance)}`
                        : '₹0 balance (earn ₹50 via FIRSTRIDE)'}
                    </Text>
                  </View>
                  {useWallet && fareSummary.walletApplied > 0 ? (
                    <Text style={styles.walletAppliedPill}>-₹{Math.round(fareSummary.walletApplied)}</Text>
                  ) : null}
                  <View style={[styles.checkboxContainer, useWallet && walletBalance > 0 && styles.checkboxActiveGreen]}>
                    {useWallet && walletBalance > 0 ? <Icon name="check" size={13} color="#ffffff" /> : null}
                  </View>
                </TouchableOpacity>
              </>
            ) : null}
          </View>

          {/* 5. Payment Method (uses existing selector) */}
          <View style={styles.paymentWrap}>
            <PaymentMethodSelector
              selected={paymentMethod}
              onSelect={(method) => {
                setPaymentMethod(method);
                if (method === 'WALLET') setUseWallet(false);
              }}
              walletBalance={walletBalance}
            />
          </View>
        </ScrollView>

        {/* Sticky Smart Footer: Live Final Price + Fare Details + Request CTA */}
        <View style={styles.footer}>
          <TouchableOpacity
            style={styles.footerPriceCol}
            activeOpacity={0.7}
            onPress={() => setShowFareModal(true)}
          >
            <View style={styles.footerPriceRow}>
              <Text style={styles.footerPrice} numberOfLines={1} adjustsFontSizeToFit>
                ₹{Math.round(fareSummary.payableTotal)}
              </Text>
              {(fareSummary.totalDiscount > 0 || fareSummary.walletApplied > 0) ? (
                <Text style={styles.footerStrikePrice}>
                  ₹{Math.round(fareSummary.baseFare + fareSummary.experiencedFee)}
                </Text>
              ) : null}
            </View>
            <View style={styles.footerDetailsLinkRow}>
              <Text style={styles.footerDetailsLink}>Fare details</Text>
              <Icon name="chevron-up" size={14} color={G.accent} />
            </View>
            {fareSummary.promoCashback > 0 ? (
              <Text style={styles.footerCashbackHint} numberOfLines={1}>
                +₹{Math.round(fareSummary.promoCashback)} cashback
              </Text>
            ) : null}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.cta, (!canConfirm || !isServiceable) && styles.ctaDisabled]}
            disabled={!canConfirm || !isServiceable || isSubmitting}
            onPress={requestDriver}
          >
            <Text style={styles.ctaText} numberOfLines={1}>
              {isSubmitting ? 'Requesting…' : 'Request Driver'}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Fare Breakdown Bottom Sheet Modal */}
      <Modal
        visible={showFareModal}
        transparent
        animationType="slide"
        onRequestClose={() => setShowFareModal(false)}
      >
        <TouchableOpacity
          style={styles.fareModalOverlay}
          activeOpacity={1}
          onPress={() => setShowFareModal(false)}
        >
          <TouchableOpacity activeOpacity={1} style={styles.fareModalSheet}>
            <View style={styles.fareModalHandle} />
            <View style={styles.fareModalHeader}>
              <Text style={styles.fareModalTitle}>Fare Breakdown</Text>
              <TouchableOpacity onPress={() => setShowFareModal(false)} style={styles.scheduleClose}>
                <Icon name="close" size={18} color="#C9A84C" />
              </TouchableOpacity>
            </View>

            <View style={styles.fareBreakdownPro}>
              {tripType === TripType.ONE_WAY ? (
                <>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Package</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).packagePrice || 0}</Text>
                  </View>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>One-way charge</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).oneWayCharge || 0}</Text>
                  </View>
                  {(estimate as any).extras ? (
                    <>
                      <View style={styles.fareRow}>
                        <Text style={styles.fareLabel}>Extra minutes (after limit)</Text>
                        <Text style={styles.fareValue}>₹{(estimate as any).extraMinuteCharge || 0}</Text>
                      </View>
                      <View style={styles.fareRow}>
                        <Text style={styles.fareLabel}>Extra distance (after limit)</Text>
                        <Text style={styles.fareValue}>₹{(estimate as any).extraKmCharge || 0}</Text>
                      </View>
                    </>
                  ) : null}
                </>
              ) : tripType === TripType.ROUND_TRIP ? (
                <>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Package</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).packagePrice || 0}</Text>
                  </View>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Extras</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).extras || 0}</Text>
                  </View>
                </>
              ) : tripType === TripType.OUTSTATION ? (
                <>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Package</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).packagePrice || 0}</Text>
                  </View>
                  {outstationTripType === 'ONE_WAY' && Number((estimate as any).oneWayCharge || 0) > 0 ? (
                    <View style={styles.fareRow}>
                      <Text style={styles.fareLabel}>One-way charge</Text>
                      <Text style={styles.fareValue}>₹{(estimate as any).oneWayCharge || 0}</Text>
                    </View>
                  ) : null}
                  {Number((estimate as any).extras || 0) > 0 ? (
                    <View style={styles.fareRow}>
                      <Text style={styles.fareLabel}>Extras</Text>
                      <Text style={styles.fareValue}>₹{(estimate as any).extras || 0}</Text>
                    </View>
                  ) : null}
                </>
              ) : (
                <>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Base</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).baseFare || 0}</Text>
                  </View>
                  <View style={styles.fareRow}>
                    <Text style={styles.fareLabel}>Extras</Text>
                    <Text style={styles.fareValue}>₹{(estimate as any).extras || 0}</Text>
                  </View>
                </>
              )}
              <View style={styles.fareRow}>
                <Text style={styles.fareLabel}>Subtotal</Text>
                <Text style={styles.fareValue}>₹{estimate.subtotal}</Text>
              </View>
              {Number((estimate as any).experiencedFee || 0) > 0 ? (
                <View style={styles.fareRow}>
                  <Text style={styles.fareLabel}>Experienced Driver Fee</Text>
                  <Text style={styles.fareValue}>₹{(estimate as any).experiencedFee}</Text>
                </View>
              ) : null}
              {Number((estimate as any).nightCharge || 0) > 0 ? (
                <View style={styles.fareRow}>
                  <Text style={styles.fareLabel}>Night Charge (10pm-6am)</Text>
                  <Text style={styles.fareValue}>₹{(estimate as any).nightCharge || 0}</Text>
                </View>
              ) : null}
              <View style={styles.fareRow}>
                <Text style={styles.fareLabel}>Taxes & Fee</Text>
                <Text style={styles.fareValue}>₹{(estimate as any).taxesFee || 0}</Text>
              </View>
              {promoInfo ? (
                <>
                  <View style={styles.fareRow}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                      <Icon name="tag" size={14} color="#10b981" />
                      <Text style={styles.fareLabel} numberOfLines={1}>Promo ({promoInfo.code})</Text>
                    </View>
                    <Text style={[styles.fareValue, { color: '#10b981' }]}>-₹{Math.round(fareSummary.promoDiscount)}</Text>
                  </View>
                  {fareSummary.promoCashback > 0 ? (
                    <View style={styles.fareRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                        <Icon name="wallet-giftcard" size={14} color="#C9A84C" />
                        <Text style={styles.fareLabel} numberOfLines={1}>Wallet Cashback (post-trip)</Text>
                      </View>
                      <Text style={[styles.fareValue, { color: '#C9A84C' }]}>+₹{Math.round(fareSummary.promoCashback)}</Text>
                    </View>
                  ) : null}
                </>
              ) : (
                <>
                  {discountPreview && discountPreview.membershipDiscount > 0 ? (
                    <View style={styles.fareRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                        <Icon name="crown" size={14} color="#C9A84C" />
                        <Text style={styles.fareLabel}>{discountPreview.membershipLabel}</Text>
                      </View>
                      <Text style={[styles.fareValue, { color: '#10b981' }]}>-₹{discountPreview.membershipDiscount}</Text>
                    </View>
                  ) : null}
                  {discountPreview && discountPreview.streakDiscount > 0 ? (
                    <View style={styles.fareRow}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                        <Icon name="fire" size={14} color="#f59e0b" />
                        <Text style={styles.fareLabel}>{discountPreview.streakLabel}</Text>
                      </View>
                      <Text style={[styles.fareValue, { color: '#10b981' }]}>-₹{discountPreview.streakDiscount}</Text>
                    </View>
                  ) : null}
                </>
              )}
              {fareSummary.walletApplied > 0 ? (
                <View style={styles.fareRow}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                    <Icon name="wallet-outline" size={14} color="#10b981" />
                    <Text style={styles.fareLabel} numberOfLines={1}>Wallet Balance Used</Text>
                  </View>
                  <Text style={[styles.fareValue, { color: '#10b981' }]}>-₹{Math.round(fareSummary.walletApplied)}</Text>
                </View>
              ) : null}
              {discountPreview?.isPremium && requireExperienced ? (
                <View style={[styles.fareRow, { backgroundColor: 'rgba(201,168,76,0.08)', borderRadius: 8, padding: 8, marginVertical: 4 }]}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, flex: 1 }}>
                    <Icon name="star-circle" size={14} color="#C9A84C" />
                    <Text style={[styles.fareLabel, { color: G.accent, fontWeight: '700' }]}>Experienced driver included</Text>
                  </View>
                  <Text style={[styles.fareValue, { color: G.accent }]}>FREE</Text>
                </View>
              ) : null}
              <View style={[styles.fareRow, styles.fareRowTotal]}>
                <Text style={styles.fareTotalLabel}>Total Payable</Text>
                <Text style={styles.fareTotalValue} numberOfLines={1} adjustsFontSizeToFit>
                  ₹{Math.round(fareSummary.payableTotal)}
                </Text>
              </View>
            </View>
          </TouchableOpacity>
        </TouchableOpacity>
      </Modal>

      <Modal
        visible={showScheduleModal}
        transparent
        animationType="fade"
        onRequestClose={() => setShowScheduleModal(false)}
      >
        <View style={styles.scheduleOverlay}>
          <View style={styles.scheduleModal}>
            <View style={styles.scheduleHeader}>
              <Text style={styles.scheduleTitle}>When do you need driver?</Text>
              <TouchableOpacity onPress={() => setShowScheduleModal(false)} style={styles.scheduleClose}>
                <Icon name="close" size={18} color="#C9A84C" />
              </TouchableOpacity>
            </View>

            <Text style={styles.schedulePickupTime}>Pickup Time: {formatScheduleButtonTime(schedulePickerDate)}</Text>

            <View style={styles.schedulePickerWrap}>
              {Platform.OS === 'ios' ? (
                <DateTimePicker
                  value={schedulePickerDate}
                  onChange={(_event: DateTimePickerEvent, date?: Date) => {
                    if (date) setPendingScheduleTime(date);
                  }}
                  mode="datetime"
                  display="spinner"
                  minimumDate={minScheduledTime}
                  minuteInterval={5}
                  themeVariant="dark"
                  textColor="#FFFFFF"
                />
              ) : (
                <>
                  <View style={styles.scheduleAndroidRow}>
                    <TouchableOpacity
                      style={styles.scheduleAndroidBtn}
                      onPress={() => setAndroidPickerMode(androidPickerMode === 'date' ? null : 'date')}
                    >
                      <Icon name="calendar" size={18} color="#C9A84C" />
                      <Text style={styles.scheduleAndroidBtnText}>
                        {schedulePickerDate.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })}
                      </Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={styles.scheduleAndroidBtn}
                      onPress={() => setAndroidPickerMode(androidPickerMode === 'time' ? null : 'time')}
                    >
                      <Icon name="clock-outline" size={18} color="#C9A84C" />
                      <Text style={styles.scheduleAndroidBtnText}>
                        {schedulePickerDate.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: true })}
                      </Text>
                    </TouchableOpacity>
                  </View>

                  {androidPickerMode ? (
                    <DateTimePicker
                      value={schedulePickerDate}
                      mode={androidPickerMode}
                      display="spinner"
                      minimumDate={minScheduledTime}
                      minuteInterval={5}
                      is24Hour={false}
                      themeVariant="dark"
                      onChange={(event: DateTimePickerEvent, date?: Date) => {
                        if ((event as any)?.type === 'dismissed') {
                          setAndroidPickerMode(null);
                          return;
                        }

                        if (!date) {
                          setAndroidPickerMode(null);
                          return;
                        }

                        if (androidPickerMode === 'date') {
                          const next = new Date(schedulePickerDate.getTime());
                          next.setFullYear(date.getFullYear(), date.getMonth(), date.getDate());
                          setPendingScheduleTime(next);
                        } else {
                          const next = new Date(schedulePickerDate.getTime());
                          next.setHours(date.getHours(), date.getMinutes(), 0, 0);
                          setPendingScheduleTime(next);
                        }

                        setAndroidPickerMode(null);
                      }}
                    />
                  ) : null}
                </>
              )}
            </View>

            {!isScheduleSelectionValid ? (
              <Text style={styles.scheduleError}>Select a time at least 1 hour 30 minutes from now</Text>
            ) : null}

            <TouchableOpacity
              style={[styles.scheduleCta, !isScheduleSelectionValid && styles.ctaDisabled]}
              disabled={!isScheduleSelectionValid}
              onPress={() => {
                if (!isScheduleSelectionValid) return;
                setScheduledTime(schedulePickerDate);
                setTimingMode('SCHEDULED');
                setShowScheduleModal(false);
              }}
            >
              <Text style={styles.ctaText}>Schedule for {formatScheduleButtonTime(schedulePickerDate)}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 14,
    paddingVertical: 8,
    backgroundColor: G.glass1,
    borderBottomWidth: 1,
    borderBottomColor: G.border2,
  },
  backBtn: {
    width: 36,
    height: 36,
    borderRadius: 11,
    backgroundColor: G.glass2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: G.border3,
  },
  headerCenter: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  headerTitle: { fontSize: 15, fontWeight: '800', color: G.textPrimary },
  headerPremiumPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: 'rgba(201,168,76,0.16)',
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.45)',
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  headerPremiumText: { color: G.accent, fontSize: 10, fontWeight: '800' },
  headerSpacer: { width: 36 },

  mapWrap: { height: 195, backgroundColor: G.glass2 },
  mapTopBar: {
    position: 'absolute',
    top: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  mapHintPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: 'rgba(10,10,10,0.82)',
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
    flexShrink: 1,
  },
  mapHint: { color: G.textPrimary, fontWeight: '700', fontSize: 11 },
  mapLocateIcon: {
    backgroundColor: 'rgba(10,10,10,0.85)',
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.35)',
  },
  mapBottomBar: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  mapSelectPillWrap: {
    flexDirection: 'row',
    backgroundColor: 'rgba(10,10,10,0.85)',
    borderRadius: 999,
    padding: 3,
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.1)',
  },
  mapSelectChip: {
    paddingVertical: 6,
    paddingHorizontal: 14,
    borderRadius: 999,
    alignItems: 'center',
  },
  mapSelectChipActive: { backgroundColor: G.accent },
  mapSelectChipText: { color: G.textPrimary, fontWeight: '800', fontSize: 12 },
  mapSelectChipTextActive: { color: G.textOnAccent },
  mapLoading: {
    backgroundColor: 'rgba(10,10,10,0.85)',
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 6,
    flexDirection: 'row',
    alignItems: 'center',
  },
  mapLoadingText: { marginLeft: 6, color: G.textPrimary, fontWeight: '700', fontSize: 11 },

  sheetWrap: { flex: 1 },
  sheet: { flex: 1, paddingHorizontal: 12 },
  sheetContent: { paddingTop: 10, paddingBottom: 14, gap: 8 },

  // 1. Route card + inline metrics
  addressCard: {
    backgroundColor: G.glass2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: G.border3,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 8,
  },
  routeTimelineWrap: { flexDirection: 'row', alignItems: 'stretch' },
  routeDotCol: { width: 16, alignItems: 'center', paddingVertical: 11 },
  routeDot: { width: 8, height: 8, borderRadius: 4 },
  routeDotDrop: { backgroundColor: '#ef4444', borderRadius: 2 },
  routeLine: { flex: 1, width: 1.5, backgroundColor: 'rgba(255,255,255,0.2)', marginVertical: 4 },
  routeInputsCol: { flex: 1, marginLeft: 6 },
  addressRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6 },
  addressText: { flex: 1, marginRight: 8, color: G.textPrimary, fontWeight: '600', fontSize: 13 },
  addressDivider: { height: 1, backgroundColor: G.border2, marginVertical: 2 },
  routeMetaStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 8,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: G.border2,
    gap: 10,
  },
  routeMetaItem: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  routeMetaText: { color: G.textPrimary, fontWeight: '700', fontSize: 12 },
  routeMetaDot: { width: 3, height: 3, borderRadius: 1.5, backgroundColor: '#555' },

  // 2 & 3. Compact cards
  card: {
    backgroundColor: G.glass1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: G.border2,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  cardRequired: {
    borderColor: '#f59e0b',
    backgroundColor: 'rgba(245,158,11,0.06)',
  },
  cardHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  cardLabel: { fontSize: 13, fontWeight: '800', color: G.textPrimary },
  cardMiniLabel: { fontSize: 11, fontWeight: '700', color: G.textSecondary, textTransform: 'uppercase', letterSpacing: 0.4 },
  cardSubHint: { fontSize: 11, fontWeight: '600', color: G.textSecondary },
  cardInlineDivider: { height: 1, backgroundColor: G.border2, marginVertical: 10 },
  requiredBadge: {
    backgroundColor: 'rgba(245,158,11,0.16)',
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderWidth: 1,
    borderColor: 'rgba(245,158,11,0.4)',
  },
  requiredBadgeText: { color: '#f59e0b', fontWeight: '800', fontSize: 10 },
  tripTypeHint: { color: '#f59e0b', fontWeight: '700', fontSize: 11, marginTop: 6 },

  segmentedRow: {
    flexDirection: 'row',
    backgroundColor: G.bg,
    borderRadius: 10,
    padding: 3,
    borderWidth: 1,
    borderColor: G.border2,
    gap: 3,
  },
  segBtn: {
    flex: 1,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnCompact: {
    flex: 1,
    paddingVertical: 7,
    paddingHorizontal: 4,
    borderRadius: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  segBtnActive: {
    backgroundColor: G.glass3,
    borderWidth: 1,
    borderColor: G.borderAccent,
  },
  segText: { color: G.textSecondary, fontWeight: '700', fontSize: 12 },
  segTextCompact: { color: G.textSecondary, fontWeight: '700', fontSize: 11 },
  segTextActive: { color: G.accent },

  hScrollRow: { paddingTop: 6, gap: 8 },
  hChip: {
    paddingVertical: 7,
    paddingHorizontal: 12,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: G.border2,
    backgroundColor: G.bg,
  },
  hChipActive: { backgroundColor: G.glass3, borderColor: G.borderAccent },
  hChipText: { color: G.textSecondary, fontWeight: '700', fontSize: 12 },
  hChipTextActive: { color: G.accent },

  chargesLink: { color: G.accent, fontSize: 11, fontWeight: '700' },
  outstationNote: { color: '#9ca3af', fontSize: 11, marginTop: 6 },

  hoursCompactRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  hoursStepper: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: G.bg,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: G.border3,
    padding: 3,
    gap: 6,
  },
  hoursBtn: {
    width: 32,
    height: 32,
    borderRadius: 8,
    backgroundColor: G.glass3,
    alignItems: 'center',
    justifyContent: 'center',
  },
  hoursStepperVal: { color: G.textPrimary, fontWeight: '800', fontSize: 13, minWidth: 42, textAlign: 'center' },
  hoursHintText: { marginTop: 2, color: G.textSecondary, fontWeight: '600', fontSize: 11 },
  hoursInputRow: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 },
  hoursInput: {
    color: G.textPrimary,
    fontWeight: '900',
    fontSize: 16,
    textAlign: 'center',
    minWidth: 28,
    paddingVertical: 0,
    borderBottomWidth: 1.5,
    borderBottomColor: G.accent,
  },
  hoursInputSuffix: { color: G.textSecondary, fontWeight: '700', fontSize: 12, marginLeft: 2 },

  twoColRow: { flexDirection: 'row', gap: 10, marginTop: 10 },
  twoColItem: { flex: 1 },
  scheduleSummaryBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: 'rgba(201,168,76,0.1)',
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.35)',
  },
  scheduleSummaryText: { flex: 1, color: G.textPrimary, fontWeight: '700', fontSize: 12 },
  scheduleChangeLink: { color: G.accent, fontWeight: '800', fontSize: 11 },

  // 4. Grouped options / promo / wallet card
  groupedCard: {
    backgroundColor: G.glass1,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: G.border2,
    overflow: 'hidden',
  },
  listRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  listRowMainTap: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 10 },
  rowDivider: { height: 1, backgroundColor: G.border2, marginLeft: 56 },
  rowIconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    backgroundColor: 'rgba(201,168,76,0.1)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rowIconBoxGold: { backgroundColor: 'rgba(201,168,76,0.2)' },
  rowIconBoxGreen: { backgroundColor: 'rgba(16,185,129,0.16)' },
  rowTextCol: { flex: 1 },
  rowTitle: { color: G.textPrimary, fontWeight: '700', fontSize: 13 },
  rowSub: { color: '#8A8A8A', fontSize: 11, marginTop: 1 },
  freePill: {
    color: G.accent,
    backgroundColor: 'rgba(201,168,76,0.16)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    fontSize: 10,
    fontWeight: '800',
    overflow: 'hidden',
  },
  walletAppliedPill: {
    color: '#10b981',
    backgroundColor: 'rgba(16,185,129,0.14)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  inlineRemoveBtn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    backgroundColor: 'rgba(239,68,68,0.12)',
    borderWidth: 1,
    borderColor: 'rgba(239,68,68,0.35)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  inlineApplyBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: G.glass3,
    borderWidth: 1,
    borderColor: G.borderAccent,
  },
  inlineApplyText: { color: G.accent, fontWeight: '800', fontSize: 11 },
  checkboxContainer: {
    width: 22,
    height: 22,
    borderRadius: 6,
    borderWidth: 1.5,
    borderColor: G.border3,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: G.bg,
  },
  checkboxActive: { backgroundColor: G.accent, borderColor: G.accent },
  checkboxActiveGreen: { backgroundColor: '#10b981', borderColor: '#10b981' },

  // 5. Sticky Smart Footer
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 14,
    paddingTop: 10,
    paddingBottom: 12,
    backgroundColor: G.glass1,
    borderTopWidth: 1,
    borderTopColor: G.border2,
  },
  footerPriceCol: { minWidth: 96, maxWidth: 140 },
  footerPriceRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6 },
  footerPrice: { color: G.textPrimary, fontWeight: '900', fontSize: 22 },
  footerStrikePrice: { color: '#777', fontSize: 12, fontWeight: '600', textDecorationLine: 'line-through' },
  footerDetailsLinkRow: { flexDirection: 'row', alignItems: 'center', gap: 2, marginTop: 1 },
  footerDetailsLink: { color: G.accent, fontSize: 11, fontWeight: '700' },
  footerCashbackHint: { color: '#10b981', fontSize: 10, fontWeight: '700', marginTop: 1 },
  cta: {
    flex: 1,
    backgroundColor: G.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scheduleCta: {
    marginTop: 12,
    backgroundColor: G.accent,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  paymentWrap: { marginTop: -10, marginBottom: -4 },
  ctaDisabled: { opacity: 0.45 },
  ctaText: { color: G.textOnAccent, fontWeight: '900', fontSize: 15 },

  // Fare Breakdown Modal
  fareModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    justifyContent: 'flex-end',
  },
  fareModalSheet: {
    backgroundColor: G.bg,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderWidth: 1,
    borderColor: G.border3,
    paddingBottom: 24,
    paddingTop: 8,
  },
  fareModalHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.2)',
    alignSelf: 'center',
    marginBottom: 10,
  },
  fareModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingBottom: 10,
    borderBottomWidth: 1,
    borderBottomColor: G.border2,
  },
  fareModalTitle: { color: G.textPrimary, fontWeight: '800', fontSize: 16 },
  fareBreakdownPro: { paddingHorizontal: 16, paddingTop: 12 },
  fareRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 5 },
  fareRowTotal: { paddingTop: 12, marginTop: 8, borderTopWidth: 1.5, borderTopColor: 'rgba(255,255,255,0.25)' },
  fareLabel: { color: G.textSecondary, fontWeight: '600', fontSize: 13 },
  fareValue: { color: G.textPrimary, fontWeight: '700', fontSize: 13 },
  fareTotalLabel: { color: G.textPrimary, fontWeight: '800', fontSize: 15 },
  fareTotalValue: { color: G.accent, fontWeight: '900', fontSize: 19 },

  // Schedule modal
  scheduleOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 18,
  },
  scheduleModal: {
    width: '100%',
    backgroundColor: G.bg,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: G.border3,
  },
  scheduleHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  scheduleTitle: { fontSize: 16, fontWeight: '900', color: G.textPrimary },
  scheduleClose: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: G.glass2,
    borderWidth: 1,
    borderColor: G.border3,
  },
  schedulePickupTime: { marginTop: 10, color: G.textSecondary, fontWeight: '800', textAlign: 'center' },
  schedulePickerWrap: {
    marginTop: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: G.bg,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: G.border3,
    paddingVertical: 6,
  },
  scheduleAndroidRow: {
    width: '100%',
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 12,
    gap: 10,
  },
  scheduleAndroidBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: G.glass2,
    borderWidth: 1,
    borderColor: G.border3,
  },
  scheduleAndroidBtnText: { color: G.textPrimary, fontWeight: '900' },
  scheduleError: { marginTop: 10, textAlign: 'center', color: '#FF4444', fontWeight: '800' },
});

export default RideConfirmScreen;
