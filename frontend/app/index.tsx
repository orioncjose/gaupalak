/**
 * Gau Sevak — Home screen.
 *
 * - Animated cow GIFs (idle + eating) rendered via expo-image
 * - Time-aware bonus (Brahma Muhurta 04:00–06:00, Godhuli 16:30–19:30, both 2x)
 * - Tagline, milestone badges (10/50/100 Punya), daily darshan streak
 * - Scrollable leaderboard with optional self-name
 * - Razorpay wallet recharge (MOCK in dev)
 */
import { useEffect, useState, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  Pressable,
  ScrollView,
  Modal,
  TextInput,
  KeyboardAvoidingView,
  Platform,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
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
  interpolate,
} from "react-native-reanimated";
import { useAudioPlayer } from "expo-audio";
import * as Haptics from "expo-haptics";

const COW_IDLE = require("../assets/images/cow_idle.gif");
const COW_EATING = require("../assets/images/cow_eating.gif");

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";

const FLUTE_URL = "https://cdn.pixabay.com/audio/2023/06/14/audio_d4d0c11bdb.mp3";
const COWBELL_URL = "https://cdn.pixabay.com/audio/2022/03/19/audio_d3e5a7e2b3.mp3";
const TEMPLE_BELL_URL = "https://cdn.pixabay.com/audio/2022/03/10/audio_eddb1c01a3.mp3";

const PETAL_COUNT = 14;
const PETAL_POSITIONS = Array.from({ length: PETAL_COUNT }, (_, i) => ({
  left: `${(i * 100) / PETAL_COUNT + (i % 2 === 0 ? 3 : 7)}%`,
  delay: (i % 6) * 120,
  size: 18 + (i % 3) * 4,
  spin: i % 2 === 0 ? 1 : -1,
}));

type Bonus = {
  name: string | null;
  multiplier: number;
  ends_at: string | null;
};

type Milestone = {
  threshold: number;
  title: string;
  icon: string;
  unlocked: boolean;
};

type Me = {
  user_id: string;
  name: string;
  wallet_balance: number;
  total_donated: number;
  feed_count: number;
  punya: number;
  streak_days: number;
  bonus: Bonus;
  milestones: Milestone[];
};

type Donor = {
  donor_id: string;
  name: string;
  punya: number;
  total_donated: number;
  is_you: boolean;
};

