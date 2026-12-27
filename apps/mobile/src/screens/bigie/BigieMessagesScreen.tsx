import { useEffect, useState } from "react";
import { Pressable, ScrollView, Text, TextInput, View } from "react-native";
import type { NativeStackScreenProps } from "@react-navigation/native-stack";
import { api } from "../../lib/api";
import { DUTS } from "../../lib/theme";
import type { RootStackParamList } from "../../navigation/types";
import { rememberAuthReturnPath } from "../../lib/linking";
import { useSessionStore } from "../../stores/session.store";

type Props = NativeStackScreenProps<RootStackParamList, "BigieMessages">;

export function BigieMessagesScreen({ navigation }: Props) {
  const session = useSessionStore((state) => state.session);
  useEffect(() => {
    if (session) return;
    rememberAuthReturnPath("/BigieMessages");
    navigation.navigate("MainTabs", {
      screen: "SignIn",
      params: { screen: "Login", params: { customerOnly: true } }
    });
  }, [navigation, session]);
  const [taskId, setTaskId] = useState("");
  const [body, setBody] = useState("");
  const [locked, setLocked] = useState(true);
  const [copy, setCopy] = useState("Private messaging stays locked until electronic payment is confirmed.");
  const [messages, setMessages] = useState<Array<{ id: string; body: string }>>([]);

  async function load() {
    if (!session || !taskId.trim()) return;
    const result = await api.bigieDeliveryMessages(session.token, taskId.trim());
    setLocked(result.locked);
    setCopy(result.copy ?? (result.locked ? "Private messaging stays locked until electronic payment is confirmed." : "Messages"));
    setMessages(result.messages);
  }

  useEffect(() => {
    if (!session) return;
    void api.bigieListTasks(session.token).then((result) => {
      const first = result.tasks[0]?.id;
      if (first) setTaskId(first);
    }).catch(() => undefined);
  }, [session]);

  useEffect(() => {
    if (!session || !taskId.trim()) return;
    void load();
  }, [session, taskId]);

  return (
    <ScrollView style={{ flex: 1, backgroundColor: DUTS.background }} contentContainerStyle={{ padding: 20, gap: 12 }}>
      <Text className="text-2xl font-bold text-ink">Messages</Text>
      <Text className="text-base leading-6 text-ink">{copy}</Text>
      <TextInput value={taskId} onChangeText={setTaskId} placeholder="Delivery request" accessibilityLabel="Delivery request" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
      <Pressable accessibilityRole="button" accessibilityLabel="Load messages" onPress={() => void load()} className="min-h-[48px] items-center justify-center rounded-2xl" style={{ backgroundColor: DUTS.purple }}>
        <Text className="text-base font-bold text-white">Open conversation</Text>
      </Pressable>
      {messages.map((message) => (
        <View key={message.id} className="rounded-2xl border border-border bg-white p-3">
          <Text className="text-sm text-ink">{message.body}</Text>
        </View>
      ))}
      {locked ? null : (
        <>
          <TextInput value={body} onChangeText={setBody} placeholder="Message" accessibilityLabel="Message" className="min-h-[44px] rounded-2xl border border-border bg-white px-3 text-base text-ink" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send message"
            onPress={() => {
              if (!session) return;
              void api.bigieSendDeliveryMessage(session.token, taskId, body).then(() => {
                setBody("");
                return load();
              });
            }}
            className="min-h-[48px] items-center justify-center rounded-2xl"
            style={{ backgroundColor: DUTS.purple }}
          >
            <Text className="text-base font-bold text-white">Send</Text>
          </Pressable>
        </>
      )}
    </ScrollView>
  );
}
