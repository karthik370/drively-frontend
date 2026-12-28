import React, { useEffect, useState, useCallback } from 'react';
import {
  View, Text, StyleSheet, ScrollView, TouchableOpacity,
  Share, RefreshControl, ActivityIndicator, Clipboard,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { generateReferralCode, getReferralStats, getCustomerReferralStats } from '../../services/api';
import { useAppSelector } from '../../redux/store';
import { UserType } from '../../types';
import { showAlert } from '../../components/common/CustomAlert';
import { G } from '../../constants/glassStyles';
import { SOCKET_URL } from '../../constants/config';

// ─── Deep-link base URL (derived from active environment) ──────────────────
const APP_PLAY_STORE = 'https://play.google.com/store/apps/details?id=com.drively.app';
const DEEP_LINK_BASE = `${SOCKET_URL.replace(/\/+$/, '')}/ref`;  // e.g. https://p1.drivegaadi.app/ref/DMX4A2B1C

const ReferralScreen = ({ route, navigation }: any) => {
  const userType = useAppSelector((s) => s.auth.user?.userType);
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [rewardAmount, setRewardAmount] = useState(0);
  const [referredReward, setReferredReward] = useState(0);
  const [stats, setStats] = useState<any>(null);
  // Driver-to-customer referral state
  const [customerRefStats, setCustomerRefStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const isDriver = userType === UserType.DRIVER;
  const type = isDriver ? 'DRIVER' : 'CUSTOMER';

  const fetchData = useCallback(async () => {
    try {
      const promises: Promise<any>[] = [
        generateReferralCode(type),
        getReferralStats(),
      ];
      if (isDriver) promises.push(getCustomerReferralStats());

      const [codeRes, statsRes, custRefRes] = await Promise.all(promises);
      setReferralCode(codeRes?.referralCode ?? null);
      setRewardAmount(codeRes?.rewardAmount ?? 0);
      setReferredReward(codeRes?.referredReward ?? 0);
      setStats(statsRes);
      if (isDriver && custRefRes) setCustomerRefStats(custRefRes);
    } catch { }
    setLoading(false);
    setRefreshing(false);
  }, [type, isDriver]);

  // Pre-fill code from deep link if coming from route params
  useEffect(() => {
    const prefill = route?.params?.referralCode;
    if (prefill) setReferralCode(prefill);
  }, [route?.params?.referralCode]);

  useEffect(() => { fetchData(); }, [fetchData]);

  const onRefresh = () => { setRefreshing(true); fetchData(); };

  // ── Share driver-to-driver / customer-to-customer code ─────────────────────
  const shareCode = async () => {
    if (!referralCode) return;
    try {
      const deepLink = `${DEEP_LINK_BASE}/${referralCode}`;
      const msg = isDriver
        ? `Join DriveGaadi as a driver! Use my referral code: ${referralCode} and earn ₹${referredReward} on your first ride.\n\nTap to open: ${deepLink}\n\nOr download: ${APP_PLAY_STORE}`
        : `Get ₹${referredReward} off your first DriveGaadi ride! Use code: ${referralCode}.\n\nTap to open: ${deepLink}\n\nOr download: ${APP_PLAY_STORE}`;
      await Share.share({ message: msg });
    } catch { }
  };

  // ── Share driver-to-customer code ─────────────────────────────────────────
  const shareCustomerCode = async () => {
    if (!customerRefStats?.referralCode) return;
    try {
      const code = customerRefStats.referralCode;
      const deepLink = `${DEEP_LINK_BASE}/${code}`;
      const msg = `Book a driver for YOUR car on DriveGaadi! Use my code ${code} during signup.\n\nTap to open: ${deepLink}\n\nOr download: ${APP_PLAY_STORE}`;
      await Share.share({ message: msg });
    } catch { }
  };

  const copyCode = async (code: string) => {
    Clipboard.setString(code);
    showAlert('Copied!', 'Referral code copied to clipboard');
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
        <ActivityIndicator size="large" color="#C9A84C" style={{ marginTop: 80 }} />
      </SafeAreaView>
    );
  }

  const hasAppliedCode = !!stats?.myReferral;
  const nextMilestone = customerRefStats?.nextMilestone;
  const rewardedCount = customerRefStats?.rewardedCount ?? 0;
  const freeMonthsRemaining = customerRefStats?.freeMonthsRemaining ?? 0;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Refer & Earn</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* ═══════ SECTION 1: Same-type referral (Driver→Driver / Customer→Customer) ═══════ */}
        <View style={styles.heroCard}>
          <View style={styles.heroIconWrap}>
            <Icon name="gift" size={40} color="#ffffff" />
          </View>
          <Text style={styles.heroTitle}>
            {isDriver ? 'Refer Drivers' : 'Refer Friends'}
          </Text>
          <Text style={styles.heroSubtitle}>
            {isDriver
              ? `You earn ₹${rewardAmount} · New driver earns ₹${referredReward}`
              : `You earn ₹${rewardAmount} · Your friend earns ₹${referredReward}`}
          </Text>
        </View>

        {/* Referral Code */}
        <View style={styles.codeCard}>
          <Text style={styles.codeLabel}>Your Referral Code</Text>
          <View style={styles.codeRow}>
            <Text style={styles.codeValue}>{referralCode ?? '---'}</Text>
            <TouchableOpacity style={styles.copyBtn} onPress={() => copyCode(referralCode ?? '')}>
              <Icon name="content-copy" size={18} color="#C9A84C" />
            </TouchableOpacity>
          </View>
        </View>

        <TouchableOpacity style={styles.shareBtn} onPress={shareCode}>
          <Icon name="share-variant" size={20} color="#ffffff" />
          <Text style={styles.shareBtnText}>Share with friends</Text>
        </TouchableOpacity>

        {/* Referred-by indicator */}
        {hasAppliedCode && (
          <View style={styles.referredCard}>
            <Icon name="check-circle" size={20} color="#10b981" />
            <View style={{ marginLeft: 10, flex: 1 }}>
              <Text style={styles.referredTitle}>
                Referred by {stats.myReferral.referrerName}
              </Text>
              <Text style={styles.referredStatus}>
                {stats.myReferral.status === 'REWARDED'
                  ? `✅ ₹${stats.myReferral.reward} credited to your wallet`
                  : `⏳ Complete your first ride to earn ₹${stats.myReferral.reward}`}
              </Text>
            </View>
          </View>
        )}

        {/* Stats row */}
        <View style={styles.statsRow}>
          <View style={styles.statCard}>
            <Text style={styles.statNumber}>{stats?.totalReferrals ?? 0}</Text>
            <Text style={styles.statLabel}>Invited</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={styles.statNumber}>{stats?.rewardedReferrals ?? 0}</Text>
            <Text style={styles.statLabel}>Rewarded</Text>
          </View>
          <View style={styles.statCard}>
            <Text style={[styles.statNumber, { color: '#10b981' }]}>
              ₹{stats?.totalEarned ?? 0}
            </Text>
            <Text style={styles.statLabel}>Earned</Text>
          </View>
        </View>

        {/* Recent referrals */}
        {stats?.recentReferrals?.length > 0 && (
          <>
            <Text style={styles.sectionTitle}>Your Referrals</Text>
            {stats.recentReferrals.map((r: any) => (
              <View key={r.id} style={styles.refRow}>
                <View style={[styles.refIcon, r.status === 'REWARDED' ? styles.refIconRewarded : styles.refIconPending]}>
                  <Icon
                    name={r.status === 'REWARDED' ? 'check' : 'clock-outline'}
                    size={16}
                    color={r.status === 'REWARDED' ? '#10b981' : '#f59e0b'}
                  />
                </View>
                <View style={styles.refInfo}>
                  <Text style={styles.refName}>{r.name}</Text>
                  <Text style={styles.refStatus}>
                    {r.status === 'REWARDED' ? `Earned ₹${r.reward}` : 'Waiting for first ride'}
                  </Text>
                </View>
                <Text style={[styles.refReward, { color: r.status === 'REWARDED' ? '#10b981' : '#666' }]}>
                  {r.status === 'REWARDED' ? `+₹${r.reward}` : `₹${r.reward}`}
                </Text>
              </View>
            ))}
          </>
        )}

        {/* ═══════ SECTION 2: Driver→Customer referral (drivers only) ═══════ */}
        {isDriver && customerRefStats && (
          <>
            <View style={styles.divider} />

            {/* Hero */}
            <View style={[styles.heroCard, { backgroundColor: '#065f46' }]}>
              <View style={[styles.heroIconWrap, { backgroundColor: 'rgba(255,255,255,0.2)' }]}>
                <Icon name="account-arrow-right" size={40} color="#ffffff" />
              </View>
              <Text style={styles.heroTitle}>Refer Customers</Text>
              <Text style={styles.heroSubtitle}>
                Earn FREE subscription months instead of cash!
              </Text>
            </View>

            {/* Customer referral code */}
            <View style={[styles.codeCard, { borderColor: 'rgba(16,185,129,0.4)' }]}>
              <Text style={styles.codeLabel}>Your Customer Referral Code</Text>
              <View style={styles.codeRow}>
                <Text style={[styles.codeValue, { color: '#10b981' }]}>
                  {customerRefStats.referralCode ?? '---'}
                </Text>
                <TouchableOpacity style={styles.copyBtn} onPress={() => copyCode(customerRefStats.referralCode)}>
                  <Icon name="content-copy" size={18} color="#10b981" />
                </TouchableOpacity>
              </View>
            </View>

            <TouchableOpacity style={[styles.shareBtn, { backgroundColor: '#065f46' }]} onPress={shareCustomerCode}>
              <Icon name="share-variant" size={20} color="#ffffff" />
              <Text style={styles.shareBtnText}>Share with customers</Text>
            </TouchableOpacity>

            {/* Progress bar */}
            {nextMilestone && (
              <View style={styles.progressCard}>
                <View style={styles.progressHeader}>
                  <Text style={styles.progressTitle}>Progress to next milestone</Text>
                  <Text style={styles.progressCount}>{rewardedCount}/{nextMilestone.target}</Text>
                </View>
                <View style={styles.progressBarBg}>
                  <View
                    style={[
                      styles.progressBarFill,
                      { width: `${Math.min(100, (rewardedCount / nextMilestone.target) * 100)}%` },
                    ]}
                  />
                </View>
                <Text style={styles.progressHint}>
                  {nextMilestone.remaining} more customer{nextMilestone.remaining !== 1 ? 's' : ''} → {nextMilestone.freeMonths} FREE month{nextMilestone.freeMonths > 1 ? 's' : ''}!
                </Text>
              </View>
            )}

            {/* Milestones */}
            <Text style={styles.sectionTitle}>Milestones</Text>
            {(customerRefStats.milestones ?? []).map((m: any) => (
              <View key={m.count} style={[styles.milestoneRow, m.achieved && styles.milestoneRowDone]}>
                <View style={[styles.milestoneIcon, m.achieved ? styles.milestoneDone : styles.milestonePending]}>
                  <Icon name={m.achieved ? 'trophy' : 'lock-outline'} size={20} color={m.achieved ? '#C9A84C' : '#666'} />
                </View>
                <View style={styles.milestoneInfo}>
                  <Text style={styles.milestoneName}>Refer {m.count} Customers</Text>
                  <Text style={styles.milestoneDesc}>{m.freeMonths} FREE subscription month{m.freeMonths > 1 ? 's' : ''}</Text>
                </View>
                {m.achieved
                  ? <Icon name="check-circle" size={22} color="#10b981" />
                  : <Text style={styles.milestonePendingLabel}>{rewardedCount}/{m.count}</Text>}
              </View>
            ))}

            {/* Free months balance */}
            {freeMonthsRemaining > 0 && (
              <View style={styles.freeMonthBanner}>
                <Icon name="star-circle" size={28} color="#C9A84C" />
                <View style={{ marginLeft: 12, flex: 1 }}>
                  <Text style={styles.freeMonthTitle}>
                    🎉 You have {freeMonthsRemaining} FREE month{freeMonthsRemaining > 1 ? 's' : ''}!
                  </Text>
                  <Text style={styles.freeMonthDesc}>
                    Your next subscription renewal will be FREE. No payment needed!
                  </Text>
                </View>
              </View>
            )}

            {/* Customer referral list */}
            {customerRefStats.recentReferrals?.length > 0 && (
              <>
                <Text style={[styles.sectionTitle, { marginTop: 8 }]}>Referred Customers</Text>
                {customerRefStats.recentReferrals.map((r: any) => (
                  <View key={r.id} style={styles.refRow}>
                    <View style={[styles.refIcon, r.status === 'REWARDED' ? styles.refIconRewarded : styles.refIconPending]}>
                      <Icon
                        name={r.status === 'REWARDED' ? 'check' : 'clock-outline'}
                        size={16}
                        color={r.status === 'REWARDED' ? '#10b981' : '#f59e0b'}
                      />
                    </View>
                    <View style={styles.refInfo}>
                      <Text style={styles.refName}>{r.name}</Text>
                      <Text style={styles.refStatus}>
                        {r.status === 'REWARDED' ? '✅ Qualifying ride completed' : '⏳ Waiting for first ride'}
                      </Text>
                    </View>
                  </View>
                ))}
              </>
            )}
          </>
        )}

        {/* How it works */}
        <Text style={[styles.sectionTitle, { marginTop: 16 }]}>How it works</Text>
        <View style={styles.stepsCard}>
          {(isDriver ? [
            { icon: 'share-variant', text: 'Share your code with drivers or customers', color: '#7c3aed' },
            { icon: 'account-plus', text: 'They enter your code during signup', color: G.accent },
            { icon: 'car', text: 'They complete their first qualifying ride (45 min+, 5 km+)', color: '#f59e0b' },
            { icon: 'wallet-plus', text: 'Drivers → You both earn ₹ in wallet! Customers → You earn free subscription!', color: '#10b981' },
          ] : [
            { icon: 'share-variant', text: 'Share your code with friends', color: '#7c3aed' },
            { icon: 'account-plus', text: 'They enter your code during signup', color: G.accent },
            { icon: 'car', text: 'They complete their first ride', color: '#f59e0b' },
            { icon: 'wallet-plus', text: 'You both get ₹ credited to wallet!', color: '#10b981' },
          ]).map((step, i) => (
            <View key={i} style={styles.stepRow}>
              <View style={[styles.stepIcon, { backgroundColor: `${step.color}15` }]}>
                <Icon name={step.icon as any} size={20} color={step.color} />
              </View>
              <Text style={styles.stepText}>{step.text}</Text>
              {i < 3 && <View style={styles.stepConnector} />}
            </View>
          ))}
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bgAlt },
  header: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingHorizontal: 16, paddingVertical: 12,
    backgroundColor: G.bg, borderBottomWidth: 1, borderBottomColor: G.border3,
  },
  backBtn: {
    width: 40, height: 40, borderRadius: 12, backgroundColor: G.glass2,
    alignItems: 'center', justifyContent: 'center',
  },
  headerTitle: { fontSize: 17, fontWeight: '800', color: G.textPrimary },
  content: { padding: 16, paddingBottom: 40 },

  divider: { height: 1, backgroundColor: G.border3, marginVertical: 24 },

  heroCard: {
    backgroundColor: '#7c3aed', borderRadius: 20, padding: 24, alignItems: 'center', marginBottom: 16,
  },
  heroIconWrap: {
    width: 72, height: 72, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.3)',
    alignItems: 'center', justifyContent: 'center', marginBottom: 12,
  },
  heroTitle: { fontSize: 22, fontWeight: '900', color: '#ffffff', textAlign: 'center' },
  heroSubtitle: { fontSize: 13, color: 'rgba(255,255,255,0.8)', marginTop: 4, fontWeight: '600', textAlign: 'center' },

  codeCard: {
    backgroundColor: G.bg, borderRadius: 16, padding: 16, marginBottom: 12,
    borderWidth: 1.5, borderColor: G.border3, borderStyle: 'dashed',
  },
  codeLabel: { fontSize: 12, color: G.textSecondary, fontWeight: '600', marginBottom: 8 },
  codeRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  codeValue: { fontSize: 28, fontWeight: '900', color: G.textPrimary, letterSpacing: 2 },
  copyBtn: {
    width: 44, height: 44, borderRadius: 12, backgroundColor: G.glass2,
    alignItems: 'center', justifyContent: 'center',
  },
  shareBtn: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    backgroundColor: G.accent, borderRadius: 14, paddingVertical: 14, gap: 8, marginBottom: 16,
  },
  shareBtnText: { fontSize: 16, fontWeight: '800', color: '#ffffff' },

  referredCard: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(16,185,129,0.08)',
    borderRadius: 12, padding: 14, marginBottom: 16, borderWidth: 1, borderColor: 'rgba(16,185,129,0.2)',
  },
  referredTitle: { fontSize: 13, fontWeight: '700', color: '#10b981' },
  referredStatus: { fontSize: 12, color: G.textSecondary, marginTop: 2 },

  statsRow: { flexDirection: 'row', gap: 10, marginBottom: 20 },
  statCard: {
    flex: 1, backgroundColor: G.bg, borderRadius: 14, padding: 16, alignItems: 'center',
    borderWidth: 1, borderColor: G.border3,
  },
  statNumber: { fontSize: 24, fontWeight: '900', color: G.textPrimary },
  statLabel: { fontSize: 12, color: G.textSecondary, fontWeight: '600', marginTop: 4 },

  sectionTitle: { fontSize: 16, fontWeight: '800', color: G.textPrimary, marginBottom: 12 },
  refRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: G.bg,
    borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: G.border3,
  },
  refIcon: { width: 36, height: 36, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  refIconRewarded: { backgroundColor: 'rgba(16,185,129,0.1)' },
  refIconPending: { backgroundColor: 'rgba(245,158,11,0.1)' },
  refInfo: { flex: 1, marginLeft: 12 },
  refName: { fontSize: 13, fontWeight: '600', color: G.textPrimary },
  refStatus: { fontSize: 11, color: G.textMuted, marginTop: 2 },
  refReward: { fontSize: 15, fontWeight: '800' },

  // Progress bar
  progressCard: {
    backgroundColor: G.bg, borderRadius: 16, padding: 16, marginBottom: 16,
    borderWidth: 1, borderColor: 'rgba(16,185,129,0.3)',
  },
  progressHeader: { flexDirection: 'row', justifyContent: 'space-between', marginBottom: 10 },
  progressTitle: { fontSize: 13, fontWeight: '700', color: G.textPrimary },
  progressCount: { fontSize: 13, fontWeight: '900', color: '#10b981' },
  progressBarBg: { height: 10, backgroundColor: G.glass3, borderRadius: 6, overflow: 'hidden' },
  progressBarFill: { height: 10, backgroundColor: '#10b981', borderRadius: 6 },
  progressHint: { fontSize: 12, color: G.textSecondary, marginTop: 8, textAlign: 'center' },

  // Milestones
  milestoneRow: {
    flexDirection: 'row', alignItems: 'center', backgroundColor: G.bg,
    borderRadius: 14, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: G.border3,
  },
  milestoneRowDone: { borderColor: 'rgba(201,168,76,0.4)', backgroundColor: 'rgba(201,168,76,0.05)' },
  milestoneIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  milestoneDone: { backgroundColor: 'rgba(201,168,76,0.15)' },
  milestonePending: { backgroundColor: G.glass3 },
  milestoneInfo: { flex: 1, marginLeft: 12 },
  milestoneName: { fontSize: 14, fontWeight: '700', color: G.textPrimary },
  milestoneDesc: { fontSize: 12, color: G.textSecondary, marginTop: 2 },
  milestonePendingLabel: { fontSize: 13, fontWeight: '700', color: G.textMuted },

  // Free months banner
  freeMonthBanner: {
    flexDirection: 'row', alignItems: 'center',
    backgroundColor: 'rgba(201,168,76,0.1)', borderRadius: 16, padding: 16,
    borderWidth: 1, borderColor: 'rgba(201,168,76,0.4)', marginBottom: 16,
  },
  freeMonthTitle: { fontSize: 14, fontWeight: '800', color: G.textPrimary },
  freeMonthDesc: { fontSize: 12, color: G.textSecondary, marginTop: 3 },

  // How it works
  stepsCard: {
    backgroundColor: G.bg, borderRadius: 16, padding: 16,
    borderWidth: 1, borderColor: G.border3,
  },
  stepRow: { flexDirection: 'row', alignItems: 'center', marginBottom: 16, position: 'relative' },
  stepIcon: { width: 44, height: 44, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  stepText: { flex: 1, marginLeft: 14, fontSize: 13, fontWeight: '600', color: G.textPrimary },
  stepConnector: {
    position: 'absolute', left: 21, top: 44, width: 2, height: 16,
    backgroundColor: G.glass3,
  },
});

export default ReferralScreen;
