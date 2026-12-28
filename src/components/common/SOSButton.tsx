import React, { useRef, useEffect, useState, useCallback } from 'react';
import {
    View,
    Text,
    StyleSheet,
    TouchableOpacity,
    Animated,
    Easing,
    Linking,
    Platform,
    Modal,
    ActivityIndicator,
} from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import { G } from '../../constants/glassStyles';
import {
    triggerSOS,
    resolveEmergency,
    getEmergencyContacts,
    EmergencyContact,
} from '../../services/api';
import { showAlert } from './CustomAlert';

const EMERGENCY_CONTACTS_KEY = '@dmate_emergency_contacts';

interface Props {
    bookingId?: string;
    compact?: boolean;
}

const getCurrentCoords = async (): Promise<{ latitude: number; longitude: number }> => {
    try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted') {
            const req = await Location.requestForegroundPermissionsAsync();
            if (req.status !== 'granted') return { latitude: 0, longitude: 0 };
        }
        const loc = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
        return {
            latitude: Number(loc.coords.latitude) || 0,
            longitude: Number(loc.coords.longitude) || 0,
        };
    } catch {
        return { latitude: 0, longitude: 0 };
    }
};

const loadSavedContacts = async (): Promise<EmergencyContact[]> => {
    try {
        const remote = await getEmergencyContacts();
        if (Array.isArray(remote) && remote.length > 0) {
            void AsyncStorage.setItem(EMERGENCY_CONTACTS_KEY, JSON.stringify(remote)).catch(() => {});
            return remote;
        }
    } catch {}
    try {
        const raw = await AsyncStorage.getItem(EMERGENCY_CONTACTS_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const dialNumber = async (num: string, label: string) => {
    try {
        await Linking.openURL(`tel:${num}`);
    } catch {
        showAlert('Unable to Call', `Please dial ${num} (${label}) manually on your phone.`);
    }
};

const SOSButton = ({ bookingId, compact = false }: Props) => {
    const navigation = useNavigation<any>();
    const pulseAnim = useRef(new Animated.Value(0)).current;

    const [sheetVisible, setSheetVisible] = useState(false);
    const [isTriggered, setIsTriggered] = useState(false);
    const [isBusy, setIsBusy] = useState(false);
    const [emergencyId, setEmergencyId] = useState<string | null>(null);

    useEffect(() => {
        const pulse = Animated.loop(
            Animated.sequence([
                Animated.timing(pulseAnim, { toValue: 1, duration: 1200, easing: Easing.out(Easing.ease), useNativeDriver: true }),
                Animated.timing(pulseAnim, { toValue: 0, duration: 1200, easing: Easing.in(Easing.ease), useNativeDriver: true }),
            ])
        );
        pulse.start();
        return () => pulse.stop();
    }, [pulseAnim]);

    const handleTriggerSOS = useCallback(async (callEmergency: boolean = true) => {
        if (isBusy) return;
        setIsBusy(true);
        try {
            const { latitude, longitude } = await getCurrentCoords();
            try {
                const result = await triggerSOS({ bookingId, latitude, longitude });
                if (result?.emergencyId) {
                    setEmergencyId(result.emergencyId);
                }
            } catch {
                // Never block the emergency dialer if network/API is slow
            }
            setIsTriggered(true);

            if (callEmergency) {
                setSheetVisible(false);
                await dialNumber('112', 'National Emergency');
            }
        } finally {
            setIsBusy(false);
        }
    }, [bookingId, isBusy]);

    const handleSmsContacts = useCallback(async () => {
        if (isBusy) return;
        setIsBusy(true);
        try {
            const [contacts, coords] = await Promise.all([
                loadSavedContacts(),
                getCurrentCoords(),
            ]);

            if (contacts.length === 0) {
                setSheetVisible(false);
                setTimeout(() => {
                    showAlert(
                        'No Emergency Contacts',
                        'Add trusted contacts so you can alert them with your live GPS location in one tap.',
                        [
                            { text: 'Cancel', style: 'cancel' },
                            {
                                text: 'Add Contacts',
                                onPress: () => {
                                    try { navigation.navigate('EmergencyContacts'); } catch {}
                                },
                            },
                        ]
                    );
                }, 150);
                return;
            }

            // Log SOS to backend/admin in parallel (non-blocking)
            void triggerSOS({ bookingId, latitude: coords.latitude, longitude: coords.longitude })
                .then((res) => { if (res?.emergencyId) setEmergencyId(res.emergencyId); })
                .catch(() => {});
            setIsTriggered(true);

            const hasCoords = coords.latitude !== 0 || coords.longitude !== 0;
            const mapsLink = hasCoords
                ? `https://maps.google.com/?q=${coords.latitude},${coords.longitude}`
                : '';
            const msg = `🚨 SOS EMERGENCY from DriveGaadi!\n\nI need help immediately. Please call me now!${mapsLink ? `\n\nMy location: ${mapsLink}` : ''}${bookingId ? `\n\nRide Booking #${bookingId}` : ''}`;

            const phones = contacts.map((c) => c.phone).join(',');
            const smsUrl = Platform.OS === 'android'
                ? `sms:${phones}?body=${encodeURIComponent(msg)}`
                : `sms:${phones}&body=${encodeURIComponent(msg)}`;

            setSheetVisible(false);
            try {
                await Linking.openURL(smsUrl);
            } catch {
                showAlert('Unable to Open SMS', 'Please message your emergency contacts manually.');
            }
        } finally {
            setIsBusy(false);
        }
    }, [bookingId, isBusy, navigation]);

    const handleResolve = useCallback(() => {
        setSheetVisible(false);
        setTimeout(() => {
            showAlert('Mark yourself safe?', 'This will clear the active emergency alert.', [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: "I'm Safe",
                    onPress: async () => {
                        if (emergencyId) {
                            try { await resolveEmergency(emergencyId); } catch {}
                        }
                        setIsTriggered(false);
                        setEmergencyId(null);
                    },
                },
            ]);
        }, 150);
    }, [emergencyId]);

    const goToContacts = useCallback(() => {
        setSheetVisible(false);
        setTimeout(() => {
            try { navigation.navigate('EmergencyContacts'); } catch {}
        }, 120);
    }, [navigation]);

    const safetyModal = (
        <Modal
            visible={sheetVisible}
            transparent
            animationType="slide"
            onRequestClose={() => setSheetVisible(false)}
        >
            <TouchableOpacity
                activeOpacity={1}
                style={styles.sheetOverlay}
                onPress={() => setSheetVisible(false)}
            >
                <TouchableOpacity activeOpacity={1} style={styles.sheetCard} onPress={() => {}}>
                    <View style={styles.sheetHandle} />

                    <View style={styles.sheetHeader}>
                        <View style={styles.sheetHeaderIcon}>
                            <Icon name="shield-alert" size={22} color="#ef4444" />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.sheetTitle}>Emergency & Safety</Text>
                            <Text style={styles.sheetSub}>
                                {bookingId ? 'Active trip safety options' : 'Instant help & emergency helplines'}
                            </Text>
                        </View>
                        <TouchableOpacity
                            style={styles.sheetCloseBtn}
                            onPress={() => setSheetVisible(false)}
                            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                        >
                            <Icon name="close" size={20} color="#9CA3AF" />
                        </TouchableOpacity>
                    </View>

                    {isTriggered ? (
                        <TouchableOpacity style={styles.activeBanner} onPress={handleResolve} activeOpacity={0.85}>
                            <Icon name="check-circle" size={20} color="#fff" />
                            <Text style={styles.activeBannerText}>SOS Active — Tap to mark yourself safe</Text>
                        </TouchableOpacity>
                    ) : null}

                    {/* Primary action: SOS + Call 112 */}
                    <TouchableOpacity
                        style={[styles.primarySosBtn, isBusy && { opacity: 0.7 }]}
                        disabled={isBusy}
                        activeOpacity={0.85}
                        onPress={() => void handleTriggerSOS(true)}
                    >
                        {isBusy ? (
                            <ActivityIndicator size="small" color="#fff" />
                        ) : (
                            <>
                                <Icon name="phone-alert" size={22} color="#fff" />
                                <View style={{ flex: 1 }}>
                                    <Text style={styles.primarySosTitle}>Call 112 & Send SOS Alert</Text>
                                    <Text style={styles.primarySosSub}>Alerts DriveGaadi safety team with your GPS</Text>
                                </View>
                            </>
                        )}
                    </TouchableOpacity>

                    {/* Alert Emergency Contacts via SMS */}
                    <TouchableOpacity
                        style={styles.secondaryActionBtn}
                        disabled={isBusy}
                        activeOpacity={0.85}
                        onPress={() => void handleSmsContacts()}
                    >
                        <View style={[styles.actionIconBox, { backgroundColor: 'rgba(245,158,11,0.16)' }]}>
                            <Icon name="message-alert" size={20} color="#f59e0b" />
                        </View>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.secondaryActionTitle}>Alert Trusted Contacts (SMS)</Text>
                            <Text style={styles.secondaryActionSub}>Shares live Google Maps location link</Text>
                        </View>
                        <Icon name="chevron-right" size={20} color="#666" />
                    </TouchableOpacity>

                    {/* Helplines */}
                    <Text style={styles.helplineLabel}>Quick Helplines (India)</Text>
                    <View style={styles.helplineRow}>
                        {[
                            { num: '100', label: 'Police', icon: 'shield-account', color: '#3b82f6' },
                            { num: '108', label: 'Ambulance', icon: 'ambulance', color: '#10b981' },
                            { num: '1091', label: 'Women', icon: 'gender-female', color: '#a855f7' },
                            { num: '112', label: 'National', icon: 'phone-alert', color: '#ef4444' },
                        ].map((h) => (
                            <TouchableOpacity
                                key={h.num}
                                style={styles.helplineBtn}
                                activeOpacity={0.8}
                                onPress={() => {
                                    setSheetVisible(false);
                                    void dialNumber(h.num, h.label);
                                }}
                            >
                                <View style={[styles.helplineIcon, { backgroundColor: h.color }]}>
                                    <Icon name={h.icon as any} size={18} color="#fff" />
                                </View>
                                <Text style={styles.helplineNum}>{h.num}</Text>
                                <Text style={styles.helplineText}>{h.label}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    {/* Manage Contacts */}
                    <TouchableOpacity style={styles.manageRow} activeOpacity={0.8} onPress={goToContacts}>
                        <Icon name="account-multiple-plus" size={18} color="#C9A84C" />
                        <Text style={styles.manageText}>Manage Emergency Contacts</Text>
                        <Icon name="chevron-right" size={18} color="#C9A84C" />
                    </TouchableOpacity>
                </TouchableOpacity>
            </TouchableOpacity>
        </Modal>
    );

    // ── Compact button (headers across Tracking, Home, DriverOnline, Chat, Safety) ──
    if (compact) {
        return (
            <>
                <TouchableOpacity
                    style={isTriggered ? styles.compactActive : styles.compactBtn}
                    onPress={() => setSheetVisible(true)}
                    activeOpacity={0.8}
                    hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
                    accessibilityLabel="Emergency SOS"
                >
                    {isTriggered ? (
                        <Animated.View
                            style={[
                                styles.compactPulseRing,
                                {
                                    opacity: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.55, 0] }),
                                    transform: [{ scale: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.7] }) }],
                                },
                            ]}
                        />
                    ) : null}
                    <Icon name={isTriggered ? 'alert-circle' : 'shield-alert'} size={isTriggered ? 16 : 19} color={isTriggered ? '#fff' : '#ef4444'} />
                    {isTriggered ? <Text style={styles.compactActiveText}>SOS</Text> : null}
                </TouchableOpacity>
                {safetyModal}
            </>
        );
    }

    // ── Full button ──
    return (
        <>
            <TouchableOpacity
                style={isTriggered ? styles.triggeredContainer : styles.container}
                onPress={() => setSheetVisible(true)}
                activeOpacity={0.85}
                accessibilityLabel="Emergency SOS"
            >
                <Animated.View
                    style={[
                        isTriggered ? styles.pulseRingLarge : styles.pulseRing,
                        {
                            opacity: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }),
                            transform: [{ scale: pulseAnim.interpolate({ inputRange: [0, 1], outputRange: [1, 1.6] }) }],
                        },
                    ]}
                />
                <View style={isTriggered ? styles.triggeredInner : styles.inner}>
                    <Icon name={isTriggered ? 'alert-circle' : 'shield-alert'} size={isTriggered ? 26 : 22} color="#ffffff" />
                    <Text style={isTriggered ? styles.triggeredText : styles.text}>
                        {isTriggered ? 'ACTIVE' : 'SOS'}
                    </Text>
                </View>
            </TouchableOpacity>
            {safetyModal}
        </>
    );
};

