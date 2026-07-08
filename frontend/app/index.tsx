/**
 * Gau Sevak — Home (Iter 7).
 *
 * Layout (top → bottom):
 *   • Title + wallet badge + mute toggle
 *   • Active-window banner ("Brahma Muhurta: 6am to 9am" / "Godhuli: 4:30pm to 7:30pm")
 *   • Streak chip
 *   • Cow stage — cow_resting.gif when feeding is closed, cow_idle.gif during a window,
 *     cow_eating.gif overlay during feed animation
 *   • Tagline
 *   • Amount selector (₹10 / ₹50 / ₹100, default ₹10)
 *   • Feed button (disabled outside windows or after already feeding in current window)
 *   • Stats row (Punya / Donated)
 *   • Milestones row
 *   • Name CTA / edit
 *   • Share-your-Punya CTA
 *   • Leaderboard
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

import { storage } from "../src/utils/storage";

const COW_IDLE = require("../assets/images/cow_idle.gif");
const COW_EATING = require("../assets/images/cow_eating.gif");
const COW_RESTING = require("../assets/images/cow_resting.gif");
const HEADER_LOGO = require("../assets/images/gau_palak_logo.png");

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

const AMOUNT_CHOICES = [10, 20] as const;

// ---- IST countdown helpers -------------------------------------------------
function _istNow(): Date {
  const utc = Date.now() + new Date().getTimezoneOffset() * 60_000;
  return new Date(utc + 5.5 * 60 * 60_000);
}

function _parseIstClockToMinutes(s: string): number | null {
  // "6am" / "9am" / "4:30pm" / "7:30pm"
  const m = s.trim().toLowerCase().match(/^(\d{1,2})(?::(\d{2}))?\s*(am|pm)$/);
  if (!m) return null;
  let h = parseInt(m[1], 10);
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  const pm = m[3] === "pm";
  if (h === 12) h = 0;
  if (pm) h += 12;
  return h * 60 + mins;
}

function secondsUntilIst(startStr: string, today: boolean): number {
  const targetMin = _parseIstClockToMinutes(startStr);
  if (targetMin == null) return 0;
  const now = _istNow();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowSec = now.getSeconds();
  let diffMin = targetMin - nowMin;
  if (!today || diffMin < 0) diffMin += 24 * 60;
  return Math.max(0, diffMin * 60 - nowSec);
}

function formatHms(total: number): string {
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `${pad(h)}:${pad(m)}:${pad(s)}`;
}

type Bonus = {
  name: string | null;
  multiplier: number;
  start_str: string | null;
  end_str: string | null;
  ends_at: string | null;
};

type FeedStatus = {
  can_feed: boolean;
  reason: string | null;
  active_window: string | null;
  next_window_name: string | null;
  next_window_start: string | null;
  next_window_today: boolean | null;
};

type Milestone = { threshold: number; title: string; icon: string; unlocked: boolean };

type Me = {
  user_id: string;
  name: string;
  raw_name: string;
  wallet_balance: number;
  total_donated: number;
  feed_count: number;
  punya: number;
  streak_days: number;
  bonus: Bonus;
  feed_status: FeedStatus;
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
  const [amount, setAmount] = useState<number>(10);
  const [celebMilestone, setCelebMilestone] = useState<Milestone | null>(null);
  const [seenMilestones, setSeenMilestones] = useState<Set<number> | null>(null);
  const [countdown, setCountdown] = useState<string | null>(null);

  // Feed-animation values
  const showEating = useSharedValue(0);
  const divineRot = useSharedValue(0);
  const divineOpacity = useSharedValue(0);
  const petalsActive = useSharedValue(0);

  // Audio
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

  // Live countdown to next feeding window (IST-aware, ticks every second).
  useEffect(() => {
    if (!me || me.feed_status?.can_feed) {
      setCountdown(null);
      return;
    }
    const startStr = me.feed_status?.next_window_start;
    const isToday = me.feed_status?.next_window_today;
    if (!startStr) return;

    const tick = () => {
      const remaining = secondsUntilIst(startStr, !!isToday);
      if (remaining <= 0) {
        setCountdown(null);
        fetchAll();
        return;
      }
      setCountdown(formatHms(remaining));
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [me, fetchAll]);

  // Load + seed seen-milestones, then watch for new unlocks (combined to avoid race).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      const raw = await storage.getItem("seen_milestones_v1", "");
      if (cancelled) return;
      const set = new Set<number>(
        (raw ?? "")
          .toString()
          .split(",")
          .filter(Boolean)
          .map((s) => parseInt(s, 10))
          .filter((n) => !Number.isNaN(n)),
      );
      setSeenMilestones(set);
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!me || !seenMilestones) return;
    const unlocked = me.milestones.filter((m) => m.unlocked).map((m) => m.threshold);
    if (unlocked.length === 0) return;

    // First-time seed: nothing seen yet. Mark all currently-unlocked as seen — no celebration.
    if (seenMilestones.size === 0) {
      const next = new Set(unlocked);
      setSeenMilestones(next);
      storage.setItem("seen_milestones_v1", unlocked.join(","));
      return;
    }

    // Detect newly unlocked.
    const newOne = me.milestones.find((m) => m.unlocked && !seenMilestones.has(m.threshold));
    if (!newOne) return;
    const next = new Set(seenMilestones);
    next.add(newOne.threshold);
    setSeenMilestones(next);
    storage.setItem("seen_milestones_v1", Array.from(next).join(","));
    setCelebMilestone(newOne);
    try {
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    } catch {}
  }, [me, seenMilestones]);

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
    if (!me.feed_status.can_feed) {
      setErrorBanner(me.feed_status.reason || "Feeding is closed right now.");
      return;
    }
    if (me.wallet_balance < amount) {
      setErrorBanner(`Not enough balance for ₹${amount}. Please recharge.`);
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

      const r = await fetch(`${BACKEND_URL}/api/feed`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      if (!r.ok) {
        const txt = await r.text();
        throw new Error(txt || `status ${r.status}`);
      }
      const updated = (await r.json()) as Me;
      setMe(updated);
      setTimeout(() => {
        fetch(`${BACKEND_URL}/api/leaderboard`)
          .then((r) => r.json())
          .then(setLeaderboard)
          .catch(() => {});
      }, 1500);
    } catch (e: any) {
      setErrorBanner(e?.message ?? "Feed failed. Please try again.");
      setFeeding(false);
    }
  };

  const openNameModal = () => {
    setNameDraft(me?.raw_name ?? "");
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

  // Animated styles
  const idleStyle = useAnimatedStyle(() => ({ opacity: 1 - showEating.value }));
  const eatStyle = useAnimatedStyle(() => ({ opacity: showEating.value }));
  const divineStyle = useAnimatedStyle(() => ({
    opacity: divineOpacity.value,
    transform: [{ rotate: `${divineRot.value * 360}deg` }],
  }));

  const bonusName = me?.bonus?.name ?? null;
  const bonusStart = me?.bonus?.start_str ?? null;
  const bonusEnd = me?.bonus?.end_str ?? null;
  const canFeed = !!me?.feed_status?.can_feed;
  const showResting = !canFeed && !feeding;
  const showSetName = !me?.raw_name;

  const feedBtnDisabled = feeding || !canFeed;
  const feedBtnLabel = feeding
    ? ""
    : canFeed
      ? `Feed (₹${amount})`
      : me?.feed_status?.reason
        ? "Feeding closed"
        : "Feeding closed";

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
            <ExpoImage
              source={HEADER_LOGO}
              style={styles.headerLogo}
              contentFit="contain"
            />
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

        {/* Active-window banner (only when in window) */}
        {bonusName ? (
          <View style={styles.windowBanner} testID="window-banner">
            <Ionicons
              name={bonusName === "Godhuli" ? "moon" : "sunny"}
              size={16}
              color="#7A4A1E"
            />
            <Text style={styles.windowText}>
              <Text style={styles.windowStrong}>{bonusName}:</Text>{" "}
              {bonusStart} to {bonusEnd}
            </Text>
          </View>
        ) : null}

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
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 32 }]}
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
            {showResting ? (
              <ExpoImage source={COW_RESTING} style={styles.cowImg} contentFit="contain" />
            ) : (
              <>
                <Animated.View style={[StyleSheet.absoluteFill, idleStyle]}>
                  <ExpoImage source={COW_IDLE} style={styles.cowImg} contentFit="contain" />
                </Animated.View>
                <Animated.View style={[StyleSheet.absoluteFill, eatStyle]}>
                  <ExpoImage source={COW_EATING} style={styles.cowImg} contentFit="contain" />
                </Animated.View>
              </>
            )}
          </View>

          <View style={styles.petalLayer} pointerEvents="none">
            {PETAL_POSITIONS.map((p, i) => (
              <Petal key={i} cfg={p} active={petalsActive} />
            ))}
          </View>
        </View>

        {/* Tagline */}
        <Text style={styles.tagline} testID="tagline">
          A portion of your offering will be donated to feed and care for real cows.
        </Text>

        {/* Feeding-closed reason (visible when can't feed) */}
        {!canFeed && me?.feed_status?.reason ? (
          <Text style={styles.closedReason} testID="feed-closed-reason">
            {me.feed_status.reason}
          </Text>
        ) : null}

        {/* Amount selector */}
        <View style={styles.amountWrap}>
          <Text style={styles.amountLabel}>Choose your offering</Text>
          <View style={styles.amountTrack} testID="amount-selector">
            {AMOUNT_CHOICES.map((a) => {
              const active = a === amount;
              return (
                <TouchableOpacity
                  key={a}
                  testID={`amount-${a}`}
                  onPress={() => setAmount(a)}
                  style={[styles.amountPill, active && styles.amountPillActive]}
                  activeOpacity={0.85}
                >
                  <Text style={[styles.amountText, active && styles.amountTextActive]}>
                    ₹{a}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Feed button */}
        <View style={styles.feedBtnWrap}>
          <TouchableOpacity
            testID="feed-cow-button"
            style={[styles.feedBtn, feedBtnDisabled && styles.feedBtnDisabled]}
            disabled={feedBtnDisabled}
            onPress={handleFeed}
            activeOpacity={0.85}
          >
            {feeding ? (
              <ActivityIndicator color="#FFFFFF" />
            ) : (
              <>
                <Ionicons
                  name={canFeed ? "leaf" : "lock-closed"}
                  size={20}
                  color="#FFFFFF"
                />
                <Text style={styles.feedText}>{feedBtnLabel}</Text>
              </>
            )}
          </TouchableOpacity>
        </View>
        {!canFeed && countdown ? (
          <View style={styles.countdownWrap} testID="feed-countdown">
            <Ionicons name="time-outline" size={14} color="#A26A2E" />
            <Text style={styles.countdownText}>
              Next {me?.feed_status?.next_window_name ?? "window"} opens in{" "}
              <Text style={styles.countdownStrong}>{countdown}</Text>
            </Text>
          </View>
        ) : null}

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

        {/* Milestones */}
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

        {/* Name CTA / edit */}
        {showSetName ? (
          <TouchableOpacity
            testID="set-name-cta"
            style={styles.nameCta}
            onPress={openNameModal}
          >
            <Ionicons name="person-add" size={18} color="#7A4A1E" />
            <Text style={styles.nameCtaText}>Enter your name for the leaderboard</Text>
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

        {/* Share Punya CTA */}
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
          <Text style={styles.lbHeaderSub}>Top Palaks</Text>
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
          style={[styles.errorBanner, { bottom: insets.bottom + 16 }]}
          onPress={() => setErrorBanner(null)}
        >
          <Text style={styles.errorText}>{errorBanner}</Text>
        </Pressable>
      ) : null}

      {/* Milestone celebration */}
      <CelebrationModal
        milestone={celebMilestone}
        onClose={() => setCelebMilestone(null)}
        onShare={() => {
          setCelebMilestone(null);
          router.push("/share");
        }}
      />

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
              We&apos;ll display it as “Gau Palak {nameDraft.trim() || "<your name>"}”.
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

const CELEB_CONFETTI = Array.from({ length: 28 }, (_, i) => ({
  left: ((i * 100) / 28 + (i % 3) * 4) % 100,
  size: 6 + (i % 4) * 3,
  color: ["#FF9933", "#D4AF37", "#E25A1C", "#FFD46B", "#FF7A1F", "#B33A3A"][i % 6],
  delay: (i % 8) * 80,
  spin: i % 2 === 0 ? 1 : -1,
}));

function CelebrationModal({
  milestone,
  onClose,
  onShare,
}: {
  milestone: Milestone | null;
  onClose: () => void;
  onShare: () => void;
}) {
  const visible = milestone !== null;
  const progress = useSharedValue(0);
  const ring = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      progress.value = 0;
      ring.value = 0;
      progress.value = withTiming(1, { duration: 3200, easing: Easing.linear });
      ring.value = withRepeat(
        withSequence(
          withTiming(1.05, { duration: 700, easing: Easing.inOut(Easing.quad) }),
          withTiming(1.0, { duration: 700, easing: Easing.inOut(Easing.quad) }),
        ),
        -1,
        false,
      );
    } else {
      progress.value = 0;
    }
  }, [visible, progress, ring]);

  const ringStyle = useAnimatedStyle(() => ({
    transform: [{ scale: ring.value }],
  }));

  if (!milestone) return null;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={celebStyles.root}>
        <View style={celebStyles.backdrop} />
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          {CELEB_CONFETTI.map((c, i) => (
            <Confetti key={i} cfg={c} progress={progress} />
          ))}
        </View>
        <View style={celebStyles.card}>
          <Text style={celebStyles.smallLabel}>MILESTONE UNLOCKED</Text>
          <Text style={celebStyles.title}>✨ {milestone.title} ✨</Text>
          <View style={celebStyles.iconWrap}>
            <Animated.View style={[celebStyles.iconRing, ringStyle]} />
            <View style={celebStyles.iconCircle}>
              <Ionicons name={milestone.icon as any} size={42} color="#FFFFFF" />
            </View>
          </View>
          <View style={celebStyles.pill}>
            <Ionicons name="flower" size={14} color="#FFFFFF" />
            <Text style={celebStyles.pillText}>{milestone.threshold} Punya</Text>
          </View>
          <Text style={celebStyles.body}>
            You have offered enough seva to reach the{" "}
            <Text style={celebStyles.bodyStrong}>{milestone.title}</Text> milestone.
            May Gau Mata bless you.
          </Text>
          <TouchableOpacity
            testID="celeb-share-btn"
            style={celebStyles.shareBtn}
            onPress={onShare}
            activeOpacity={0.85}
          >
            <Ionicons name="logo-whatsapp" size={18} color="#FFFFFF" />
            <Text style={celebStyles.shareBtnText}>Share my Punya</Text>
          </TouchableOpacity>
          <TouchableOpacity
            testID="celeb-close-btn"
            style={celebStyles.closeBtn}
            onPress={onClose}
            activeOpacity={0.7}
          >
            <Text style={celebStyles.closeBtnText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </View>
    </Modal>
  );
}

