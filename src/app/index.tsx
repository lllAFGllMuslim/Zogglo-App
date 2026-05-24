import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { useEffect, useRef, useState } from 'react';
import {
  Alert,
  Animated,
  BackHandler,
  Easing,
  Image,
  Platform,
  SafeAreaView,
  StatusBar,
  StyleSheet,
  Text,
  View
} from 'react-native';
import { WebView } from 'react-native-webview';

const WEBSITE_URL = 'https://zogglo.com';

const BRAND = {
  bg: '#EDF3FA',
  card: '#F8FBFF',
  text: '#06112B',
  accent: '#F58220',
  muted: '#6B7280',
};

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
    shouldShowAlert: true,
  }),
});

async function registerForPushNotifications() {
  try {
    if (!Device.isDevice) {
      Alert.alert('Notice', 'Push notifications only work on physical devices.');
      return null;
    }
    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;
    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }
    if (finalStatus !== 'granted') return null;
    if (Platform.OS === 'android') {
      await Notifications.setNotificationChannelAsync('default', {
        name: 'Zogglo Alerts',
        importance: Notifications.AndroidImportance.MAX,
        vibrationPattern: [0, 250, 250, 250],
        lightColor: BRAND.accent,
        sound: 'default',
      });
    }
    const tokenData = await Notifications.getExpoPushTokenAsync({
      projectId: '0f599986-00af-419d-8b43-4017381ee6c0',
    });
    const token = tokenData.data;
    await AsyncStorage.setItem('@zogglo_push_token', token);
    console.log('✅ Push Token:', token);
    return token;
  } catch (error) {
    console.log('❌ Push registration error:', error);
    return null;
  }
}

async function sendTokenToServer(userId: string, directToken: string | null = null) {
  try {
    const token = directToken || (await AsyncStorage.getItem('@zogglo_push_token'));
    if (!userId || !token) return;
    const formData = new FormData();
    formData.append('user_id', String(userId));
    formData.append('push_token', token);
    formData.append('platform', Platform.OS);
    formData.append('token_type', 'expo');
    await fetch(`${WEBSITE_URL}/auth/save_push_token`, {
      method: 'POST',
      body: formData,
      credentials: 'include',
      headers: { Accept: 'application/json' },
    });
    console.log('✅ Push token saved');
  } catch (err) {
    console.log('❌ Error sending token:', err);
  }
}

