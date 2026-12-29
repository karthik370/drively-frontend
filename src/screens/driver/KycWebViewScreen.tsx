/**
 * KycWebViewScreen
 * ─────────────────
 * Opens the Didit hosted verification URL inside a WebView.
 * Handles ALL Didit completion paths reliably:
 *   1. Deep-link callback redirect (drivegaadi://, drively://, intent://, kyc-callback, kyc/callback)
 *      via BOTH onShouldStartLoadWithRequest AND onNavigationStateChange (Android SPA/JS redirects)
 *   2. postMessage / window.close() / clicking "Continue" on "You are verified" via injectedJavaScript
 *   3. Real-time Redux webhook completion (documentsVerified / kyc.status === 'COMPLETED')
 *   4. Single handledRef guard so confirmation runs once and cleanly exits straight to Home (Tabs)
 */
import React, { useRef, useState, useCallback, useEffect } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  BackHandler,
} from 'react-native';
import { WebView, WebViewNavigation } from 'react-native-webview';
const AnyWebView = WebView as unknown as React.ComponentType<any>;
import { SafeAreaView } from 'react-native-safe-area-context';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { MaterialCommunityIcons as Icon } from '@expo/vector-icons';
import { useAppDispatch, useAppSelector } from '../../redux/store';
import { loadKycStatus, loadDriverVerificationStatus } from '../../redux/slices/driverSlice';
import { loadUser } from '../../redux/slices/authSlice';
import { confirmKycSession } from '../../services/api';
import { colors } from '../../theme';
import { showAlert } from '../../components/common/CustomAlert';

const isCallbackUrl = (rawUrl: string): boolean => {
  const url = String(rawUrl || '').toLowerCase();
  if (!url) return false;
  return (
    url.startsWith('drivegaadi://') ||
    url.startsWith('drivegaadi%3a%2f%2f') ||
    url.startsWith('drively://') ||
    url.startsWith('drively%3a%2f%2f') ||
    url.includes('kyc-callback') ||
    url.includes('kyc/callback') ||
    (url.startsWith('intent://') && (url.includes('drivegaadi') || url.includes('drively') || url.includes('kyc')))
  );
};

// Hermes-safe query parser (avoids custom-scheme URLSearchParams quirks)
const parseCallbackParams = (rawUrl: string): { status: string; verificationSessionId: string } => {
  try {
    const decoded = decodeURIComponent(rawUrl);
    const qIndex = decoded.indexOf('?');
    if (qIndex === -1) return { status: '', verificationSessionId: '' };
    const query = decoded.slice(qIndex + 1).split('#')[0];
    const map: Record<string, string> = {};
    query.split('&').forEach((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (k) map[k] = v;
    });
    return {
      status: map.status || '',
      verificationSessionId: map.verificationSessionId || map.session_id || map.sessionId || '',
    };
  } catch {
    return { status: '', verificationSessionId: '' };
  }
};

// Hooks window.close, postMessage events, and clicks on Didit's "Continue" button
// after the "You are verified" screen renders — guarantees React Native always exits.
const DIDIT_BRIDGE_JS = `
(function () {
  if (window.__driveGaadiDiditBridgeInstalled) return;
  window.__driveGaadiDiditBridgeInstalled = true;

  var send = function (payload) {
    try {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    } catch (e) {}
  };

  // 1. Capture window.close()
  var origClose = window.close;
  window.close = function () {
    send({ type: 'DIDIT_WINDOW_CLOSE' });
    try { if (origClose) origClose.apply(window, arguments); } catch (e) {}
  };

  // 2. Forward Didit postMessage events (callback_method: 'both')
  window.addEventListener('message', function (ev) {
    try {
      var data = typeof ev.data === 'string' ? JSON.parse(ev.data) : ev.data;
      if (data && typeof data === 'object') {
        var st = String(data.status || data.decision || data.event || data.type || '');
        if (/approved|declined|in.?review|completed|verified|finish|close/i.test(st)) {
          send({ type: 'DIDIT_POST_MESSAGE', status: st, sessionId: data.session_id || data.verificationSessionId || '' });
        }
      }
    } catch (e) {}
  });

  // 3. Catch clicks on the final "Continue" / "Done" / "Finish" button on "You are verified"
  document.addEventListener('click', function (ev) {
    try {
      var el = ev.target;
      while (el && el !== document.body) {
        var tag = (el.tagName || '').toUpperCase();
        if (tag === 'BUTTON' || tag === 'A' || el.getAttribute('role') === 'button') {
          var label = ((el.innerText || el.textContent || '') + '').trim().toLowerCase();
          var pageText = ((document.body && document.body.innerText) || '').toLowerCase();
          var isDoneScreen =
            pageText.indexOf('you are verified') !== -1 ||
            pageText.indexOf('verification complete') !== -1 ||
            pageText.indexOf('under review') !== -1 ||
            pageText.indexOf('has your result') !== -1 ||
            pageText.indexOf('verification declined') !== -1 ||
            pageText.indexOf('could not be verified') !== -1;
          if (isDoneScreen && /^(continue|done|finish|close|back to app|proceed|return)/.test(label)) {
            send({ type: 'DIDIT_CONTINUE_CLICKED', label: label });
            break;
          }
        }
        el = el.parentElement;
      }
    } catch (e) {}
  }, true);
})();
true;
`;