function Confetti({
  cfg,
  progress,
}: {
  cfg: { left: number; size: number; color: string; delay: number; spin: number };
  progress: Animated.SharedValue<number>;
}) {
  const style = useAnimatedStyle(() => {
    const local = Math.max(0, Math.min(1, progress.value * 1.3 - cfg.delay / 3200));
    const y = interpolate(local, [0, 1], [-60, 700]);
    const opacity = local === 0 ? 0 : interpolate(local, [0, 0.08, 0.85, 1], [0, 1, 1, 0]);
    const rot = local * 720 * cfg.spin;
    const x = Math.sin(local * Math.PI * 2 + cfg.delay) * 14;
    return {
      opacity,
      transform: [{ translateY: y }, { translateX: x }, { rotate: `${rot}deg` }],
    };
  });
  return (
    <Animated.View
      style={[
        {
          position: "absolute",
          top: 0,
          left: `${cfg.left}%`,
          width: cfg.size,
          height: cfg.size * 0.4,
          backgroundColor: cfg.color,
          borderRadius: 2,
        },
        style,
      ]}
    />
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
  titleWrap: { alignItems: "center", flex: 1, marginHorizontal: 12 },
  headerLogo: { width: 180, height: 44 },
  titleHindi: { fontSize: 22, color: "#7A4A1E", fontWeight: "700", letterSpacing: 0.5 },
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

  windowBanner: {
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 8,
    paddingHorizontal: 18,
    backgroundColor: "#FFF0DA",
    borderColor: "#D4AF37",
    borderWidth: 1,
    borderRadius: 9999,
    marginTop: 4,
    marginBottom: 4,
  },
  windowText: { color: "#7A4A1E", fontSize: 13 },
  windowStrong: { fontWeight: "800", color: "#CC7A29" },

  streakWrap: { alignItems: "center", paddingTop: 2, paddingBottom: 4 },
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

  scroll: { paddingBottom: 32 },

  stage: {
    height: 320,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 16,
    marginTop: 4,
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
  divineGradient: { position: "absolute", width: 320, height: 320, borderRadius: 160 },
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

  tagline: {
    color: "#7A4A1E",
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
    paddingHorizontal: 24,
    marginTop: 4,
    fontStyle: "italic",
  },
  closedReason: {
    marginTop: 8,
    color: "#A26A2E",
    fontSize: 12,
    textAlign: "center",
    paddingHorizontal: 24,
  },

  amountWrap: {
    marginTop: 18,
    paddingHorizontal: 24,
    alignItems: "center",
  },
  amountLabel: {
    fontSize: 11,
    color: "#A26A2E",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    fontWeight: "700",
    marginBottom: 8,
  },
  amountTrack: {
    flexDirection: "row",
    width: "100%",
    backgroundColor: "#FFFFFF",
    borderRadius: 9999,
    padding: 4,
    borderWidth: 1,
    borderColor: "#E8C97A",
  },
  amountPill: {
    flex: 1,
    paddingVertical: 10,
    alignItems: "center",
    borderRadius: 9999,
  },
  amountPillActive: {
    backgroundColor: "#FF9933",
  },
  amountText: { color: "#7A4A1E", fontWeight: "700", fontSize: 15 },
  amountTextActive: { color: "#FFFFFF", fontWeight: "800" },

  feedBtnWrap: { paddingHorizontal: 24, marginTop: 12 },
  feedBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#4CAF50",
    paddingVertical: 16,
    borderRadius: 9999,
    elevation: 4,
  },
  feedBtnDisabled: { backgroundColor: "#B9B9B9", elevation: 0 },
  feedText: { color: "#FFFFFF", fontSize: 15, fontWeight: "800", letterSpacing: 0.8 },

  countdownWrap: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    marginTop: 8,
    paddingHorizontal: 16,
  },
  countdownText: { color: "#7A4A1E", fontSize: 12 },
  countdownStrong: {
    color: "#CC7A29",
    fontWeight: "800",
    fontVariant: ["tabular-nums"],
  },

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
  badgesRow: { flexDirection: "row", gap: 10, paddingHorizontal: 16 },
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
  badgeTitle: { color: "#7A4A1E", fontSize: 11, fontWeight: "800", textAlign: "center" },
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

const celebStyles = StyleSheet.create({
  root: { flex: 1, justifyContent: "center", alignItems: "center" },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(40,20,0,0.65)" },
  card: {
    width: "86%",
    backgroundColor: "#FFF8F0",
    borderRadius: 24,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: "center",
    borderWidth: 2,
    borderColor: "#D4AF37",
    elevation: 10,
  },
  smallLabel: { fontSize: 10, letterSpacing: 3, color: "#CC7A29", fontWeight: "800" },
  title: { marginTop: 6, fontSize: 22, fontWeight: "900", color: "#7A4A1E", textAlign: "center" },
  iconWrap: {
    marginTop: 16,
    width: 110,
    height: 110,
    alignItems: "center",
    justifyContent: "center",
  },
  iconRing: {
    position: "absolute",
    width: 110,
    height: 110,
    borderRadius: 55,
    borderWidth: 3,
    borderColor: "rgba(212,175,55,0.6)",
  },
  iconCircle: {
    width: 84,
    height: 84,
    borderRadius: 42,
    backgroundColor: "#FF9933",
    alignItems: "center",
    justifyContent: "center",
    elevation: 6,
  },
  pill: {
    marginTop: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FF9933",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 9999,
  },
  pillText: { color: "#FFFFFF", fontWeight: "800", fontSize: 13 },
  body: {
    marginTop: 14,
    color: "#7A4A1E",
    fontSize: 13,
    lineHeight: 19,
    textAlign: "center",
    paddingHorizontal: 6,
  },
  bodyStrong: { fontWeight: "800", color: "#CC7A29" },
  shareBtn: {
    marginTop: 20,
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "#25D366",
    paddingVertical: 14,
    borderRadius: 9999,
  },
  shareBtnText: { color: "#FFFFFF", fontWeight: "800", fontSize: 15 },
  closeBtn: { marginTop: 10, paddingVertical: 10 },
  closeBtnText: { color: "#A26A2E", fontWeight: "700", fontSize: 13 },
});
