import { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Text,
  TextInput,
  View
} from "react-native";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { RouteProp } from "@react-navigation/native";
import { useRoute } from "@react-navigation/native";
import { MAX_CHAT_MESSAGE_LENGTH } from "@gigflow/shared";
import { api, type ChatMessage } from "../../lib/api";
import { AppButton } from "../../components/AppButton";
import { ContentSafetySheet } from "../../components/ContentSafetySheet";
import { DUTS } from "../../lib/theme";
import { showAlert } from "../../lib/confirm";
import { useSocket } from "../../hooks/useSocket";
import { useSessionStore } from "../../stores/session.store";

export function ChatScreen() {
  const session = useSessionStore((state) => state.session)!;
  const route = useRoute<RouteProp<{ Chat: { gigId: string; title: string } }, "Chat">>();
  const socket = useSocket();
  const queryClient = useQueryClient();
  const listRef = useRef<FlatList<ChatMessage>>(null);
  const [draft, setDraft] = useState("");
  const [liveMessages, setLiveMessages] = useState<ChatMessage[]>([]);
  const [sending, setSending] = useState(false);

  const historyQuery = useQuery({
    queryKey: ["chat", route.params.gigId],
    queryFn: () => api.getChatMessages(route.params.gigId, session.token)
  });

  const messages = useMemo(() => {
    const merged = [...(historyQuery.data?.messages ?? []), ...liveMessages];
    const seen = new Set<string>();
    return merged.filter((message) => {
      if (seen.has(message.id)) {
        return false;
      }
      seen.add(message.id);
      return true;
    });
  }, [historyQuery.data?.messages, liveMessages]);

  useEffect(() => {
    if (!socket) {
      return;
    }

    const joinRoom = () => {
      socket.emit("gig:join", { gigId: route.params.gigId });
    };

    joinRoom();
    socket.on("connect", joinRoom);

    const onMessage = (message: ChatMessage) => {
      if (message.gigId && message.gigId !== route.params.gigId) {
        return;
      }
      setLiveMessages((current) => {
        if (current.some((item) => item.id === message.id)) {
          return current;
        }
        return [...current, message];
      });
    };

    socket.on("chat:message", onMessage);
    return () => {
      socket.off("connect", joinRoom);
      socket.off("chat:message", onMessage);
    };
  }, [socket, route.params.gigId]);

  useEffect(() => {
    if (messages.length > 0) {
      listRef.current?.scrollToEnd({ animated: true });
    }
  }, [messages.length]);

  async function sendMessage(): Promise<void> {
    const body = draft.trim();
    if (!body || sending) {
      return;
    }
    if (body.length > MAX_CHAT_MESSAGE_LENGTH) {
      showAlert("Message too long", `Keep messages under ${MAX_CHAT_MESSAGE_LENGTH} characters.`);
      return;
    }

    setSending(true);
    setDraft("");
    try {
      const { message } = await api.sendChatMessage(route.params.gigId, body, session.token);
      setLiveMessages((current) => {
        if (current.some((item) => item.id === message.id)) {
          return current;
        }
        return [...current, message];
      });
      void queryClient.invalidateQueries({ queryKey: ["chat", route.params.gigId] });
    } catch (error) {
      setDraft(body);
      showAlert("Message not sent", error instanceof Error ? error.message : "Please try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView
      className="flex-1"
      style={{ backgroundColor: DUTS.background }}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
      keyboardVerticalOffset={Platform.OS === "ios" ? 88 : 0}
    >
      <FlatList
        ref={listRef}
        data={messages}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{ padding: 16, gap: 10, flexGrow: 1 }}
        ListEmptyComponent={
          <View className="flex-1 items-center justify-center py-20">
            <Text className="text-muted">Say hi and coordinate the gig details.</Text>
          </View>
        }
        renderItem={({ item }) => {
          const mine = item.senderId === session.user.id;
          return (
            <View
              className={`max-w-[85%] rounded-3xl px-4 py-3 ${
                mine ? "self-end bg-brand" : "self-start border border-border bg-card"
              }`}
            >
              {!mine && item.sender?.fullName ? (
                <Text className="mb-1 text-xs font-bold text-muted">{item.sender.fullName}</Text>
              ) : null}
              <Text className={`text-base ${mine ? "text-white" : "text-ink"}`}>{item.body}</Text>
            </View>
          );
        }}
      />

      <View className="border-t border-border bg-white px-4 py-3">
        <ContentSafetySheet
          token={session.token}
          signedIn
          targets={[
            ...messages
              .filter((item) => item.senderId !== session.user.id)
              .slice(-1)
              .map((item) => ({ type: "MESSAGE" as const, id: item.id, label: "Report this message" })),
            ...messages
              .filter((item) => item.senderId !== session.user.id)
              .slice(0, 1)
              .map((item) => ({ type: "USER" as const, id: item.senderId, label: "Report this person" }))
          ]}
          blockUserId={messages.find((item) => item.senderId !== session.user.id)?.senderId ?? null}
        />
      </View>
      <View className="flex-row items-end gap-3 border-t border-border bg-card px-4 py-3">
        <TextInput
          className="max-h-28 flex-1 rounded-2xl border border-border bg-surface px-4 py-3 text-ink"
          value={draft}
          onChangeText={setDraft}
          placeholder="Type a message..."
          placeholderTextColor={DUTS.placeholder}
          multiline
          maxLength={MAX_CHAT_MESSAGE_LENGTH}
          editable={!sending}
        />
        {sending ? (
          <View className="h-11 w-20 items-center justify-center">
            <ActivityIndicator color={DUTS.purple} />
          </View>
        ) : (
          <AppButton label="Send" onPress={() => void sendMessage()} variant="primary" size="md" />
        )}
      </View>
    </KeyboardAvoidingView>
  );
}
