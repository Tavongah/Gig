import { useState } from "react";
import { Modal, Pressable, Text, TextInput, View } from "react-native";
import { api } from "../lib/api";
import { DUTS } from "../lib/theme";
import { SUPPORT_EMAIL, formatSupportPhoneDisplay } from "../lib/support";

const CATEGORIES = [
  ["HARASSMENT", "Harassment"],
  ["HATE", "Hate"],
  ["SEXUAL", "Sexual content"],
  ["VIOLENCE", "Violence"],
  ["SCAM", "Scam or fraud"],
  ["ILLEGAL", "Illegal goods"],
  ["SPAM", "Spam"],
  ["OTHER", "Something else"]
] as const;

type Target = {
  type: "LISTING" | "MESSAGE" | "USER";
  id: string;
  label: string;
};

export function ContentSafetySheet({
  token,
  signedIn,
  onSignIn,
  targets,
  blockUserId
}: {
  token: string | null;
  signedIn: boolean;
  onSignIn?: () => void;
  targets: Target[];
  blockUserId?: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<Target | null>(targets[0] ?? null);
  const [category, setCategory] = useState<(typeof CATEGORIES)[number][0]>("HARASSMENT");
  const [details, setDetails] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  function close() {
    setOpen(false);
    setDetails("");
    setMessage("");
  }

  async function submit() {
    if (!token || !target || busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await api.submitContentReport(token, {
        targetType: target.type,
        targetId: target.id,
        category,
        details: details.trim() || undefined
      });
      setMessage(result.message);
      setDetails("");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "The report was not sent.");
    } finally {
      setBusy(false);
    }
  }

  async function block() {
    if (!token || !blockUserId || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await api.blockUser(token, blockUserId);
      setMessage("Blocked. Past orders and messages stay. New messages are limited to an active delivery.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "This person was not blocked.");
    } finally {
      setBusy(false);
    }
  }

  if (!targets.length && !blockUserId) return null;

  return (
    <View className="gap-2">
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Report or block"
        onPress={() => {
          if (!signedIn) {
            onSignIn?.();
            return;
          }
          setTarget(targets[0] ?? null);
          setOpen(true);
        }}
        className="min-h-[44px] items-center justify-center rounded-2xl border bg-white px-4"
        style={{ borderColor: DUTS.purple }}
      >
        <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>
          Report or block
        </Text>
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={close}>
        <View className="flex-1 justify-end bg-black/40">
          <View className="gap-3 rounded-t-3xl bg-white px-5 pb-8 pt-5">
            <Text className="text-xl font-black text-ink">Report a problem</Text>
            <Text className="text-sm leading-5 text-muted">
              DUTS reviews reports. Your name is not shown to the other person. Support: {SUPPORT_EMAIL} · {formatSupportPhoneDisplay()}
            </Text>
            <View className="flex-row flex-wrap gap-2">
              {targets.map((item) => (
                <Pressable
                  key={`${item.type}-${item.id}`}
                  accessibilityRole="button"
                  accessibilityLabel={item.label}
                  onPress={() => setTarget(item)}
                  className="min-h-[44px] items-center justify-center rounded-full px-3"
                  style={{ backgroundColor: target?.type === item.type && target.id === item.id ? DUTS.purple : DUTS.surface }}
                >
                  <Text className="text-sm font-bold" style={{ color: target?.type === item.type && target.id === item.id ? "#FFFFFF" : DUTS.ink }}>
                    {item.label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <View className="flex-row flex-wrap gap-2">
              {CATEGORIES.map(([code, label]) => (
                <Pressable
                  key={code}
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  onPress={() => setCategory(code)}
                  className="min-h-[36px] items-center justify-center rounded-full px-3"
                  style={{ backgroundColor: category === code ? DUTS.purple : DUTS.surface }}
                >
                  <Text className="text-xs font-bold" style={{ color: category === code ? "#FFFFFF" : DUTS.ink }}>
                    {label}
                  </Text>
                </Pressable>
              ))}
            </View>
            <TextInput
              value={details}
              onChangeText={setDetails}
              placeholder="Details (optional)"
              placeholderTextColor={DUTS.placeholder}
              accessibilityLabel="Report details"
              maxLength={1000}
              multiline
              className="min-h-[72px] rounded-2xl bg-surface px-3 py-3 text-base text-ink"
            />
            {message ? <Text className="text-sm leading-5 text-ink">{message}</Text> : null}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Submit report"
              disabled={!target || busy}
              onPress={() => void submit()}
              className="min-h-[48px] items-center justify-center rounded-2xl"
              style={{ backgroundColor: DUTS.purple, opacity: !target || busy ? 0.55 : 1 }}
            >
              <Text className="text-base font-bold text-white">{busy ? "Sending…" : "Submit report"}</Text>
            </Pressable>
            {blockUserId ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Block this person"
                disabled={busy}
                onPress={() => void block()}
                className="min-h-[48px] items-center justify-center rounded-2xl border bg-white"
                style={{ borderColor: DUTS.purple }}
              >
                <Text className="text-base font-bold" style={{ color: DUTS.purple }}>
                  Block this person
                </Text>
              </Pressable>
            ) : null}
            <Pressable accessibilityRole="button" accessibilityLabel="Close report" onPress={close} className="min-h-[44px] items-center justify-center">
              <Text className="text-sm font-bold text-muted">Close</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}