const KycWebViewScreen = () => {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const dispatch = useAppDispatch();
  const verification = useAppSelector((s) => s.driver.verification);
  const kyc = useAppSelector((s) => s.driver.kyc);

  const { verificationUrl, sessionId } = route.params as {
    verificationUrl: string;
    sessionId: string;
  };

  const webViewRef = useRef<WebView>(null);
  const handledRef = useRef(false);
  const [isLoading, setIsLoading] = useState(true);
  const [hasError, setHasError] = useState(false);
  const [confirming, setConfirming] = useState(false);

  const isAlreadyVerified = Boolean(
    verification.documentsVerified || kyc?.status === 'COMPLETED'
  );

  // Cleanly exit WebView straight into Tabs (DriverTabs home or SelfieGate) when verified
  const exitToNextScreen = useCallback(
    (verified: boolean) => {
      try {
        if (verified) {
          navigation.reset({ index: 0, routes: [{ name: 'Tabs' }] });
          return;
        }
      } catch {
        // Fallback below
      }
      if (navigation.canGoBack()) {
        navigation.goBack();
      } else {
        navigation.navigate('Tabs');
      }
    },
    [navigation]
  );

  // ── Handle completion callback (runs once) ────────────────────────────────
  const handleCallback = useCallback(
    async (diditStatus: string, diditSessionId: string) => {
      if (handledRef.current) return;
      handledRef.current = true;
      setConfirming(true);

      try {
        const sid = diditSessionId || sessionId;
        const result = await confirmKycSession(sid, verificationUrl);

        await Promise.all([
          dispatch(loadKycStatus()),
          dispatch(loadUser()),
          dispatch(loadDriverVerificationStatus()),
        ]);

        const approved =
          result.kycCompleted ||
          String(result.status || '').toLowerCase() === 'approved';

        if (approved) {
          // Webhook may still be uploading selfie to Cloudinary — refresh again shortly
          setTimeout(() => {
            dispatch(loadUser());
            dispatch(loadDriverVerificationStatus());
          }, 3000);

          setConfirming(false);
          showAlert(
            '🎉 Verification Complete!',
            'Your identity has been verified successfully. Welcome to DriveGaadi!',
            [{ text: 'Continue', onPress: () => exitToNextScreen(true) }]
          );
          return;
        }

        setConfirming(false);
        if (result.status === 'Declined') {
          showAlert(
            'Verification Declined',
            'Your verification was declined. Please ensure your documents are clear and try again.',
            [{ text: 'Try Again', onPress: () => exitToNextScreen(false) }]
          );
          return;
        }

        if (result.status === 'In Review') {
          showAlert(
            'Under Review',
            "Your verification is under manual review. We'll notify you once it's complete.",
            [{ text: 'OK', onPress: () => exitToNextScreen(false) }]
          );
          return;
        }

        // Fallback: if webhook already flipped verified in Redux while confirm lagged
        if (isAlreadyVerified) {
          exitToNextScreen(true);
          return;
        }

        exitToNextScreen(false);
      } catch {
        await Promise.all([
          dispatch(loadKycStatus()),
          dispatch(loadUser()),
          dispatch(loadDriverVerificationStatus()),
        ]).catch(() => {});

        setConfirming(false);
        const approvedFallback =
          String(diditStatus || '').toLowerCase() === 'approved' || isAlreadyVerified;
        if (approvedFallback) {
          showAlert(
            'Verification Complete',
            "Your verification is complete. Taking you to the app now.",
            [{ text: 'Continue', onPress: () => exitToNextScreen(true) }]
          );
        } else {
          exitToNextScreen(false);
        }
      }
    },
    [dispatch, exitToNextScreen, isAlreadyVerified, sessionId, verificationUrl]
  );

  // Refresh user/verification if socket already marked driver verified while inside WebView
  useEffect(() => {
    if (!verification.documentsVerified) return;
    void dispatch(loadUser());
    void dispatch(loadKycStatus());
  }, [dispatch, verification.documentsVerified]);

  // ── Android back button ───────────────────────────────────────────────────
  useFocusEffect(
    useCallback(() => {
      const onBack = () => {
        if (isAlreadyVerified || handledRef.current) {
          exitToNextScreen(true);
          return true;
        }
        showAlert(
          'Cancel Verification?',
          'Your progress may be saved. You can resume this verification later.',
          [
            { text: 'Stay', style: 'cancel' },
            { text: 'Cancel', style: 'destructive', onPress: () => exitToNextScreen(false) },
          ]
        );
        return true;
      };

      const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
      return () => sub.remove();
    }, [exitToNextScreen, isAlreadyVerified])
  );

  // ── Intercept redirect via onShouldStartLoadWithRequest ───────────────────
  const onShouldStartLoadWithRequest = useCallback(
    (request: WebViewNavigation): boolean => {
      const url = request.url || '';
      if (isCallbackUrl(url)) {
        const { status, verificationSessionId } = parseCallbackParams(url);
        void handleCallback(status, verificationSessionId);
        return false;
      }
      return true;
    },
    [handleCallback]
  );

  // ── Also catch JS/SPA redirects skipped by Android onShouldStartLoad ──────
  const onNavigationStateChange = useCallback(
    (navState: WebViewNavigation) => {
      const url = navState?.url || '';
      if (isCallbackUrl(url)) {
        const { status, verificationSessionId } = parseCallbackParams(url);
        void handleCallback(status, verificationSessionId);
      }
    },
    [handleCallback]
  );

  // ── Catch postMessage, window.close(), and "Continue" clicks ──────────────
  const onMessage = useCallback(
    (event: any) => {
      try {
        const raw = event?.nativeEvent?.data;
        const msg = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (!msg || typeof msg !== 'object') return;
        if (
          msg.type === 'DIDIT_CONTINUE_CLICKED' ||
          msg.type === 'DIDIT_WINDOW_CLOSE' ||
          msg.type === 'DIDIT_POST_MESSAGE'
        ) {
          void handleCallback(String(msg.status || ''), String(msg.sessionId || ''));
        }
      } catch {
        // Ignore unrelated page messages
      }
    },
    [handleCallback]
  );

  const handleMainFrameError = useCallback(() => {
    setHasError(true);
    setIsLoading(false);
  }, []);

  const handleHttpError = useCallback(
    (event: any) => {
      const failedUrl = String(event?.nativeEvent?.url || '');
      const statusCode = Number(event?.nativeEvent?.statusCode || 0);
      // Ignore non-fatal subresource 404s (favicon, telemetry)
      if (statusCode >= 400 && (!failedUrl || failedUrl === verificationUrl || isCallbackUrl(failedUrl))) {
        if (isCallbackUrl(failedUrl)) {
          const { status, verificationSessionId } = parseCallbackParams(failedUrl);
          void handleCallback(status, verificationSessionId);
          return;
        }
        setHasError(true);
        setIsLoading(false);
      }
    },
    [handleCallback, verificationUrl]
  );

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity
          style={styles.closeBtn}
          onPress={() => {
            if (isAlreadyVerified || handledRef.current) {
              exitToNextScreen(true);
              return;
            }
            showAlert(
              'Cancel Verification?',
              'Your progress may be saved. You can resume later.',
              [
                { text: 'Stay', style: 'cancel' },
                { text: 'Cancel', style: 'destructive', onPress: () => exitToNextScreen(false) },
              ]
            );
          }}
        >
          <Icon name={isAlreadyVerified ? 'check' : 'close'} size={22} color={isAlreadyVerified ? '#10b981' : colors.textPrimary} />
        </TouchableOpacity>

        <View style={styles.headerCenter}>
          <Icon name="shield-check" size={18} color={colors.gold} />
          <Text style={styles.headerTitle}>Identity Verification</Text>
        </View>

        <View style={styles.diditBadge}>
          <Text style={styles.diditBadgeText}>secured by Didit</Text>
        </View>
      </View>

      {/* Instant 1-tap banner when webhook already approved while still on Didit screen */}
      {isAlreadyVerified && !confirming && (
        <TouchableOpacity
          activeOpacity={0.9}
          style={styles.verifiedBanner}
          onPress={() => exitToNextScreen(true)}
        >
          <Icon name="check-circle" size={18} color="#0A0A0A" />
          <Text style={styles.verifiedBannerText}>Verified! Tap to go to Home</Text>
          <Icon name="arrow-right" size={18} color="#0A0A0A" />
        </TouchableOpacity>
      )}

      {/* Progress bar while loading */}
      {isLoading && !hasError && (
        <View style={styles.loadingBar}>
          <View style={styles.loadingBarFill} />
        </View>
      )}

      {/* WebView */}
      {!hasError ? (
        <AnyWebView
          ref={webViewRef}
          source={{ uri: verificationUrl }}
          style={styles.webView}
          onLoadStart={() => setIsLoading(true)}
          onLoadEnd={() => setIsLoading(false)}
          onError={handleMainFrameError}
          onHttpError={handleHttpError}
          onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
          onNavigationStateChange={onNavigationStateChange}
          onMessage={onMessage}
          injectedJavaScript={DIDIT_BRIDGE_JS}
          injectedJavaScriptBeforeContentLoaded={DIDIT_BRIDGE_JS}
          mediaCapturePermissionGrantType="grant"
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          javaScriptEnabled
          domStorageEnabled
          startInLoadingState
          renderLoading={() => (
            <View style={styles.loadingOverlay}>
              <ActivityIndicator size="large" color={colors.gold} />
              <Text style={styles.loadingText}>Loading verification…</Text>
            </View>
          )}
        />
      ) : (
        <View style={styles.errorContainer}>
          <Icon name="wifi-off" size={56} color={colors.textSecondary} />
          <Text style={styles.errorTitle}>Connection Failed</Text>
          <Text style={styles.errorText}>
            Could not load the verification page. Please check your internet connection and try again.
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => {
              setHasError(false);
              setIsLoading(true);
              webViewRef.current?.reload();
            }}
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* Confirming overlay */}
      {confirming && (
        <View style={styles.confirmingOverlay}>
          <View style={styles.confirmingCard}>
            <ActivityIndicator size="large" color={colors.gold} />
            <Text style={styles.confirmingTitle}>Verifying your identity…</Text>
            <Text style={styles.confirmingSubtext}>This usually takes a few seconds</Text>
          </View>
        </View>
      )}
    </SafeAreaView>
  );
};

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0A0A0A' },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255,255,255,0.08)',
    backgroundColor: '#111111',
  },
  closeBtn: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: 'rgba(255,255,255,0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCenter: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  headerTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '600', letterSpacing: 0.2 },
  diditBadge: {
    backgroundColor: 'rgba(201,168,76,0.12)',
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.25)',
  },
  diditBadgeText: { color: '#C9A84C', fontSize: 10, fontWeight: '500' },
  verifiedBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#10b981',
    paddingVertical: 11,
    paddingHorizontal: 16,
  },
  verifiedBannerText: { color: '#0A0A0A', fontSize: 14, fontWeight: '800' },
  loadingBar: { height: 3, backgroundColor: 'rgba(255,255,255,0.06)' },
  loadingBarFill: { width: '60%', height: 3, backgroundColor: '#C9A84C', borderRadius: 2 },
  webView: { flex: 1 },
  loadingOverlay: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0A0A0A',
    gap: 12,
  },
  loadingText: { color: '#888', fontSize: 14 },
  errorContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32, gap: 16 },
  errorTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '700' },
  errorText: { color: '#888', fontSize: 14, textAlign: 'center', lineHeight: 21 },
  retryBtn: {
    backgroundColor: '#C9A84C',
    paddingHorizontal: 32,
    paddingVertical: 12,
    borderRadius: 12,
    marginTop: 8,
  },
  retryBtnText: { color: '#000', fontWeight: '700', fontSize: 15 },
  confirmingOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.85)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  confirmingCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 20,
    padding: 32,
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: 'rgba(201,168,76,0.2)',
  },
  confirmingTitle: { color: '#FFFFFF', fontSize: 17, fontWeight: '600' },
  confirmingSubtext: { color: '#888', fontSize: 13 },
});

export default KycWebViewScreen;