export default function App() {
  const webViewRef = useRef(null);
  const pushTokenRef = useRef<string | null>(null);
  const pendingUrlRef = useRef<string | null>(null); // ✅ stores notification URL until WebView ready
  const webViewReadyRef = useRef(false);             // ✅ tracks if WebView fired page_ready

  const [expoPushToken, setExpoPushToken] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [splashVisible, setSplashVisible] = useState(true);
  const [canGoBack, setCanGoBack] = useState(false);
  const [hasError, setHasError] = useState(false);
  const [currentUrl, setCurrentUrl] = useState(WEBSITE_URL);

  const splashScale       = useRef(new Animated.Value(1)).current;
  const splashOpacity     = useRef(new Animated.Value(1)).current;
  const splashCircleScale = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    Animated.timing(splashCircleScale, {
      toValue: 12,
      duration: 900,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: true,
    }).start();
  }, []);

  const dismissSplash = () => {
    Animated.parallel([
      Animated.timing(splashScale, {
        toValue: 1.18,
        duration: 650,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(splashOpacity, {
        toValue: 0,
        duration: 600,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start(() => {
      setSplashVisible(false);
      setIsLoading(false);
    });
  };

  // ✅ Smart navigation — waits for WebView if not ready yet
  const navigateToUrl = (url: string) => {
    console.log('🔗 navigateToUrl:', url);
    if (webViewReadyRef.current && webViewRef.current) {
      webViewRef.current.injectJavaScript(
        `window.location.href = ${JSON.stringify(url)}; true;`
      );
    } else {
      // Store it — will be consumed once page_ready fires
      pendingUrlRef.current = url;
      console.log('🔗 Stored as pending, waiting for page_ready');
    }
  };

  useEffect(() => {
    let mounted = true;

    registerForPushNotifications().then(token => {
      if (token && mounted) {
        pushTokenRef.current = token;
        setExpoPushToken(token);
      }
    });

    // ✅ Cold start: app was fully closed when notification was tapped
    Notifications.getLastNotificationResponseAsync().then(response => {
      if (!response) return;
      const data = response.notification.request.content.data;
      const targetUrl = data?.url
        ? String(data.url)
        : data?.car_id
          ? `${WEBSITE_URL}/car/${data.car_id}`
          : null;
      if (targetUrl) {
        console.log('🔗 Cold start URL:', targetUrl);
        navigateToUrl(targetUrl);
      }
    });

    const foregroundSub = Notifications.addNotificationReceivedListener(
      notification => { console.log('📩 Foreground notification:', notification); }
    );

    // ✅ App open or backgrounded when notification tapped
    const responseSub = Notifications.addNotificationResponseReceivedListener(
      response => {
        const data = response.notification.request.content.data;
        const targetUrl = data?.url
          ? String(data.url)
          : data?.car_id
            ? `${WEBSITE_URL}/car/${data.car_id}`
            : null;
        if (targetUrl) {
          console.log('🔗 Notification tapped URL:', targetUrl);
          navigateToUrl(targetUrl);
        }
      }
    );

    return () => {
      mounted = false;
      foregroundSub.remove();
      responseSub.remove();
    };
  }, []);

  useEffect(() => {
    const onBack = () => {
      if (canGoBack && webViewRef.current) {
        webViewRef.current.goBack();
        return true;
      }
      Alert.alert('Exit App', 'Are you sure you want to exit?', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Exit', onPress: () => BackHandler.exitApp() },
      ]);
      return true;
    };
    const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
    return () => sub.remove();
  }, [canGoBack]);

  const INJECTED_JS_BEFORE_LOAD = `
    (function() {
      window.IS_ZOGGLO_APP = true;
      window.APP_PLATFORM = '${Platform.OS}';
      window.ZOGGLO_EXPO_PUSH_TOKEN = ${JSON.stringify(expoPushToken || '')};

      function notifyReady() {
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: "page_ready" }));
        }
      }

      if (document.readyState === 'complete') {
        notifyReady();
      } else {
        window.addEventListener('load', notifyReady);
      }

      window.zoggloSendLoginToApp = function(userId) {
        if (window.ReactNativeWebView && userId) {
          window.ReactNativeWebView.postMessage(JSON.stringify({ type: "user_logged_in", user_id: String(userId) }));
          return true;
        }
        return false;
      };

      true;
    })();
  `;

  const handleMessage = async (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data);

      if (data.type === 'page_ready') {
        webViewReadyRef.current = true; // ✅ WebView is ready

        dismissSplash();

        // ✅ If a notification URL was waiting, navigate now
        if (pendingUrlRef.current) {
          const url = pendingUrlRef.current;
          pendingUrlRef.current = null;
          console.log('🔗 Flushing pending URL:', url);
          setTimeout(() => {
            webViewRef.current?.injectJavaScript(
              `window.location.href = ${JSON.stringify(url)}; true;`
            );
          }, 300);
        }
      }

      if (data.type === 'user_logged_in') {
        const userId = data.user_id;
        const tokenNow = pushTokenRef.current || expoPushToken;
        if (tokenNow) sendTokenToServer(userId, tokenNow);
      }

      if (data.type === 'user_logged_out') {
        AsyncStorage.removeItem('@zogglo_push_token');
      }
    } catch (e) {
      console.log('❌ WEBVIEW MESSAGE ERROR:', e);
    }
  };

  return (
    <SafeAreaView style={styles.safe}>
      <StatusBar backgroundColor={BRAND.bg} barStyle="dark-content" />

      {hasError ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorEmoji}>📡</Text>
          <Text style={styles.errorTitle}>No Internet Connection</Text>
          <Text style={styles.errorSub}>Please check your connection and try again.</Text>
          <Text
            style={styles.retryBtn}
            onPress={() => {
              setHasError(false);
              setIsLoading(true);
              setSplashVisible(true);
              webViewReadyRef.current = false;
              splashScale.setValue(1);
              splashOpacity.setValue(1);
              splashCircleScale.setValue(0);
              webViewRef.current?.reload();
            }}>
            Retry
          </Text>
        </View>
      ) : (
        <WebView
          ref={webViewRef}
          source={{ uri: currentUrl }}
          style={{ flex: 1 }}
          injectedJavaScriptBeforeContentLoaded={INJECTED_JS_BEFORE_LOAD}
          onMessage={handleMessage}
          onNavigationStateChange={state => {
            setCanGoBack(state.canGoBack);
            setCurrentUrl(state.url);
          }}
          onLoadStart={() => { setHasError(false); }}
          onError={event => {
            console.log('❌ WebView error:', event.nativeEvent);
            setHasError(true);
            setIsLoading(false);
            setSplashVisible(false);
          }}
          javaScriptEnabled={true}
          domStorageEnabled={true}
          sharedCookiesEnabled={true}
          thirdPartyCookiesEnabled={true}
          allowsBackForwardNavigationGestures={true}
          pullToRefreshEnabled={true}
          cacheEnabled={true}
          applicationNameForUserAgent="ZoggloApp/1.0 Expo"
        />
      )}

      {splashVisible && (
        <Animated.View
          style={[styles.splash, { opacity: splashOpacity, transform: [{ scale: splashScale }] }]}
          pointerEvents="none">

          <Animated.View
            style={[styles.splashCircle, { transform: [{ scale: splashCircleScale }] }]}
          />

          <View style={styles.splashLogoWrapper}>
            <Image
              source={require('../../assets/logo.png')}
              style={styles.splashLogo}
              resizeMode="contain"
            />
          </View>
        </Animated.View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: BRAND.bg },
  splash: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: BRAND.bg,
    justifyContent: 'center',
    alignItems: 'center',
    zIndex: 999,
  },
  splashCircle: {
    position: 'absolute',
    width: 80,
    height: 80,
    borderRadius: 40,
    backgroundColor: BRAND.accent,
    opacity: 0.12,
  },
  splashLogoWrapper: { alignItems: 'center', justifyContent: 'center' },
  splashLogo: { width: 160, height: 160, borderRadius: 10 },
  errorBox: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: BRAND.bg,
    padding: 30,
  },
  errorEmoji: { fontSize: 60, marginBottom: 18 },
  errorTitle: { fontSize: 24, fontWeight: '800', color: BRAND.text, marginBottom: 10 },
  errorSub: { fontSize: 15, color: BRAND.muted, textAlign: 'center', marginBottom: 30, lineHeight: 22 },
  retryBtn: {
    backgroundColor: BRAND.accent,
    color: '#fff',
    paddingHorizontal: 40,
    paddingVertical: 14,
    borderRadius: 12,
    fontWeight: '700',
    fontSize: 15,
    overflow: 'hidden',
  },
});