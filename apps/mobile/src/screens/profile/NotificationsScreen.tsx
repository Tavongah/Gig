import { useCallback, useState } from "react";
import { Platform, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import {
  NOTIFICATION_MISSED_SOCKET_COPY,
  NOTIFICATION_NOT_NATIVE_PUSH_WEB_COPY
} from "@gigflow/shared";
import { DutsCard } from "../../components/DutsCard";
import { Screen } from "../../components/Screen";
import { api } from "../../lib/api";
import {
  getNotificationPreferences,
  type NotificationPreferences
} from "../../lib/notification-prefs";
import { setPushEnabled } from "../../lib/push";
import { showAlert } from "../../lib/confirm";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { useSessionStore } from "../../stores/session.store";
import { useSocket } from "../../hooks/useSocket";

const ROWS: Array<{ key: keyof NotificationPreferences; label: string; description: string }> = [
  {
    key: "pushNotifications",
    label: "Push Notifications",
    description: Platform.OS === "web"
      ? "Available in the iOS and Android apps"
      : "Alerts on your lock screen for gigs, messages, and updates"
  },
  {
    key: "emailNotifications",
    label: "Email Notifications",
    description: "Account and support emails to your inbox"
  },
  {
    key: "bookingUpdates",
    label: "Booking Updates",
    description: "Prefer updates about your gig status"
  },
  {
    key: "messages",
    label: "Messages",
    description: "Prefer alerts when you have gig chat activity"
  },
  {
    key: "promotions",
    label: "Tips & Promotions",
    description: "Occasional product tips (optional)"
  }
];

type InboxRow = {
  id: string;
  title: string;
  body: string;
  type: string;
  gigId: string | null;
  taskId: string | null;
  screen: string | null;
  createdAt: string;
  unread: boolean;
};

type Props = NativeStackScreenProps<RootStackParamList, "Notifications">;

export function NotificationsScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session)!;
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null);
  const [busyKey, setBusyKey] = useState<keyof NotificationPreferences | null>(null);
  const [inbox, setInbox] = useState<InboxRow[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const socket = useSocket();

  const loadInbox = useCallback(async () => {
    if (!session.token) return;
    try {
      const listed = await api.listNotifications(session.token);
      setInbox(listed.notifications);
      setUnreadCount(listed.unreadCount);
    } catch {
      // reconnect will retry
    }
  }, [session.token]);

  useFocusEffect(
    useCallback(() => {
      void getNotificationPreferences(session.user.id).then(setPrefs);
      void loadInbox();
    }, [loadInbox, session.user.id])
  );

  useFocusEffect(
    useCallback(() => {
      if (!socket) return;
      const onNote = () => {
        void loadInbox();
      };
      socket.on("notification", onNote);
      socket.on("connect", onNote);
      return () => {
        socket.off("notification", onNote);
        socket.off("connect", onNote);
      };
    }, [loadInbox, socket])
  );

  async function toggle(key: keyof NotificationPreferences, value: boolean): Promise<void> {
    if (!prefs || busyKey) return;

    if (key === "pushNotifications") {
      if (Platform.OS === "web") {
        showAlert("Push on mobile", NOTIFICATION_NOT_NATIVE_PUSH_WEB_COPY);
        return;
      }
      setBusyKey(key);
      try {
        const enabled = await setPushEnabled(session.token, session.user.id, value);
        setPrefs({ ...prefs, pushNotifications: enabled });
        if (value && !enabled) {
          showAlert(
            "Permission needed",
            "Enable notifications for DUTS in iOS Settings → Notifications to receive gig alerts."
          );
        }
      } finally {
        setBusyKey(null);
      }
      return;
    }

    const next = { ...prefs, [key]: value };
    setPrefs(next);
    const { setNotificationPreferences } = await import("../../lib/notification-prefs");
    await setNotificationPreferences(session.user.id, next);
  }

  async function openRow(row: InboxRow): Promise<void> {
    if (!session.token) {
      navigation.navigate("MainTabs", { screen: "Home" });
      return;
    }
    try {
      await api.markNotificationRead(session.token, row.id);
    } catch {
      return;
    }
    void loadInbox();
    if (row.screen === "AdminCustoms" || row.screen === "AdminManualDelivery") return;
    if (row.screen === "Orders" && !row.taskId && !row.gigId) {
      navigation.navigate("MainTabs", { screen: "Orders" });
      return;
    }
    if (row.screen === "HelperJob" && row.taskId) {
      navigation.navigate("HelperJob", { taskId: row.taskId });
      return;
    }
    if (row.screen === "HelperAccepted") {
      navigation.navigate("HelperAccepted");
      return;
    }
    if ((row.screen === "BigieChat" || row.taskId) && row.taskId) {
      navigation.navigate("BigieChat", { taskId: row.taskId });
      return;
    }
    if (row.gigId) {
      navigation.navigate("GigDetail", { gigId: row.gigId });
    }
  }

  return (
    <Screen>
      <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={{ gap: 16, paddingBottom: 32 }}>
        <Text className="text-sm text-muted">
          Notification Center is inside Account. Home, Search, Orders, Cart, and Account stay as they are.
        </Text>
        <Text className="text-sm text-muted">{NOTIFICATION_MISSED_SOCKET_COPY}</Text>
        {Platform.OS === "web" ? (
          <Text className="text-sm text-muted">{NOTIFICATION_NOT_NATIVE_PUSH_WEB_COPY}</Text>
        ) : null}
        <Text className="text-base font-black text-ink">Inbox {unreadCount ? `(${unreadCount})` : ""}</Text>
        <DutsCard className="overflow-hidden p-2">
          {inbox.length === 0 ? (
            <Text className="px-3 py-3 text-sm text-muted">No in-app alerts yet.</Text>
          ) : (
            inbox.map((row, index) => (
              <Pressable
                key={row.id}
                onPress={() => void openRow(row)}
                className={`px-3 py-3 ${index < inbox.length - 1 ? "border-b border-border" : ""}`}
                accessibilityLabel={row.title}
              >
                <Text className="text-base font-semibold text-ink">{row.title}</Text>
                <Text className="text-sm text-muted">{row.body}</Text>
                {row.unread ? (
                  <Text className="text-xs font-bold" style={{ color: DUTS.purple }}>
                    Unread
                  </Text>
                ) : null}
              </Pressable>
            ))
          )}
        </DutsCard>
        <DutsCard className="overflow-hidden p-2">
          {ROWS.map((row, index) => (
            <View
              key={row.key}
              className={`min-h-[56px] flex-row items-center justify-between gap-3 px-3 py-3 ${
                index < ROWS.length - 1 ? "border-b border-border" : ""
              }`}
            >
              <View className="flex-1">
                <Text className="text-base font-semibold text-ink">{row.label}</Text>
                <Text className="text-sm text-muted">{row.description}</Text>
              </View>
              <Switch
                value={prefs?.[row.key] ?? false}
                onValueChange={(value) => void toggle(row.key, value)}
                disabled={busyKey === row.key || (row.key === "pushNotifications" && Platform.OS === "web")}
                trackColor={{ true: DUTS.purple }}
                accessibilityLabel={row.label}
              />
            </View>
          ))}
        </DutsCard>
      </ScrollView>
    </Screen>
  );
}
