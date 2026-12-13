import { useState } from "react";
import { View } from "react-native";
import { AppButton } from "../AppButton";
import { TextAreaInput } from "../TextAreaInput";

export function BigieComposer({
  label,
  placeholder,
  disabled,
  onSend
}: {
  label: string;
  placeholder: string;
  disabled?: boolean;
  onSend: (text: string) => void;
}) {
  const [value, setValue] = useState("");
  return (
    <View className="gap-3">
      <TextAreaInput
        label={label}
        value={value}
        onChangeText={setValue}
        placeholder={placeholder}
        editable={!disabled}
        accessibilityLabel={label}
        maxLength={500}
      />
      <AppButton
        label="Send"
        disabled={disabled || value.trim().length === 0}
        onPress={() => {
          const next = value.trim();
          if (!next) return;
          setValue("");
          onSend(next);
        }}
      />
    </View>
  );
}
