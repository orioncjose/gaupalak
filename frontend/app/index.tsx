/**
 * Gau Rakshak — Home screen.
 * Realistic white-cow-with-golden-horns visual, idle motion, Feed button,
 * wallet balance badge, mute toggle. Tapping Feed deducts INR 10 from the
 * wallet (via /api/feed) and animates the cow eating grass.
 */
import { useEffect, useRef, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  Pressable,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter, useFocusEffect } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withSequence,
  withTiming,
  withDelay,
  Easing,
  runOnJS,
} from "react-native-reanimated";
import { useAudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";

const COW_IDLE = require("../assets/images/cow_idle.png");
const COW_EATING = require("../assets/images/cow_eating.png");
const GRASS = require("../assets/images/grass.png");

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";

// Royalty-free audio (Pixabay CDN)
const FLUTE_URL = "https://cdn.pixabay.com/audio/2023/06/14/audio_d4d0c11bdb.mp3";
const COWBELL_URL = "https://cdn.pixabay.com/audio/2022/03/19/audio_d3e5a7e2b3.mp3";

type Me = {
  user_id: string;
  wallet_balance: number;
  total_donated: number;
  feed_count: number;
};

export default function Home() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [me, setMe] = useState<Me | null>(null);
  const [feeding, setFeeding] = useState(false);
  const [muted, setMuted] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const breathe = useSharedValue(1);
  const bobY = useSharedValue(0);
  const eatOpacity = useSharedValue(0);
  const grassOpacity = useSharedValue(0);
  const grassTranslate = useSharedValue(20);
  const sparkle = useSharedValue(0);

  // ----- audio -----
  const flute = useAudioPlayer(FLUTE_URL);
  const bell = useAudioPlayer(COWBELL_URL);

  useEffect(() => {
    if (flute) {
      flute.loop = true;
      flute.volume = muted ? 0 : 0.35;
      flute.play();
    }
    return () => {
      try {
        flute?.pause();
      } catch {}
    };
  }, [flute]);

  useEffect(() => {
    if (flute) flute.volume = muted ? 0 : 0.35;
  }, [muted, flute]);

  // ----- idle animations -----
  useEffect(() => {
    breathe.value = withRepeat(
      withSequence(
        withTiming(1.025, { duration: 1800, easing: Easing.inOut(Easing.quad) }),
        withTiming(1.0, { duration: 1800, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
    bobY.value = withRepeat(
      withSequence(
        withTiming(-4, { duration: 2200, easing: Easing.inOut(Easing.quad) }),
        withTiming(0, { duration: 2200, easing: Easing.inOut(Easing.quad) }),
      ),
      -1,
      false,
    );
  }, []);

  // ----- fetch user -----
  const fetchMe = useCallback(async () => {
    try {
      const r = await fetch(`${BACKEND_URL}/api/me`);
      if (!r.ok) throw new Error(`status ${r.status}`);
      const data = (await r.json()) as Me;
      setMe(data);
    } catch (e: any) {
      setErrorBanner("Unable to reach server. Pull to retry.");
    }
  }, []);

  useEffect(() => {
    fetchMe();
  }, [fetchMe]);

  useFocusEffect(
    useCallback(() => {
      fetchMe();
    }, [fetchMe]),
  );

  // ----- feeding flow -----
  const runEatAnimation = useCallback(() => {
    grassOpacity.value = withTiming(1, { duration: 350 });
    grassTranslate.value = withTiming(0, { duration: 350 });
    eatOpacity.value = withDelay(150, withTiming(1, { duration: 450 }));
    sparkle.value = withSequence(
      withTiming(1, { duration: 300 }),
      withDelay(2200, withTiming(0, { duration: 500 })),
    );

    // reset after ~3s
    setTimeout(() => {
      eatOpacity.value = withTiming(0, { duration: 600 });
      grassOpacity.value = withDelay(400, withTiming(0, { duration: 500 }));
      grassTranslate.value = withDelay(400, withTiming(20, { duration: 500 }));
      runOnJS(setFeeding)(false);
    }, 2800);
  }, []);

  const handleFeed = async () => {
    if (feeding) return;
    if (!me) return;
    if (me.wallet_balance < 10) {
      setErrorBanner("Not enough balance. Please recharge your wallet.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setFeeding(true);
    setErrorBanner(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

    try {
      // Optimistically play sound + animation
      try {
        if (bell) {
          bell.seekTo(0);
          bell.volume = muted ? 0 : 0.8;
          bell.play();
        }
      } catch {}
      runEatAnimation();

      const r = await fetch(`${BACKEND_URL}/api/feed`, { method: "POST" });
      if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || `status ${r.status}`);
      }
      const updated = (await r.json()) as Me;
      setMe(updated);
    } catch (e: any) {
      setErrorBanner("Feed failed. Please try again.");
      setFeeding(false);
    }
  };

  // ----- animated styles -----
  const cowStyle = useAnimatedStyle(() => ({
    transform: [{ scale: breathe.value }, { translateY: bobY.value }],
  }));
  const idleStyle = useAnimatedStyle(() => ({
    opacity: 1 - eatOpacity.value,
  }));
  const eatStyle = useAnimatedStyle(() => ({
    opacity: eatOpacity.value,
  }));
  const grassStyle = useAnimatedStyle(() => ({
    opacity: grassOpacity.value,
    transform: [{ translateY: grassTranslate.value }],
  }));
  const sparkleStyle = useAnimatedStyle(() => ({
    opacity: sparkle.value,
  }));

  const lowBalance = (me?.wallet_balance ?? 0) < 10;

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <LinearGradient
        colors={["#FFE9C7", "#FFF8F0", "#FFE9C7"]}
        style={StyleSheet.absoluteFill}
      />

      {/* Top bar */}
      <SafeAreaView edges={["top"]} style={styles.topSafe}>
        <View style={styles.topBar}>
          <TouchableOpacity
            testID="mute-toggle"
            onPress={() => setMuted((m) => !m)}
            style={styles.iconBtn}
          >
            <Ionicons
              name={muted ? "volume-mute" : "volume-medium"}
              size={22}
              color="#7A4A1E"
            />
          </TouchableOpacity>

          <View style={styles.titleWrap}>
            <Text style={styles.titleHindi}>गौ रक्षक</Text>
            <Text style={styles.titleEnglish}>GAU RAKSHAK</Text>
          </View>

          <TouchableOpacity
            testID="wallet-balance-card"
            style={styles.walletBadge}
            onPress={() => router.push("/wallet")}
          >
            <Ionicons name="wallet" size={16} color="#7A4A1E" />
            <Text style={styles.walletText} testID="wallet-balance-text">
              ₹{me?.wallet_balance ?? "—"}
            </Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>

      {/* Cow stage */}
      <View style={styles.stage}>
        <View style={styles.haloRing} />
        <View style={styles.haloRingInner} />

        <Animated.View style={[styles.cowWrap, cowStyle]}>
          <Animated.View style={[StyleSheet.absoluteFill, idleStyle]}>
            <Image source={COW_IDLE} style={styles.cowImg} resizeMode="contain" />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, eatStyle]}>
            <Image source={COW_EATING} style={styles.cowImg} resizeMode="contain" />
          </Animated.View>
        </Animated.View>

        {/* grass overlay near cow's mouth/feet */}
        <Animated.View style={[styles.grassWrap, grassStyle]} pointerEvents="none">
          <Image source={GRASS} style={styles.grassImg} resizeMode="contain" />
        </Animated.View>

        {/* sparkles */}
        <Animated.View style={[styles.sparkleWrap, sparkleStyle]} pointerEvents="none">
          <Ionicons name="sparkles" size={28} color="#D4AF37" style={styles.sparkleA} />
          <Ionicons name="sparkles" size={20} color="#FF9933" style={styles.sparkleB} />
          <Ionicons name="sparkles" size={24} color="#D4AF37" style={styles.sparkleC} />
        </Animated.View>
      </View>

      {/* Stats card */}
      <View style={styles.statsRow}>
        <View style={styles.statCard} testID="stat-feeds">
          <Text style={styles.statValue}>{me?.feed_count ?? 0}</Text>
          <Text style={styles.statLabel}>Feeds</Text>
        </View>
        <View style={styles.statCard} testID="stat-donated">
          <Text style={styles.statValue}>₹{me?.total_donated ?? 0}</Text>
          <Text style={styles.statLabel}>Donated</Text>
        </View>
      </View>

      {/* Error banner */}
      {errorBanner ? (
        <Pressable
          testID="error-banner"
          style={styles.errorBanner}
          onPress={() => setErrorBanner(null)}
        >
          <Text style={styles.errorText}>{errorBanner}</Text>
        </Pressable>
      ) : null}

      {/* Bottom action */}
      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 16 }]}>
        {lowBalance ? (
          <TouchableOpacity
            testID="recharge-cta"
            style={styles.rechargeCta}
            onPress={() => router.push("/wallet")}
          >
            <Ionicons name="add-circle" size={22} color="#FFFFFF" />
            <Text style={styles.feedText}>Recharge Wallet</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            testID="feed-cow-button"
            style={[styles.feedBtn, feeding && styles.feedBtnBusy]}
            disabled={feeding}
            onPress={handleFeed}
            activeOpacity={0.85}
          >
            {feeding ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Ionicons name="leaf" size={22} color="#FFFFFF" />
                <Text style={styles.feedText}>Feed  ·  ₹10</Text>
              </>
            )}
          </TouchableOpacity>
        )}
        <Text style={styles.helperText}>
          Tap to offer grass · Each feed donates ₹10
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#FFF8F0" },

  topSafe: { zIndex: 5 },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingTop: 6,
    paddingBottom: 8,
  },
  iconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "rgba(255,255,255,0.7)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#E8C97A",
  },
  titleWrap: { alignItems: "center" },
  titleHindi: {
    fontSize: 22,
    color: "#7A4A1E",
    fontWeight: "700",
    letterSpacing: 0.5,
  },
  titleEnglish: {
    fontSize: 10,
    color: "#A26A2E",
    letterSpacing: 3,
    marginTop: 2,
    fontWeight: "600",
  },
  walletBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: "#FFFFFF",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#D4AF37",
  },
  walletText: { color: "#7A4A1E", fontWeight: "700", fontSize: 14 },

  stage: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
  },
  haloRing: {
    position: "absolute",
    width: 360,
    height: 360,
    borderRadius: 180,
    borderWidth: 1,
    borderColor: "rgba(212,175,55,0.35)",
  },
  haloRingInner: {
    position: "absolute",
    width: 300,
    height: 300,
    borderRadius: 150,
    borderWidth: 1,
    borderColor: "rgba(212,175,55,0.25)",
  },
  cowWrap: {
    width: 340,
    height: 340,
    alignItems: "center",
    justifyContent: "center",
  },
  cowImg: { width: "100%", height: "100%" },
  grassWrap: {
    position: "absolute",
    bottom: 30,
    width: 140,
    height: 90,
    alignItems: "center",
    justifyContent: "center",
  },
  grassImg: { width: "100%", height: "100%" },

  sparkleWrap: { position: "absolute", width: 340, height: 340 },
  sparkleA: { position: "absolute", top: 40, left: 40 },
  sparkleB: { position: "absolute", top: 60, right: 50 },
  sparkleC: { position: "absolute", bottom: 80, left: 80 },

  statsRow: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    marginBottom: 8,
  },
  statCard: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#F0E0B8",
  },
  statValue: { fontSize: 20, fontWeight: "700", color: "#7A4A1E" },
  statLabel: {
    fontSize: 11,
    color: "#A26A2E",
    letterSpacing: 1.5,
    marginTop: 2,
    textTransform: "uppercase",
  },

  errorBanner: {
    marginHorizontal: 16,
    marginTop: 8,
    backgroundColor: "#FFF0DA",
    borderColor: "#D88E3C",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  errorText: { color: "#7A4A1E", fontSize: 13, textAlign: "center" },

  bottomBar: { paddingHorizontal: 24, paddingTop: 12, alignItems: "center" },
  feedBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#4CAF50",
    paddingVertical: 18,
    borderRadius: 9999,
    shadowColor: "#2E7D32",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  feedBtnBusy: { backgroundColor: "#7CB87E" },
  feedText: {
    color: "#FFFFFF",
    fontSize: 18,
    fontWeight: "700",
    letterSpacing: 1.2,
  },
  rechargeCta: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#FF9933",
    paddingVertical: 18,
    borderRadius: 9999,
    shadowColor: "#CC7A29",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  helperText: {
    marginTop: 10,
    fontSize: 12,
    color: "#A26A2E",
    letterSpacing: 0.5,
  },
});
