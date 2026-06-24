/**
 * Wallet recharge screen.
 * Lets user pick an amount and recharge. Uses Razorpay if real keys are
 * configured on the backend; otherwise simulates a successful payment.
 */
import { useEffect, useState } from "react";
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  ActivityIndicator,
  ScrollView,
  Modal,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { LinearGradient } from "expo-linear-gradient";
import { WebView } from "react-native-webview";

const BACKEND_URL = process.env.EXPO_PUBLIC_BACKEND_URL ?? "";
const PRESETS = [50, 100, 500, 1000];

type Me = {
  wallet_balance: number;
  total_donated: number;
  feed_count: number;
  punya: number;
};

type OrderResp = {
  order_id: string;
  amount: number;
  currency: string;
  key_id: string;
  mock_mode: boolean;
};

export default function Wallet() {
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const [me, setMe] = useState<Me | null>(null);
  const [selected, setSelected] = useState<number>(100);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [webview, setWebview] = useState<{ html: string; orderId: string } | null>(null);

  useEffect(() => {
    fetch(`${BACKEND_URL}/api/me`)
      .then((r) => r.json())
      .then(setMe)
      .catch(() => setStatusMsg("Could not load wallet."));
  }, []);

  const completeOrder = async (orderId: string, paymentId?: string, signature?: string) => {
    const r = await fetch(`${BACKEND_URL}/api/wallet/verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        order_id: orderId,
        payment_id: paymentId ?? null,
        signature: signature ?? null,
      }),
    });
    if (!r.ok) throw new Error(`verify failed (${r.status})`);
    const updated = (await r.json()) as Me;
    setMe(updated);
    setStatusMsg(`Wallet recharged successfully! New balance ₹${updated.wallet_balance}`);
  };

  const handlePay = async () => {
    if (loading) return;
    setLoading(true);
    setStatusMsg(null);
    try {
      const r = await fetch(`${BACKEND_URL}/api/wallet/create-order`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount: selected }),
      });
      if (!r.ok) throw new Error(`order failed (${r.status})`);
      const order = (await r.json()) as OrderResp;

      if (order.mock_mode) {
        // Simulate a delay then auto-verify
        setStatusMsg("Processing demo payment…");
        await new Promise((resolve) => setTimeout(resolve, 1200));
        await completeOrder(order.order_id);
      } else {
        // Real Razorpay checkout inside WebView
        const html = buildRazorpayHtml(order, selected);
        setWebview({ html, orderId: order.order_id });
      }
    } catch (e: any) {
      setStatusMsg(e?.message || "Payment failed");
    } finally {
      setLoading(false);
    }
  };

  const onWebViewMessage = async (event: any) => {
    try {
      const data = JSON.parse(event.nativeEvent.data || "{}");
      if (data.event === "success") {
        setWebview(null);
        setLoading(true);
        await completeOrder(data.order_id, data.payment_id, data.signature);
      } else if (data.event === "cancel") {
        setWebview(null);
        setStatusMsg("Payment cancelled.");
      } else if (data.event === "error") {
        setWebview(null);
        setStatusMsg(`Payment error: ${data.description || "unknown"}`);
      }
    } catch {
      setWebview(null);
    } finally {
      setLoading(false);
    }
  };

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <LinearGradient colors={["#FFE9C7", "#FFF8F0"]} style={StyleSheet.absoluteFill} />

      <SafeAreaView edges={["top"]} style={styles.topSafe}>
        <View style={styles.header}>
          <TouchableOpacity
            testID="wallet-back"
            onPress={() => router.back()}
            style={styles.iconBtn}
          >
            <Ionicons name="arrow-back" size={22} color="#7A4A1E" />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Wallet</Text>
          <View style={styles.iconBtn} />
        </View>
      </SafeAreaView>

      <ScrollView
        contentContainerStyle={[styles.scroll, { paddingBottom: insets.bottom + 120 }]}
      >
        <View style={styles.balanceCard} testID="wallet-screen-balance">
          <Text style={styles.balanceLabel}>Current Balance</Text>
          <Text style={styles.balanceValue}>₹{me?.wallet_balance ?? "—"}</Text>
          <View style={styles.balanceDivider} />
          <View style={styles.balanceStats}>
            <View style={styles.balanceStat}>
              <Text style={styles.balanceStatValue}>{me?.punya ?? 0}</Text>
              <Text style={styles.balanceStatLabel}>Punya</Text>
            </View>
            <View style={styles.vline} />
            <View style={styles.balanceStat}>
              <Text style={styles.balanceStatValue}>₹{me?.total_donated ?? 0}</Text>
              <Text style={styles.balanceStatLabel}>Donated</Text>
            </View>
          </View>
        </View>

        <Text style={styles.sectionTitle}>Add Money</Text>
        <View style={styles.presetRow}>
          {PRESETS.map((amt) => {
            const active = selected === amt;
            return (
              <TouchableOpacity
                key={amt}
                testID={`preset-${amt}`}
                style={[styles.presetChip, active && styles.presetChipActive]}
                onPress={() => setSelected(amt)}
              >
                <Text
                  style={[styles.presetText, active && styles.presetTextActive]}
                >
                  ₹{amt}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        <View style={styles.summaryCard}>
          <Text style={styles.summaryRow}>
            You will add{" "}
            <Text style={styles.summaryAmount}>₹{selected}</Text> to your wallet.
          </Text>
          <Text style={styles.summaryHint}>
            Each feed costs ₹10 and earns 2 Punya. ₹{selected} ={" "}
            {Math.floor(selected / 10) * 2} Punya.
          </Text>
        </View>

        {statusMsg ? (
          <View style={styles.statusBanner} testID="wallet-status">
            <Text style={styles.statusText}>{statusMsg}</Text>
          </View>
        ) : null}
      </ScrollView>

      <View style={[styles.payBar, { paddingBottom: insets.bottom + 16 }]}>
        <TouchableOpacity
          testID="wallet-recharge-button"
          style={[styles.payBtn, loading && styles.payBtnBusy]}
          disabled={loading}
          onPress={handlePay}
          activeOpacity={0.85}
        >
          {loading ? (
            <ActivityIndicator color="#FFFFFF" />
          ) : (
            <>
              <Ionicons name="card" size={20} color="#FFFFFF" />
              <Text style={styles.payText}>Pay ₹{selected}</Text>
            </>
          )}
        </TouchableOpacity>
      </View>

      <Modal visible={!!webview} animationType="slide" onRequestClose={() => setWebview(null)}>
        <SafeAreaView style={styles.webRoot} edges={["top", "bottom"]}>
          <View style={styles.webHeader}>
            <TouchableOpacity onPress={() => setWebview(null)} style={styles.iconBtn}>
              <Ionicons name="close" size={22} color="#7A4A1E" />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Razorpay Checkout</Text>
            <View style={styles.iconBtn} />
          </View>
          {webview && (
            <WebView
              originWhitelist={["*"]}
              source={{ html: webview.html }}
              onMessage={onWebViewMessage}
              javaScriptEnabled
              domStorageEnabled
            />
          )}
        </SafeAreaView>
      </Modal>
    </View>
  );
}

function buildRazorpayHtml(order: OrderResp, amountRupees: number): string {
  return `<!doctype html>
<html><head><meta name="viewport" content="width=device-width,initial-scale=1.0">
<style>html,body{margin:0;height:100%;background:#FFF8F0;font-family:sans-serif;display:flex;align-items:center;justify-content:center;color:#7A4A1E;}</style>
<script src="https://checkout.razorpay.com/v1/checkout.js"></script></head>
<body><div>Opening payment…</div>
<script>
  function send(d){ if(window.ReactNativeWebView){ window.ReactNativeWebView.postMessage(JSON.stringify(d)); } }
  var options = {
    key: ${JSON.stringify(order.key_id)},
    amount: ${order.amount},
    currency: "INR",
    name: "Gau Rakshak",
    description: "Wallet recharge of \u20B9${amountRupees}",
    order_id: ${JSON.stringify(order.order_id)},
    handler: function (response) {
      send({ event: "success",
        order_id: response.razorpay_order_id,
        payment_id: response.razorpay_payment_id,
        signature: response.razorpay_signature });
    },
    modal: { ondismiss: function(){ send({ event: "cancel" }); } },
    theme: { color: "#FF9933" }
  };
  var rzp = new Razorpay(options);
  rzp.on('payment.failed', function (resp){
    send({ event: "error", description: resp.error && resp.error.description });
  });
  rzp.open();
</script></body></html>`;
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: "#FFF8F0" },
  topSafe: {},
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
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#7A4A1E" },

  scroll: { paddingHorizontal: 16, paddingTop: 8 },
  balanceCard: {
    backgroundColor: "#FFFFFF",
    borderRadius: 24,
    paddingVertical: 24,
    paddingHorizontal: 20,
    alignItems: "center",
    borderWidth: 1,
    borderColor: "#D4AF37",
    shadowColor: "#D4AF37",
    shadowOpacity: 0.2,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: 4 },
    elevation: 3,
  },
  balanceLabel: {
    fontSize: 11,
    color: "#A26A2E",
    letterSpacing: 2,
    textTransform: "uppercase",
  },
  balanceValue: {
    fontSize: 42,
    fontWeight: "800",
    color: "#7A4A1E",
    marginTop: 6,
  },
  balanceDivider: {
    width: 50,
    height: 2,
    backgroundColor: "#D4AF37",
    marginVertical: 14,
    borderRadius: 1,
  },
  balanceStats: { flexDirection: "row", gap: 24 },
  balanceStat: { alignItems: "center", minWidth: 80 },
  balanceStatValue: { fontSize: 18, fontWeight: "700", color: "#7A4A1E" },
  balanceStatLabel: {
    fontSize: 10,
    color: "#A26A2E",
    letterSpacing: 1.5,
    marginTop: 2,
    textTransform: "uppercase",
  },
  vline: { width: 1, backgroundColor: "#F0E0B8" },

  sectionTitle: {
    marginTop: 24,
    marginBottom: 12,
    fontSize: 14,
    color: "#7A4A1E",
    fontWeight: "700",
    letterSpacing: 1.5,
    textTransform: "uppercase",
  },
  presetRow: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  presetChip: {
    paddingVertical: 12,
    paddingHorizontal: 20,
    borderRadius: 9999,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E8C97A",
    minWidth: 80,
    alignItems: "center",
  },
  presetChipActive: {
    backgroundColor: "#FF9933",
    borderColor: "#FF9933",
  },
  presetText: { color: "#7A4A1E", fontWeight: "700", fontSize: 16 },
  presetTextActive: { color: "#FFFFFF" },

  summaryCard: {
    marginTop: 20,
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#F0E0B8",
  },
  summaryRow: { color: "#7A4A1E", fontSize: 15 },
  summaryAmount: { fontWeight: "800", color: "#FF9933" },
  summaryHint: { marginTop: 6, color: "#A26A2E", fontSize: 12 },

  statusBanner: {
    marginTop: 16,
    backgroundColor: "#EDF7EC",
    borderColor: "#4CAF50",
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
  },
  statusText: { color: "#2E7D32", textAlign: "center", fontSize: 13 },

  payBar: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    paddingHorizontal: 24,
    paddingTop: 12,
    backgroundColor: "rgba(255,248,240,0.98)",
    borderTopWidth: 1,
    borderTopColor: "#F0E0B8",
  },
  payBtn: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    backgroundColor: "#FF9933",
    paddingVertical: 16,
    borderRadius: 9999,
    elevation: 4,
  },
  payBtnBusy: { backgroundColor: "#E0B080" },
  payText: { color: "#FFFFFF", fontSize: 17, fontWeight: "700", letterSpacing: 1 },

  webRoot: { flex: 1, backgroundColor: "#FFF8F0" },
  webHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
});