const styles = StyleSheet.create({
    container: { alignItems: 'center', justifyContent: 'center', width: 64, height: 64 },
    pulseRing: {
        position: 'absolute', width: 64, height: 64, borderRadius: 32,
        borderWidth: 2, borderColor: '#ef4444',
    },
    pulseRingLarge: {
        position: 'absolute', width: 72, height: 72, borderRadius: 36,
        backgroundColor: '#ef4444',
    },
    inner: {
        width: 52, height: 52, borderRadius: 26, backgroundColor: '#ef4444',
        alignItems: 'center', justifyContent: 'center',
        elevation: 8, shadowColor: '#ef4444', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.5, shadowRadius: 10,
    },
    text: { fontSize: 9, fontWeight: '900', color: '#fff', letterSpacing: 1 },

    // Compact
    compactBtn: {
        width: 38, height: 38, borderRadius: 12,
        backgroundColor: 'rgba(239,68,68,0.12)',
        borderWidth: 1.5, borderColor: 'rgba(239,68,68,0.55)',
        alignItems: 'center', justifyContent: 'center',
    },
    compactActive: {
        flexDirection: 'row', alignItems: 'center', gap: 4,
        backgroundColor: '#ef4444', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12,
        elevation: 6, shadowColor: '#ef4444', shadowOffset: { width: 0, height: 3 }, shadowOpacity: 0.5, shadowRadius: 8,
    },
    compactPulseRing: {
        position: 'absolute', width: 38, height: 38, borderRadius: 12, backgroundColor: '#ef4444',
    },
    compactActiveText: { fontSize: 11, fontWeight: '900', color: '#fff', letterSpacing: 0.5 },

    // Triggered full
    triggeredContainer: { alignItems: 'center', justifyContent: 'center', width: 72, height: 72 },
    triggeredInner: {
        width: 64, height: 64, borderRadius: 32, backgroundColor: '#ef4444',
        alignItems: 'center', justifyContent: 'center',
        elevation: 12, shadowColor: '#ef4444', shadowOffset: { width: 0, height: 4 }, shadowOpacity: 0.6, shadowRadius: 14,
    },
    triggeredText: { fontSize: 8, fontWeight: '900', color: '#fff', letterSpacing: 0.5, marginTop: 1 },

    // Action Sheet Modal
    sheetOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.68)',
        justifyContent: 'flex-end',
    },
    sheetCard: {
        backgroundColor: G.bg,
        borderTopLeftRadius: 24,
        borderTopRightRadius: 24,
        paddingHorizontal: 20,
        paddingTop: 10,
        paddingBottom: Platform.OS === 'ios' ? 36 : 24,
        borderTopWidth: 1,
        borderColor: 'rgba(239,68,68,0.28)',
    },
    sheetHandle: {
        alignSelf: 'center',
        width: 40,
        height: 4,
        borderRadius: 2,
        backgroundColor: 'rgba(255,255,255,0.2)',
        marginBottom: 14,
    },
    sheetHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        marginBottom: 16,
    },
    sheetHeaderIcon: {
        width: 42,
        height: 42,
        borderRadius: 14,
        backgroundColor: 'rgba(239,68,68,0.14)',
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: 'rgba(239,68,68,0.35)',
    },
    sheetTitle: { fontSize: 18, fontWeight: '900', color: G.textPrimary },
    sheetSub: { fontSize: 12, color: G.textSecondary, marginTop: 2 },
    sheetCloseBtn: {
        width: 34,
        height: 34,
        borderRadius: 10,
        backgroundColor: G.glass2,
        alignItems: 'center',
        justifyContent: 'center',
    },
    activeBanner: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        backgroundColor: '#10b981',
        borderRadius: 12,
        paddingVertical: 11,
        marginBottom: 12,
    },
    activeBannerText: { color: '#fff', fontWeight: '800', fontSize: 13 },
    primarySosBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: '#dc2626',
        borderRadius: 16,
        paddingHorizontal: 16,
        paddingVertical: 15,
        marginBottom: 10,
    },
    primarySosTitle: { color: '#fff', fontSize: 15, fontWeight: '900' },
    primarySosSub: { color: 'rgba(255,255,255,0.82)', fontSize: 12, marginTop: 2 },
    secondaryActionBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        backgroundColor: G.glass2,
        borderRadius: 14,
        padding: 13,
        borderWidth: 1,
        borderColor: G.border2,
        marginBottom: 16,
    },
    actionIconBox: {
        width: 38,
        height: 38,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    secondaryActionTitle: { color: G.textPrimary, fontSize: 14, fontWeight: '800' },
    secondaryActionSub: { color: G.textSecondary, fontSize: 12, marginTop: 1 },
    helplineLabel: {
        fontSize: 11,
        fontWeight: '700',
        color: G.textSecondary,
        textTransform: 'uppercase',
        letterSpacing: 0.7,
        marginBottom: 10,
    },
    helplineRow: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        gap: 8,
        marginBottom: 16,
    },
    helplineBtn: { flex: 1, alignItems: 'center', gap: 5 },
    helplineIcon: {
        width: 44,
        height: 44,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
    },
    helplineNum: { fontSize: 13, fontWeight: '900', color: G.textPrimary },
    helplineText: { fontSize: 10, color: G.textSecondary, fontWeight: '600' },
    manageRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        paddingVertical: 12,
        borderRadius: 12,
        backgroundColor: 'rgba(201,168,76,0.1)',
        borderWidth: 1,
        borderColor: 'rgba(201,168,76,0.3)',
    },
    manageText: { fontSize: 13, fontWeight: '800', color: '#C9A84C' },
});

export default SOSButton;
