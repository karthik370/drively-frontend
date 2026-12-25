import React, { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { G } from '../../constants/glassStyles';

import { listActivePromotions, Promotion } from '../../services/api';
import { showAlert } from '../../components/common/CustomAlert';

const PromoCodesScreen = ({ navigation, route }: any) => {
  const onSelect = route?.params?.onSelect as ((code: string) => void) | undefined;

  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState<Promotion[]>([]);

  const title = useMemo(() => (typeof onSelect === 'function' ? 'Select Promo Code' : 'Promo Codes'), [onSelect]);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    listActivePromotions()
      .then((p) => {
        if (!alive) return;
        setItems(p);
      })
      .catch((e: any) => {
        if (!alive) return;
        showAlert('Promos', e?.message || 'Failed to load promo codes');
      })
      .finally(() => {
        if (!alive) return;
        setLoading(false);
      });

    return () => {
      alive = false;
    };
  }, []);

  return (
    <SafeAreaView style={styles.container} edges={['top','bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{title}</Text>
        <View style={{ width: 40 }} />
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {loading ? (
          <View style={styles.center}>
            <ActivityIndicator size="small" color="#C9A84C" />
            <Text style={styles.centerText}>Loading promo codes…</Text>
          </View>
        ) : null}

        {!loading && items.length === 0 ? (
          <View style={styles.center}>
            <Icon name="ticket-percent" size={48} color="#d1d5db" />
            <Text style={styles.emptyTitle}>No promo codes</Text>
            <Text style={styles.emptySubtitle}>Check back later for offers.</Text>
          </View>
        ) : null}

        {items.map((p) => {
          const cashback = Number(p.walletCashback || 0);
          const instant = Number(p.value || 0);
          const total = Number(p.totalBenefit || instant + cashback);
          return (
            <TouchableOpacity
              key={p.id}
              style={styles.card}
              activeOpacity={0.8}
              onPress={() => {
                if (typeof onSelect === 'function') {
                  onSelect(p.code);
                  navigation.goBack();
                }
              }}
            >
              <View style={styles.cardRow}>
                <View style={styles.badge}>
                  <Icon name="ticket-percent" size={16} color="#C9A84C" />
                  <Text style={styles.code}>{p.code}</Text>
                </View>
                <View style={styles.rightWrap}>
                  {total > 0 ? (
                    <Text style={styles.savePill}>Save ₹{Math.round(total)}</Text>
                  ) : null}
                  {typeof onSelect === 'function' ? <Icon name="chevron-right" size={20} color="#9ca3af" /> : null}
                </View>
              </View>
              {cashback > 0 ? (
                <View style={styles.splitRow}>
                  <View style={styles.splitChip}>
                    <Icon name="tag-outline" size={12} color="#10b981" />
                    <Text style={styles.splitText}>₹{Math.round(instant)} instant off</Text>
                  </View>
                  <Text style={styles.splitPlus}>+</Text>
                  <View style={[styles.splitChip, styles.splitChipGold]}>
                    <Icon name="wallet-giftcard" size={12} color="#C9A84C" />
                    <Text style={[styles.splitText, { color: '#C9A84C' }]}>₹{Math.round(cashback)} wallet cashback</Text>
                  </View>
                </View>
              ) : null}
              {p.description ? <Text style={styles.desc}>{p.description}</Text> : null}
              <View style={styles.metaRow}>
                <Text style={styles.metaText}>
                  {Number(p.minOrderValue || 0) > 0 ? `Min order: ₹${Number(p.minOrderValue)}` : 'No min order'}
                </Text>
                <Text style={styles.metaText}>Valid till {new Date(p.validUntil).toLocaleDateString('en-IN')}</Text>
              </View>
            </TouchableOpacity>
          );
        })}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bgAlt },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: G.bg,
    borderBottomWidth: 1,
    borderBottomColor: G.border3,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    backgroundColor: G.glass2,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: G.border3,
  },
  headerTitle: { fontSize: 16, fontWeight: '700', color: G.textPrimary },
  content: { padding: 16, paddingBottom: 24 },
  center: { alignItems: 'center', paddingVertical: 30 },
  centerText: { marginTop: 10, color: G.textPrimary, fontWeight: '600' },
  emptyTitle: { marginTop: 12, fontSize: 18, fontWeight: '800', color: G.textPrimary },
  emptySubtitle: { marginTop: 6, fontSize: 13, color: G.textSecondary },
  card: {
    backgroundColor: G.bg,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: G.border3,
    marginBottom: 12,
  },
  cardRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: G.glass2,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 999,
  },
  code: { color: '#C9A84C', fontWeight: '900', letterSpacing: 0.6 },
  rightWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  savePill: {
    color: '#10b981',
    backgroundColor: 'rgba(16,185,129,0.14)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 999,
    fontSize: 11,
    fontWeight: '800',
    overflow: 'hidden',
  },
  splitRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 10, flexWrap: 'wrap' },
  splitChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(16,185,129,0.1)',
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: 8,
  },
  splitChipGold: { backgroundColor: 'rgba(201,168,76,0.12)' },
  splitText: { color: '#10b981', fontSize: 11, fontWeight: '700' },
  splitPlus: { color: G.textSecondary, fontSize: 12, fontWeight: '800' },
  desc: { marginTop: 10, color: G.textPrimary, fontWeight: '600', fontSize: 13 },
  metaRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 10 },
  metaText: { color: G.textSecondary, fontWeight: '600', fontSize: 12 },
});

export default PromoCodesScreen;
