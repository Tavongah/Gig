import { Alert, Platform } from "react-native";
import * as ImagePicker from "expo-image-picker";
import * as ImageManipulator from "expo-image-manipulator";
import type { CustomsFileInput } from "@gigflow/shared";

export type PickedCustomsFile = CustomsFileInput & { claimedType: string; name: string };

const MAX_BYTES = 5 * 1024 * 1024;
const WEB_TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];

function pickWebFile(allowPdf: boolean): Promise<PickedCustomsFile | null> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    const types = allowPdf ? WEB_TYPES : WEB_TYPES.filter((type) => type !== "application/pdf");
    input.accept = types.join(",");
    input.oncancel = () => resolve(null);
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return resolve(null);
      if (!types.includes(file.type)) return reject(new Error(allowPdf ? "Choose a JPG, PNG, WebP or PDF file." : "Choose a JPG, PNG or WebP photo."));
      if (file.size > MAX_BYTES) return reject(new Error("Choose a file smaller than 5 MB."));
      const reader = new FileReader();
      reader.onload = () => resolve({ file: String(reader.result), claimedType: file.type, name: file.name });
      reader.onerror = () => reject(new Error("That file could not be read."));
      reader.readAsDataURL(file);
    };
    input.click();
  });
}

type Source = "camera" | "gallery" | "pdf";

/** Reads a PDF chosen in the system file picker, then removes the temporary copy. */
async function pickNativePdf(): Promise<PickedCustomsFile | null> {
  const DocumentPicker = await import("expo-document-picker");
  const { File } = await import("expo-file-system");
  const result = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true, multiple: false });
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  const file = new File(asset.uri);
  try {
    if ((asset.size ?? file.size) > MAX_BYTES) throw new Error("Choose a file smaller than 5 MB.");
    let base64: string;
    try {
      base64 = await file.base64();
    } catch {
      throw new Error("That file could not be read.");
    }
    if ((base64.length * 3) / 4 > MAX_BYTES + 2) throw new Error("Choose a file smaller than 5 MB.");
    if (!base64.startsWith("JVBERi0")) throw new Error("Choose a PDF file.");
    return { file: `data:application/pdf;base64,${base64}`, claimedType: "application/pdf", name: asset.name || "PDF attached" };
  } finally {
    try {
      if (file.exists) file.delete();
    } catch {
      // The system clears its cache folder.
    }
  }
}

function chooseSource(allowPdf: boolean): Promise<Source | null> {
  return new Promise((resolve) => {
    const options = { cancelable: true, onDismiss: () => resolve(null) };
    const cancel = { text: "Cancel", style: "cancel" as const, onPress: () => resolve(null) };
    const camera = { text: "Camera", onPress: () => resolve("camera") };
    const gallery = { text: "Gallery", onPress: () => resolve("gallery") };
    const pdf = { text: "PDF file", onPress: () => resolve("pdf") };
    const photo = () => Alert.alert("Add a photo", "Take a clear photo of the whole page or package.", [camera, gallery, cancel], options);
    if (!allowPdf) return photo();
    // Android shows at most three buttons, so the choice is split to keep Cancel.
    if (Platform.OS === "android") {
      Alert.alert("Add a document", "Choose a photo or a PDF.", [{ text: "Photo", onPress: photo }, pdf, cancel], options);
      return;
    }
    Alert.alert("Add a document", "Take a clear photo of the whole page, or choose a PDF.", [camera, gallery, pdf, cancel], options);
  });
}

/** Camera or gallery on phones, re-encoded as JPEG without location metadata. PDF is accepted when allowed. */
export async function pickCustomsFile(allowPdf = true): Promise<PickedCustomsFile | null> {
  if (Platform.OS === "web") return pickWebFile(allowPdf);
  const source = await chooseSource(allowPdf);
  if (!source) return null;
  if (source === "pdf") return pickNativePdf();
  if (source === "camera" && !(await ImagePicker.requestCameraPermissionsAsync()).granted) {
    throw new Error("Camera permission is required. Enable it in Settings, then try again.");
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ["images"], allowsEditing: false, quality: 0.9, exif: false };
  const result = source === "camera" ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
  const asset = result.canceled ? null : result.assets[0];
  if (!asset) return null;
  const resize = asset.width > 1600 ? [{ resize: { width: 1600 } }] : [];
  const image = await ImageManipulator.manipulateAsync(asset.uri, resize, { compress: 0.75, format: ImageManipulator.SaveFormat.JPEG, base64: true });
  if (!image.base64) throw new Error("That photo could not be processed.");
  if ((image.base64.length * 3) / 4 > MAX_BYTES) throw new Error("Choose a smaller photo.");
  return { file: `data:image/jpeg;base64,${image.base64}`, claimedType: "image/jpeg", name: "Photo attached" };
}

export function customsFileBody(picked: PickedCustomsFile): CustomsFileInput {
  return { file: picked.file, claimedType: picked.claimedType };
}
