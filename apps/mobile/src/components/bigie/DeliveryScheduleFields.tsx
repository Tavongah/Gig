import { createElement, useState } from "react";
import { Modal, Platform, Pressable, Text, View } from "react-native";
import DateTimePicker, { type DateTimePickerEvent } from "@react-native-community/datetimepicker";
import { Ionicons } from "@expo/vector-icons";
import { DUTS } from "../../lib/theme";
import { formatDateValue, formatTimeValue, parseDateTimeValues } from "../DateTimeFields";

type Props = {
  dateValue: string;
  timeValue: string;
  onDateChange: (value: string) => void;
  onTimeChange: (value: string) => void;
};

export function DeliveryScheduleFields({ dateValue, timeValue, onDateChange, onTimeChange }: Props) {
  const [showDate, setShowDate] = useState(false);
  const [showTime, setShowTime] = useState(false);
  const selected = parseDateTimeValues(dateValue, timeValue || "12:00");
  const minDate = new Date();
  minDate.setHours(0, 0, 0, 0);

  function handleDateChange(event: DateTimePickerEvent, date?: Date) {
    if (Platform.OS === "android") setShowDate(false);
    if (event.type === "dismissed" || !date) return;
    onDateChange(formatDateValue(date));
  }

  function handleTimeChange(event: DateTimePickerEvent, date?: Date) {
    if (Platform.OS === "android") setShowTime(false);
    if (event.type === "dismissed" || !date) return;
    onTimeChange(formatTimeValue(date));
  }

  return (
    <View className="gap-2">
      {Platform.OS === "web" ? null : (
        <>
          <Pressable
            onPress={() => setShowDate(true)}
            accessibilityRole="button"
            accessibilityLabel="Select delivery date"
            className="min-h-[48px] flex-row items-center gap-2 rounded-2xl border border-border bg-white px-4 py-3"
          >
            <Ionicons name="calendar-outline" size={18} color={DUTS.purple} />
            <Text className={`flex-1 text-base ${dateValue ? "text-ink" : "text-muted"}`}>
              {dateValue || "Choose a date"}
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setShowTime(true)}
            accessibilityRole="button"
            accessibilityLabel="Select delivery time"
            className="min-h-[48px] flex-row items-center gap-2 rounded-2xl border border-border bg-white px-4 py-3"
          >
            <Ionicons name="time-outline" size={18} color={DUTS.purple} />
            <Text className={`flex-1 text-base ${timeValue ? "text-ink" : "text-muted"}`}>
              {timeValue || "Choose a time, optional"}
            </Text>
          </Pressable>
        </>
      )}

      {showDate && Platform.OS === "android" ? (
        <DateTimePicker value={selected} mode="date" display="calendar" minimumDate={minDate} onChange={handleDateChange} />
      ) : null}
      {showTime && Platform.OS === "android" ? (
        <DateTimePicker value={selected} mode="time" display="clock" onChange={handleTimeChange} />
      ) : null}

      {Platform.OS === "ios" ? (
        <Modal visible={showDate || showTime} transparent animationType="slide" onRequestClose={() => { setShowDate(false); setShowTime(false); }}>
          <View style={{ flex: 1, justifyContent: "flex-end", backgroundColor: "rgba(0,0,0,0.45)" }}>
            <Pressable style={{ flex: 1 }} onPress={() => { setShowDate(false); setShowTime(false); }} />
            <View style={{ backgroundColor: "#FFFFFF", borderTopLeftRadius: 24, borderTopRightRadius: 24, padding: 16, paddingBottom: 28 }}>
              <Pressable onPress={() => { setShowDate(false); setShowTime(false); }} className="mb-2 self-end">
                <Text className="text-base font-bold" style={{ color: DUTS.purple }}>Done</Text>
              </Pressable>
              {showDate ? (
                <DateTimePicker value={selected} mode="date" display="spinner" minimumDate={minDate} onChange={handleDateChange} />
              ) : (
                <DateTimePicker value={selected} mode="time" display="spinner" onChange={handleTimeChange} />
              )}
            </View>
          </View>
        </Modal>
      ) : null}

      {Platform.OS === "web" ? (
        <View className="gap-2">
          {createElement("input", {
            type: "date",
            value: dateValue,
            min: formatDateValue(minDate),
            onChange: (event: { currentTarget: { value: string } }) => onDateChange(event.currentTarget.value),
            "aria-label": "Delivery date",
            style: { minHeight: 48, borderRadius: 16, border: `1px solid ${DUTS.border}`, padding: "0 16px", fontSize: 16, color: DUTS.ink }
          })}
          {createElement("input", {
            type: "time",
            value: timeValue,
            onChange: (event: { currentTarget: { value: string } }) => onTimeChange(event.currentTarget.value),
            "aria-label": "Delivery time",
            style: { minHeight: 48, borderRadius: 16, border: `1px solid ${DUTS.border}`, padding: "0 16px", fontSize: 16, color: DUTS.ink }
          })}
        </View>
      ) : null}
    </View>
  );
}
