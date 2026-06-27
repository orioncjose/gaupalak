/**
 * Share Punya screen — Option 2 composite card.
 *
 * - User picks a photo from gallery (with permission prompt)
 * - Live preview card composed of: GAU SEVAK header, cow first-frame, user photo,
 *   "I received X Punya for my donation through Gau Sevak App" + gausevak.in
 * - ViewShot captures the preview → expo-sharing opens system share sheet
 * - Caption text is auto-copied to clipboard so users can paste it in WhatsApp
 */
import { useRef, useState, useEffect, useCallback } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ScrollView,
  ActivityIndicator,
  Image as RNImage,
} from "react-native";
import { Image as ExpoImage } from "expo-image";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import * as ImagePicker from "expo-image-picker";
import * as Sharing from "expo-sharing";
import * as Clipboard from "expo-clipboard";
import { captureRef } from "react-native-view-shot";

const COW_SHARE = require("../assets/images/cow_share.png");

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";
const APP_URL = "https://gausevak.in";

type Me = {
  name: string;
  punya: number;
  total_donated: number;
};

export default function ShareScreen() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const cardRef = useRef<View>(null);

  const [me, setMe] = useState<Me | null>(null);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);
  const [permanentlyDenied, setPermanentlyDenied] = useState(false);

  useEffect(() => {
    fetch(`${BACKEND_URL}/api/me`)
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setStatus("Could not load your Punya."));
  }, []);

  const caption = me
    ? `I received ${me.punya} Punya for my donation through Gau Sevak App 🐄🌸 Join me: ${APP_URL}`
    : "";

  const pickPhoto = useCallback(async () => {
    setStatus(null);
    const perm = await ImagePicker.getMediaLibraryPermissionsAsync();
    let status = perm.status;
    if (status !== "granted") {
      if (!perm.canAskAgain) {
        setPermanentlyDenied(true);
        setStatus("Photo permission is blocked. Please enable it in Settings.");
        return;
      }
      const req = await ImagePicker.requestMediaLibraryPermissionsAsync();
      status = req.status;
      if (status !== "granted") {
        if (!req.canAskAgain) setPermanentlyDenied(true);
        setStatus("Photo access denied. We need it to add your picture to the card.");
        return;
      }
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      aspect: [1, 1],
      quality: 0.85,
    });
    if (!result.canceled && result.assets[0]) {
      setPhotoUri(result.assets[0].uri);
    }
  }, []);

  const handleShare = useCallback(async () => {
    if (busy || !me || !cardRef.current) return;
    setBusy(true);
    setStatus(null);
    try {
      const uri = await captureRef(cardRef, {
        format: "png",
        quality: 1,
        result: "tmpfile",
      });
      await Clipboard.setStringAsync(caption);
      const canShare = await Sharing.isAvailableAsync();
      if (!canShare) {
        setStatus("Sharing is not available on this device.");
        return;
      }
      await Sharing.shareAsync(uri, {
        mimeType: "image/png",
        dialogTitle: "Share your Punya",
        UTI: "public.png",
      });
      setStatus("Caption copied to clipboard — paste it in WhatsApp if needed.");
    } catch (e: any) {
      setStatus(`Share failed: ${e?.message ?? e}`);
    } finally {
      setBusy(false);
    }
  }, [busy, me, caption]);

  const copyCaption = useCallback(async () => {
    try {
      await Clipboard.setStringAsync(caption);
      setStatus("Caption copied to clipboard.");
    } catch {
      setStatus("Could not copy caption.");
    }
  }, [caption]);

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <LinearGradient colors={["#FFE9C7", "#FFF8F0"]} style={StyleSheet.absoluteFill} />

      <SafeAreaView edges={["top"]}>
        <View style={styles.header}>
          <TouchableOpacity
            testID="share-back"
            onPress={() => router.back()}
            style={styles.iconBtn}
          >
            <Ionicons name="arrow-back" size={22} color="#7A4A1E" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Share Your Punya</Text>
          <View style={styles.iconBtn} />
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 140 }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Snapshot target — what gets shared */}
        <View ref={cardRef} collapsable={false} style={styles.cardOuter}>
          <LinearGradient
            colors={["#FFF8F0", "#FFE9C7", "#FFD79A"]}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.cardInner}
          >
            <View style={styles.cardTopBar}>
              <Ionicons name="flower" size={14} color="#D4AF37" />
              <Text style={styles.cardBrandHindi}>गौ सेवक</Text>
              <Ionicons name="flower" size={14} color="#D4AF37" />
            </View>
            <Text style={styles.cardBrand}>GAU SEVAK</Text>

            <View style={styles.cowFrameWrap}>
              <View style={styles.cowFrame}>
                <ExpoImage source={COW_SHARE} style={styles.cowImg} contentFit="cover" />
              </View>
            </View>

            <View style={styles.divider}>
              <View style={styles.dividerLine} />
              <Ionicons name="leaf" size={14} color="#D4AF37" />
              <View style={styles.dividerLine} />
            </View>

            <View style={styles.userPhotoWrap}>
              {photoUri ? (
                <RNImage source={{ uri: photoUri }} style={styles.userPhoto} />
              ) : (
                <View style={[styles.userPhoto, styles.userPhotoPlaceholder]}>
                  <Ionicons name="person" size={48} color="#A26A2E" />
                </View>
              )}
              <View style={styles.userPhotoRing} />
            </View>

            {me?.name ? (
              <Text style={styles.donorName} numberOfLines={1}>
                {me.name}
              </Text>
            ) : null}

            <View style={styles.punyaPill}>
              <Ionicons name="flower" size={14} color="#FFFFFF" />
              <Text style={styles.punyaPillText}>
                {me?.punya ?? 0} Punya
              </Text>
            </View>

            <Text style={styles.cardLine}>
              I received {me?.punya ?? 0} Punya for my donation through
            </Text>
            <Text style={styles.cardLineStrong}>Gau Sevak App 🐄🌸</Text>

            <View style={styles.cardFooter}>
              <Text style={styles.cardFooterText}>{APP_URL}</Text>
            </View>
          </LinearGradient>
        </View>

        {/* Controls */}
        <TouchableOpacity
          testID="pick-photo-btn"
          style={styles.pickBtn}
          onPress={pickPhoto}
          activeOpacity={0.85}
        >
          <Ionicons name="image" size={18} color="#7A4A1E" />
          <Text style={styles.pickBtnText}>
            {photoUri ? "Change Photo" : "Add Your Photo"}
          </Text>
        </TouchableOpacity>

        {permanentlyDenied ? (
          <TouchableOpacity
            testID="open-settings-btn"
            style={styles.secondaryBtn}
            onPress={() => {
              import("expo-linking").then((Linking) => Linking.openSettings());
            }}
          >
            <Ionicons name="settings" size={16} color="#7A4A1E" />
            <Text style={styles.secondaryBtnText}>Open Settings</Text>
          </TouchableOpacity>
        ) : null}

        <View style={styles.captionBox} testID="caption-preview">
          <Text style={styles.captionLabel}>Share caption</Text>
          <Text style={styles.captionText}>
            {caption || "Loading…"}
          </Text>
          <TouchableOpacity
            testID="copy-caption-btn"
            style={styles.copyBtn}
            onPress={copyCaption}
          >
            <Ionicons name="copy-outline" size={14} color="#7A4A1E" />
            <Text style={styles.copyBtnText}>Copy caption</Text>
          </TouchableOpacity>
        </View>

        {status ? (
          <View style={styles.statusBanner} testID="share-status">
            <Text style={styles.statusText}>{status}</Text>
          </View>
        ) : null}

        <Text style={styles.hintText}>
          Tip on Android: WhatsApp will share the image. The caption is copied to
          your clipboard so you can paste it before sending.
        </Text>
      </ScrollView>

      <View style={[styles.bottomBar, { paddingBottom: insets.bottom + 16 }]}>
        <TouchableOpacity
          testID="share-whatsapp-btn"
          style={[styles.shareBtn, busy && styles.shareBtnBusy]}
          onPress={handleShare}
          disabled={busy}
          activeOpacity={0.85}
        >
          {busy ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="logo-whatsapp" size={20} color="#FFFFFF" />
              <Text style={styles.shareBtnText}>Share on WhatsApp</Text>
            </>
          )}
        </TouchableOpacity>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#FFF8F0" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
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
  headerTitle: { fontSize: 17, fontWeight: "800", color: "#7A4A1E" },

  scroll: { paddingHorizontal: 16, paddingTop: 4, alignItems: "center" },

  cardOuter: {
    marginTop: 8,
    borderRadius: 24,
    overflow: "hidden",
    width: 320,
    shadowColor: "#7A4A1E",
    shadowOpacity: 0.18,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 8 },
    elevation: 6,
  },
  cardInner: {
    paddingVertical: 18,
    paddingHorizontal: 18,
    alignItems: "center",
    borderWidth: 2,
    borderColor: "#D4AF37",
    borderRadius: 24,
  },
  cardTopBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 2,
  },
  cardBrandHindi: { fontSize: 18, color: "#7A4A1E", fontWeight: "800" },
  cardBrand: {
    fontSize: 11,
    color: "#A26A2E",
    letterSpacing: 4,
    marginBottom: 12,
    fontWeight: "700",
  },

  cowFrameWrap: {
    width: 200,
    height: 200,
    alignItems: "center",
    justifyContent: "center",
  },
  cowFrame: {
    width: 200,
    height: 200,
    borderRadius: 100,
    overflow: "hidden",
    borderWidth: 3,
    borderColor: "#D4AF37",
    backgroundColor: "#FFF8F0",
  },
  cowImg: { width: "100%", height: "100%" },

  divider: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 14,
    marginBottom: 10,
    alignSelf: "stretch",
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: "rgba(212,175,55,0.6)",
  },

  userPhotoWrap: {
    width: 120,
    height: 120,
    alignItems: "center",
    justifyContent: "center",
  },
  userPhoto: {
    width: 110,
    height: 110,
    borderRadius: 55,
    backgroundColor: "#FFF8F0",
  },
  userPhotoPlaceholder: {
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "#E8C97A",
    borderStyle: "dashed",
  },
  userPhotoRing: {
    position: "absolute",
    width: 120,
    height: 120,
    borderRadius: 60,
    borderWidth: 2,
    borderColor: "#FF9933",
  },

  donorName: {
    marginTop: 8,
    fontSize: 14,
    fontWeight: "700",
    color: "#7A4A1E",
  },

  punyaPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FF9933",
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: 9999,
    marginTop: 8,
  },
  punyaPillText: {
    color: "#FFFFFF",
    fontSize: 14,
    fontWeight: "800",
    letterSpacing: 0.5,
  },

  cardLine: {
    marginTop: 12,
    color: "#7A4A1E",
    fontSize: 12,
    textAlign: "center",
    paddingHorizontal: 8,
  },
  cardLineStrong: {
    color: "#7A4A1E",
    fontSize: 14,
    fontWeight: "800",
    textAlign: "center",
    marginTop: 2,
  },

  cardFooter: {
    marginTop: 14,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "rgba(212,175,55,0.5)",
    alignSelf: "stretch",
    alignItems: "center",
  },
  cardFooterText: { color: "#A26A2E", fontSize: 11, letterSpacing: 1, fontWeight: "700" },

  pickBtn: {
    marginTop: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingVertical: 12,
    paddingHorizontal: 22,
    backgroundColor: "#FFFFFF",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#D4AF37",
  },
  pickBtnText: { color: "#7A4A1E", fontWeight: "700", fontSize: 14 },

  secondaryBtn: {
    marginTop: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 18,
    backgroundColor: "#FFF0DA",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#D88E3C",
  },
  secondaryBtnText: { color: "#7A4A1E", fontWeight: "700", fontSize: 12 },

  captionBox: {
    marginTop: 20,
    width: "100%",
    backgroundColor: "rgba(255,255,255,0.7)",
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "#F0E0B8",
    padding: 14,
  },
  captionLabel: {
    fontSize: 10,
    color: "#A26A2E",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    fontWeight: "700",
  },
  captionText: {
    color: "#7A4A1E",
    fontSize: 13,
    lineHeight: 18,
    marginTop: 6,
  },
  copyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    alignSelf: "flex-start",
    marginTop: 10,
    paddingVertical: 6,
    paddingHorizontal: 10,
    backgroundColor: "#FFF8F0",
    borderRadius: 9999,
    borderWidth: 1,
    borderColor: "#E8C97A",
  },
  copyBtnText: { color: "#7A4A1E", fontSize: 11, fontWeight: "700" },

  statusBanner: {
    marginTop: 14,
    backgroundColor: "#EDF7EC",
    borderColor: "#4CAF50",
    borderWidth: 1,
    borderRadius: 12,
    padding: 10,
    width: "100%",
  },
  statusText: { color: "#2E7D32", textAlign: "center", fontSize: 12 },

  hintText: {
    marginTop: 16,
    color: "#A26A2E",
    fontSize: 11,
    textAlign: "center",
    fontStyle: "italic",
    paddingHorizontal: 8,
  },

  bottomBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 24,
    paddingTop: 12,
    backgroundColor: "rgba(255,248,240,0.97)",
    borderTopWidth: 1,
    borderTopColor: "#F0E0B8",
  },
  shareBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#25D366",
    paddingVertical: 16,
    borderRadius: 9999,
    elevation: 6,
  },
  shareBtnBusy: { backgroundColor: "#7CB87E" },
  shareBtnText: {
    color: "#FFFFFF",
    fontSize: 16,
    fontWeight: "800",
    letterSpacing: 0.8,
  },
});