export default function Home() {
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const [me, setMe] = useState<Me | null>(null);
  const [leaderboard, setLeaderboard] = useState<Donor[]>([]);
  const [feeding, setFeeding] = useState(false);
  const [muted, setMuted] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [nameModal, setNameModal] = useState(false);
  const [nameDraft, setNameDraft] = useState("");

  // ----- feeding animation values (cow itself is a GIF, so no idle transform) -----
  const showEating = useSharedValue(0);
  const divineRot = useSharedValue(0);
  const divineOpacity = useSharedValue(0);
  const petalsActive = useSharedValue(0);

  // ----- audio -----
  const flute = useAudioPlayer(FLUTE_URL);
  const bell = useAudioPlayer(COWBELL_URL);
  const templeBell = useAudioPlayer(TEMPLE_BELL_URL);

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

  // ----- data -----
  const fetchAll = useCallback(async () => {
    try {
      const [meRes, lbRes] = await Promise.all([
        fetch(`${BACKEND_URL}/api/me`).then((r) => r.json()),
        fetch(`${BACKEND_URL}/api/leaderboard`).then((r) => r.json()),
      ]);
      setMe(meRes);
      setLeaderboard(lbRes);
    } catch {
      setErrorBanner("Unable to reach server. Pull down to retry.");
    }
  }, []);

  useEffect(() => {
    fetchAll();
  }, [fetchAll]);

  useFocusEffect(
    useCallback(() => {
      fetchAll();
    }, [fetchAll]),
  );

  // ----- feeding flow -----
  const runFeedAnimation = useCallback(() => {
    showEating.value = withTiming(1, { duration: 400 });

    divineOpacity.value = withSequence(
      withTiming(1, { duration: 350 }),
      withDelay(2400, withTiming(0, { duration: 700 })),
    );
    divineRot.value = 0;
    divineRot.value = withTiming(1, { duration: 3000, easing: Easing.linear });

    petalsActive.value = 0;
    petalsActive.value = withTiming(1, { duration: 3000, easing: Easing.linear });

    setTimeout(() => {
      showEating.value = withTiming(0, { duration: 500 });
      runOnJS(setFeeding)(false);
    }, 3000);
  }, []);

  const handleFeed = async () => {
    if (feeding || !me) return;
    if (me.wallet_balance < 10) {
      setErrorBanner("Not enough balance. Please recharge your wallet.");
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      return;
    }
    setFeeding(true);
    setErrorBanner(null);
    Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Heavy);

    try {
      try {
        if (templeBell) {
          templeBell.seekTo(0);
          templeBell.volume = muted ? 0 : 0.9;
          templeBell.play();
        }
        if (bell) {
          bell.seekTo(0);
          bell.volume = muted ? 0 : 0.7;
          bell.play();
        }
      } catch {}
      runFeedAnimation();

      const r = await fetch(`${BACKEND_URL}/api/feed`, { method: "POST" });
      if (!r.ok) throw new Error(await r.text());
      const updated = (await r.json()) as Me;
      setMe(updated);
      setTimeout(() => {
        fetch(`${BACKEND_URL}/api/leaderboard`)
          .then((r) => r.json())
          .then(setLeaderboard)
          .catch(() => {});
      }, 1500);
    } catch {
      setErrorBanner("Feed failed. Please try again.");
      setFeeding(false);
    }
  };

  // ----- name submit -----
  const openNameModal = () => {
    setNameDraft(me?.name ?? "");
    setNameModal(true);
  };

  const submitName = async () => {
    const name = nameDraft.trim();
    if (!name) return;
    try {
      const r = await fetch(`${BACKEND_URL}/api/me/name`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      if (!r.ok) throw new Error("failed");
      const updated = (await r.json()) as Me;
      setMe(updated);
      setNameModal(false);
      fetch(`${BACKEND_URL}/api/leaderboard`)
        .then((r) => r.json())
        .then(setLeaderboard)
        .catch(() => {});
    } catch {
      setErrorBanner("Could not save name. Try again.");
    }
  };

  // ----- animated styles -----
  const idleStyle = useAnimatedStyle(() => ({ opacity: 1 - showEating.value }));
  const eatStyle = useAnimatedStyle(() => ({ opacity: showEating.value }));
  const divineStyle = useAnimatedStyle(() => ({
    opacity: divineOpacity.value,
    transform: [{ rotate: `${divineRot.value * 360}deg` }],
  }));

  const lowBalance = (me?.wallet_balance ?? 0) < 10;
  const showSetName = !me?.name;
  const multiplier = me?.bonus?.multiplier ?? 1;
  const bonusName = me?.bonus?.name ?? null;
  const bonusEndsAt = me?.bonus?.ends_at ?? null;

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <LinearGradient
        colors={["#FFE9C7", "#FFF8F0", "#FFE9C7"]}
        style={StyleSheet.absoluteFill}
      />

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
            <Text style={styles.titleHindi}>गौ सेवक</Text>
            <Text style={styles.titleEnglish}>GAU SEVAK</Text>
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

        <Text style={styles.tagline} testID="tagline">
          We partner with Gaushalas across India. Every offering on the app helps feed and care for real cows.
        </Text>

        {/* Streak chip */}
        <View style={styles.streakWrap}>
          <View style={styles.streakChip} testID="streak-chip">
            <Ionicons name="flame" size={14} color="#E25A1C" />
            <Text style={styles.streakText}>
              {(me?.streak_days ?? 0) || 1} day darshan streak
            </Text>
          </View>
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 200 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Cow stage */}
        <View style={styles.stage}>
          <View style={styles.haloRing} />
          <View style={styles.haloRingInner} />

          <Animated.View pointerEvents="none" style={[styles.divineWrap, divineStyle]}>
            <LinearGradient
              colors={["rgba(255,215,90,0)", "rgba(255,215,90,0.55)", "rgba(255,255,255,0.0)"]}
              start={{ x: 0.5, y: 0 }}
              end={{ x: 0.5, y: 1 }}
              style={styles.divineGradient}
            />
            <View style={styles.divineRay1} />
            <View style={styles.divineRay2} />
            <View style={styles.divineRay3} />
          </Animated.View>

          <View style={styles.cowWrap}>
            <Animated.View style={[StyleSheet.absoluteFill, idleStyle]}>
              <ExpoImage
                source={COW_IDLE}
                style={styles.cowImg}
                contentFit="contain"
              />
            </Animated.View>
            <Animated.View style={[StyleSheet.absoluteFill, eatStyle]}>
              <ExpoImage
                source={COW_EATING}
                style={styles.cowImg}
                contentFit="contain"
              />
            </Animated.View>
          </View>

          <View style={styles.petalLayer} pointerEvents="none">
            {PETAL_POSITIONS.map((p, i) => (
              <Petal key={i} cfg={p} active={petalsActive} />
            ))}
          </View>
        </View>

        {/* Bonus banner (time-aware) */}
        {bonusName ? (
          <View style={styles.bonusBanner} testID="bonus-banner">
            <Ionicons
              name={bonusName === "Godhuli" ? "moon" : "sunny"}
              size={18}
              color="#7A4A1E"
            />
            <Text style={styles.bonusText}>
              {bonusName} Bonus! <Text style={styles.bonusStrong}>{multiplier}X Punya</Text>
              {bonusEndsAt ? (
                <Text style={styles.bonusUntil}>  ·  ends {bonusEndsAt}</Text>
              ) : null}
            </Text>
          </View>
        ) : (
          <View style={[styles.bonusBanner, styles.bonusBannerMuted]} testID="bonus-banner">
            <Ionicons name="time-outline" size={16} color="#A26A2E" />
            <Text style={styles.bonusTextMuted}>
              Next bonus: Brahma Muhurta 04:00 · Godhuli 16:30
            </Text>
          </View>
        )}

        {/* Stats */}
        <View style={styles.statsRow}>
          <View style={styles.statCard} testID="stat-punya">
            <Text style={styles.statValue}>{me?.punya ?? 0}</Text>
            <Text style={styles.statLabel}>Punya</Text>
          </View>
          <View style={styles.statCard} testID="stat-donated">
            <Text style={styles.statValue}>₹{me?.total_donated ?? 0}</Text>
            <Text style={styles.statLabel}>Donated</Text>
          </View>
        </View>

        {/* Milestone badges */}
        <View style={styles.badgesHeader}>
          <Ionicons name="ribbon" size={16} color="#D4AF37" />
          <Text style={styles.badgesHeaderText}>Milestones</Text>
        </View>
        <View style={styles.badgesRow} testID="badges-row">
          {(me?.milestones ?? []).map((m) => (
            <View
              key={m.threshold}
              style={[styles.badgeCard, m.unlocked ? styles.badgeUnlocked : styles.badgeLocked]}
              testID={`badge-${m.threshold}`}
            >
              <View
                style={[
                  styles.badgeIconWrap,
                  m.unlocked ? styles.badgeIconUnlocked : styles.badgeIconLocked,
                ]}
              >
                <Ionicons
                  name={(m.unlocked ? m.icon : "lock-closed") as any}
                  size={18}
                  color={m.unlocked ? "#FFFFFF" : "#A26A2E"}
                />
              </View>
              <Text style={[styles.badgeTitle, !m.unlocked && styles.badgeTitleLocked]}>
                {m.title}
              </Text>
              <Text style={styles.badgeThreshold}>{m.threshold} Punya</Text>
            </View>
          ))}
        </View>

        {/* Name CTA */}
        {showSetName ? (
          <TouchableOpacity
            testID="set-name-cta"
            style={styles.nameCta}
            onPress={openNameModal}
          >
            <Ionicons name="person-add" size={18} color="#7A4A1E" />
            <Text style={styles.nameCtaText}>Add your name to the leaderboard</Text>
            <Ionicons name="chevron-forward" size={18} color="#7A4A1E" />
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            testID="edit-name-row"
            style={styles.nameRow}
            onPress={openNameModal}
          >
            <Ionicons name="person-circle" size={20} color="#7A4A1E" />
            <Text style={styles.nameRowText}>
              You: <Text style={styles.nameRowStrong}>{me?.name}</Text>
            </Text>
            <Ionicons name="create-outline" size={18} color="#A26A2E" />
          </TouchableOpacity>
        )}

        {/* Share Punya card */}
        <TouchableOpacity
          testID="share-punya-cta"
          style={styles.shareCta}
          onPress={() => router.push("/share")}
          activeOpacity={0.85}
        >
          <View style={styles.shareCtaIcon}>
            <Ionicons name="logo-whatsapp" size={20} color="#FFFFFF" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={styles.shareCtaTitle}>Share your Punya</Text>
            <Text style={styles.shareCtaSub}>
              Make a card with your photo and post to WhatsApp
            </Text>
          </View>
          <Ionicons name="chevron-forward" size={20} color="#7A4A1E" />
        </TouchableOpacity>

        {/* Leaderboard */}
        <View style={styles.lbHeader}>
          <Ionicons name="trophy" size={18} color="#D4AF37" />
          <Text style={styles.lbHeaderText}>Leaderboard</Text>
          <Text style={styles.lbHeaderSub}>Top Sevaks</Text>
        </View>
        <View style={styles.lbList} testID="leaderboard-list">
          {leaderboard.length === 0 ? (
            <Text style={styles.lbEmpty}>Loading donors…</Text>
          ) : (
            leaderboard.map((d, idx) => (
              <View
                key={d.donor_id}
                style={[styles.lbRow, d.is_you && styles.lbRowYou]}
                testID={`lb-row-${idx}`}
              >
                <View style={styles.lbRank}>
                  <Text style={[styles.lbRankText, idx < 3 && styles.lbRankTop]}>
                    {idx + 1}
                  </Text>
                </View>
                <Text style={[styles.lbName, d.is_you && styles.lbNameYou]} numberOfLines={1}>
                  {d.name}
                  {d.is_you ? "  (You)" : ""}
                </Text>
                <View style={styles.lbPunya}>
                  <Ionicons name="flower" size={12} color="#FF9933" />
                  <Text style={styles.lbPunyaText}>{d.punya}</Text>
                </View>
              </View>
            ))
          )}
        </View>
      </ScrollView>

      {errorBanner ? (
        <Pressable
          testID="error-banner"
          style={[styles.errorBanner, { bottom: insets.bottom + 120 }]}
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
                <Ionicons name="leaf" size={20} color="#FFFFFF" />
                <Text style={styles.feedText}>
                  Feed ({multiplier}x Punya) · ₹10
                </Text>
              </>
            )}
          </TouchableOpacity>
        )}
      </View>

      {/* Name modal */}
      <Modal
        visible={nameModal}
        animationType="fade"
        transparent
        onRequestClose={() => setNameModal(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : undefined}
          style={styles.modalRoot}
        >
          <Pressable style={styles.modalBackdrop} onPress={() => setNameModal(false)} />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Your name on the leaderboard</Text>
            <Text style={styles.modalSub}>
              This will be shown publicly to other sevaks.
            </Text>
            <TextInput
              testID="name-input"
              value={nameDraft}
              onChangeText={setNameDraft}
              placeholder="Enter your name"
              placeholderTextColor="#B89568"
              maxLength={30}
              autoFocus
              style={styles.modalInput}
              onSubmitEditing={submitName}
              returnKeyType="done"
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancel}
                onPress={() => setNameModal(false)}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                testID="name-save"
                style={styles.modalSave}
                onPress={submitName}
              >
                <Text style={styles.modalSaveText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

function Petal({
  cfg,
  active,
}: {
  cfg: { left: string; delay: number; size: number; spin: number };
  active: Animated.SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const local = Math.max(0, Math.min(1, active.value * 1.4 - cfg.delay / 3000));
    const y = interpolate(local, [0, 1], [-40, 360]);
    const opacity = local === 0 ? 0 : interpolate(local, [0, 0.1, 0.85, 1], [0, 1, 1, 0]);
    const rot = local * 540 * cfg.spin;
    return {
      opacity,
      transform: [{ translateY: y }, { rotate: `${rot}deg` }],
    };
  });
  return (
    <Animated.View style={[styles.petal, { left: cfg.left as any }, style]}>
      <Ionicons name="flower" size={cfg.size} color="#FF7A1F" />
    </Animated.View>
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
    paddingBottom: 6,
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

  tagline: {
    color: "#7A4A1E",
    fontSize: 12,
    lineHeight: 16,
    textAlign: "center",
    paddingHorizontal: 24,
    paddingTop: 6,
    paddingBottom: 4,
    fontStyle: "italic",
  },

  streakWrap: { alignItems: "center", paddingBottom: 4 },
  streakChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 4,
    backgroundColor: "#FFF0DA",
    borderColor: "#E25A1C",
    borderWidth: 1,
    borderRadius: 9999,
  },
  streakText: { color: "#7A4A1E", fontSize: 11, fontWeight: "700", letterSpacing: 0.5 },

  scroll: { paddingBottom: 200 },

  stage: {
    height: 320,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 4,
    marginBottom: 4,
  },
  haloRing: {
    position: "absolute",
    width: 300,
    height: 300,
    borderRadius: 150,
    borderWidth: 1,
    borderColor: "rgba(212,175,55,0.35)",
  },
  haloRingInner: {
    position: "absolute",
    width: 240,
    height: 240,
    borderRadius: 120,
    borderWidth: 1,
    borderColor: "rgba(212,175,55,0.25)",
  },
  cowWrap: {
    width: 280,
    height: 280,
    alignItems: "center",
    justifyContent: "center",
  },
  cowImg: { width: "100%", height: "100%" },

  divineWrap: {
    position: "absolute",
    width: 320,
    height: 320,
    alignItems: "center",
    justifyContent: "center",
  },
  divineGradient: {
    position: "absolute",
    width: 320,
    height: 320,
    borderRadius: 160,
  },
  divineRay1: {
    position: "absolute",
    width: 3,
    height: 320,
    backgroundColor: "rgba(255,215,90,0.45)",
  },
  divineRay2: {
    position: "absolute",
    width: 3,
    height: 320,
    backgroundColor: "rgba(255,215,90,0.35)",
    transform: [{ rotate: "45deg" }],
  },
  divineRay3: {
    position: "absolute",
    width: 3,
    height: 320,
    backgroundColor: "rgba(255,215,90,0.35)",
    transform: [{ rotate: "-45deg" }],
  },

  petalLayer: { ...StyleSheet.absoluteFillObject, overflow: "hidden" },
  petal: { position: "absolute", top: 0 },

  bonusBanner: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    alignSelf: "center",
    backgroundColor: "#FFF0DA",
    borderColor: "#D4AF37",
    borderWidth: 1,
    paddingVertical: 8,
    paddingHorizontal: 18,
    borderRadius: 9999,
    marginTop: 4,
  },
  bonusBannerMuted: {
    backgroundColor: "rgba(255,255,255,0.5)",
    borderColor: "#F0E0B8",
  },
  bonusText: { color: "#7A4A1E", fontSize: 13, fontWeight: "600" },
  bonusStrong: { color: "#CC7A29", fontWeight: "800" },
  bonusUntil: { color: "#A26A2E", fontWeight: "500", fontSize: 11 },
  bonusTextMuted: { color: "#A26A2E", fontSize: 12 },

  statsRow: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 16,
    marginTop: 16,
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
  statValue: { fontSize: 22, fontWeight: "700", color: "#7A4A1E" },
  statLabel: {
    fontSize: 11,
    color: "#A26A2E",
    letterSpacing: 1.5,
    marginTop: 2,
    textTransform: "uppercase",
  },

  badgesHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 20,
    marginTop: 18,
    marginBottom: 8,
  },
  badgesHeaderText: {
    color: "#7A4A1E",
    fontSize: 13,
    fontWeight: "800",
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  badgesRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
  },
  badgeCard: {
    flex: 1,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#F0E0B8",
  },
  badgeUnlocked: { borderColor: "#D4AF37" },
  badgeLocked: { opacity: 0.7 },
  badgeIconWrap: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 6,
  },
  badgeIconUnlocked: { backgroundColor: "#FF9933" },
  badgeIconLocked: { backgroundColor: "#F0E0B8" },
  badgeTitle: {
    color: "#7A4A1E",
    fontSize: 11,
    fontWeight: "800",
    textAlign: "center",
  },
  badgeTitleLocked: { color: "#A26A2E", fontWeight: "600" },
  badgeThreshold: { color: "#A26A2E", fontSize: 10, marginTop: 2 },

  nameCta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 16,
    marginTop: 18,
    paddingVertical: 14,
    paddingHorizontal: 16,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#E8C97A",
  },
  nameCtaText: { flex: 1, color: "#7A4A1E", fontWeight: "600", fontSize: 14 },
  nameRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 16,
    marginTop: 18,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "rgba(255,255,255,0.65)",
    borderRadius: 12,
  },
  nameRowText: { flex: 1, color: "#7A4A1E", fontSize: 13 },
  nameRowStrong: { fontWeight: "700" },

  shareCta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginHorizontal: 16,
    marginTop: 12,
    paddingVertical: 12,
    paddingHorizontal: 14,
    backgroundColor: "#FFFFFF",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#25D366",
  },
  shareCtaIcon: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "#25D366",
    alignItems: "center",
    justifyContent: "center",
  },
  shareCtaTitle: { color: "#7A4A1E", fontSize: 14, fontWeight: "800" },
  shareCtaSub: { color: "#A26A2E", fontSize: 11, marginTop: 2 },

  lbHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 20,
    marginTop: 22,
    marginBottom: 10,
  },
  lbHeaderText: {
    color: "#7A4A1E",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  lbHeaderSub: { flex: 1, textAlign: "right", color: "#A26A2E", fontSize: 11, letterSpacing: 1 },
  lbList: { marginHorizontal: 16, gap: 6 },
  lbEmpty: { color: "#A26A2E", textAlign: "center", paddingVertical: 16 },
  lbRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "#F0E0B8",
  },
  lbRowYou: { borderColor: "#FF9933", backgroundColor: "#FFF6E6" },
  lbRank: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: "#FFF0DA",
    alignItems: "center",
    justifyContent: "center",
  },
  lbRankText: { color: "#7A4A1E", fontWeight: "700", fontSize: 12 },
  lbRankTop: { color: "#CC7A29" },
  lbName: { flex: 1, color: "#7A4A1E", fontSize: 14, fontWeight: "500" },
  lbNameYou: { fontWeight: "800" },
  lbPunya: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 4,
    backgroundColor: "#FFF8F0",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#F0E0B8",
  },
  lbPunyaText: { color: "#7A4A1E", fontSize: 12, fontWeight: "700" },

  errorBanner: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "#FFF0DA",
    borderColor: "#D88E3C",
    borderWidth: 1,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  errorText: { color: "#7A4A1E", fontSize: 13, textAlign: "center" },

  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 20,
    paddingTop: 12,
    backgroundColor: "rgba(255,248,240,0.97)",
    borderTopWidth: 1,
    borderTopColor: "#F0E0B8",
    alignItems: "center",
  },
  feedBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#4CAF50",
    paddingVertical: 16,
    borderRadius: 9999,
    shadowColor: "#2E7D32",
    shadowOpacity: 0.3,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 6 },
    elevation: 6,
  },
  feedBtnBusy: { backgroundColor: "#7CB87E" },
  feedText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800", letterSpacing: 0.8 },
  rechargeCta: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#FF9933",
    paddingVertical: 16,
    borderRadius: 9999,
    elevation: 6,
  },

  modalRoot: { flex: 1, justifyContent: "center", alignItems: "center" },
  modalBackdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(40,20,0,0.5)" },
  modalCard: {
    width: "85%",
    backgroundColor: "#FFFFFF",
    borderRadius: 20,
    padding: 20,
    borderWidth: 1,
    borderColor: "#D4AF37",
  },
  modalTitle: { fontSize: 17, fontWeight: "800", color: "#7A4A1E" },
  modalSub: { color: "#A26A2E", fontSize: 12, marginTop: 4 },
  modalInput: {
    marginTop: 16,
    backgroundColor: "#FFF8F0",
    borderWidth: 1,
    borderColor: "#E8C97A",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    color: "#7A4A1E",
  },
  modalActions: { flexDirection: "row", gap: 10, marginTop: 16 },
  modalCancel: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#E8C97A",
    alignItems: "center",
  },
  modalCancelText: { color: "#7A4A1E", fontWeight: "700" },
  modalSave: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 9999,
    backgroundColor: "#FF9933",
    alignItems: "center",
  },
  modalSaveText: { color: "#FFFFFF", fontWeight: "800" },
});
