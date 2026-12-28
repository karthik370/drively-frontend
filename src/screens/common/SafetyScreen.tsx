import React from 'react';
import { Linking, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useAppSelector } from '../../redux/store';
import SOSButton from '../../components/common/SOSButton';
import { showAlert } from '../../components/common/CustomAlert';
import { G } from '../../constants/glassStyles';

const SafetyScreen = ({ navigation }: any) => {
  const currentBooking = useAppSelector((s) => s.booking.currentBooking);

  const dial = async (num: string, label: string) => {
    try {
      await Linking.openURL(`tel:${num}`);
    } catch {
      showAlert('Unable to Call', `Please dial ${num} (${label}) manually on your phone.`);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Icon name="arrow-left" size={22} color="#C9A84C" />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Safety</Text>
        <SOSButton bookingId={currentBooking?.id ? String(currentBooking.id) : undefined} compact />
      </View>

      <ScrollView contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <View style={styles.emergencyCard}>
          <View style={styles.emergencyTop}>
            <Icon name="shield-alert" size={24} color="#ef4444" />
            <View style={{ flex: 1 }}>
              <Text style={styles.emergencyTitle}>Need Emergency Help?</Text>
              <Text style={styles.emergencySub}>Tap the red SOS icon anytime or call directly below.</Text>
            </View>
          </View>

          <View style={styles.helplineRow}>
            {[
              { num: '112', label: 'National', icon: 'phone-alert', color: '#ef4444' },
              { num: '100', label: 'Police', icon: 'shield-account', color: '#3b82f6' },
              { num: '108', label: 'Ambulance', icon: 'ambulance', color: '#10b981' },
              { num: '1091', label: 'Women', icon: 'gender-female', color: '#a855f7' },
            ].map((h) => (
              <TouchableOpacity
                key={h.num}
                style={styles.helplineBtn}
                activeOpacity={0.8}
                onPress={() => void dial(h.num, h.label)}
              >
                <View style={[styles.helplineIcon, { backgroundColor: h.color }]}>
                  <Icon name={h.icon as any} size={18} color="#fff" />
                </View>
                <Text style={styles.helplineNum}>{h.num}</Text>
                <Text style={styles.helplineLabel}>{h.label}</Text>
              </TouchableOpacity>
            ))}
          </View>

          <TouchableOpacity
            style={styles.contactsBtn}
            activeOpacity={0.85}
            onPress={() => navigation.navigate('EmergencyContacts')}
          >
            <Icon name="account-multiple-plus" size={18} color="#0A0A0A" />
            <Text style={styles.contactsBtnText}>Manage Emergency Contacts & SOS</Text>
          </TouchableOpacity>
        </View>

        <View style={styles.card}>
          <Text style={styles.title}>Drive safe. Earn more. Stay protected.</Text>
          <Text style={styles.text}>
            DriveGaadi is built for professional drivers. Your safety and the customer's safety are the top priority.
          </Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Before you start</Text>
          <Text style={styles.text}>Keep your phone charged and internet ON.</Text>
          <Text style={styles.text}>Check brakes, lights, tyres and mirrors.</Text>
          <Text style={styles.text}>Keep documents ready and vehicle clean.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>During the trip</Text>
          <Text style={styles.text}>Follow speed limits and avoid harsh braking.</Text>
          <Text style={styles.text}>Use navigation safely. Don’t use the phone while driving.</Text>
          <Text style={styles.text}>Be polite, professional and follow app rules.</Text>
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>If you feel unsafe</Text>
          <Text style={styles.text}>Stop at a safe public place.</Text>
          <Text style={styles.text}>Call emergency services if required.</Text>
          <Text style={styles.text}>Report the issue in Help & Support with booking details.</Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: G.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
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
  headerTitle: { fontSize: 16, fontWeight: '800', color: G.textPrimary },
  content: { padding: 16, paddingBottom: 24 },
  emergencyCard: {
    backgroundColor: 'rgba(239,68,68,0.08)',
    borderWidth: 1.5,
    borderColor: 'rgba(239,68,68,0.35)',
    borderRadius: 16,
    padding: 16,
    marginBottom: 14,
  },
  emergencyTop: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 14 },
  emergencyTitle: { fontSize: 16, fontWeight: '900', color: G.textPrimary },
  emergencySub: { fontSize: 12, color: G.textSecondary, marginTop: 2 },
  helplineRow: { flexDirection: 'row', justifyContent: 'space-between', gap: 8, marginBottom: 14 },
  helplineBtn: { flex: 1, alignItems: 'center', gap: 4 },
  helplineIcon: { width: 42, height: 42, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  helplineNum: { fontSize: 13, fontWeight: '900', color: G.textPrimary },
  helplineLabel: { fontSize: 10, fontWeight: '600', color: G.textSecondary },
  contactsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#C9A84C',
    borderRadius: 12,
    paddingVertical: 12,
  },
  contactsBtnText: { fontSize: 13, fontWeight: '900', color: '#0A0A0A' },
  card: {
    borderWidth: 1,
    borderColor: G.border3,
    borderRadius: 14,
    padding: 14,
    marginBottom: 12,
  },
  title: { fontSize: 18, fontWeight: '900', color: G.textPrimary },
  sectionTitle: { fontSize: 16, fontWeight: '900', color: G.textPrimary },
  text: { marginTop: 8, color: '#CCCCCC', fontWeight: '700', lineHeight: 20 },
});

export default SafetyScreen;
