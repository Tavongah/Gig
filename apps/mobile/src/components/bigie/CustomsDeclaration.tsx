import { useEffect, useState } from "react";
import { ActivityIndicator, Image, Modal, Platform, Pressable, ScrollView, Text, TextInput, View, type TextInputProps } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import {
  CUSTOMS_CURRENCIES,
  CUSTOMS_DECLARATION_CONFIRMATION,
  CUSTOMS_DOCUMENT_LABELS,
  CUSTOMS_INSPECTION_COPY,
  CUSTOMS_NOTICE,
  customsCurrencyLabel,
  customsDeclarationLines,
  parseCustomsAmount,
  parseKilogramsToGrams,
  type CustomsDeclaration,
  type CustomsDocumentView
} from "@gigflow/shared";
import { api } from "../../lib/api";
import { customsFileBody, pickCustomsFile, type PickedCustomsFile } from "../../lib/pick-customs-file";
import { DUTS } from "../../lib/theme";
import { AppButton } from "../AppButton";
import { ErrorMessage } from "../ErrorMessage";

export function errorText(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

export function AssistField({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View className="gap-1">
      <Text className="text-sm font-semibold text-ink">{label}</Text>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={DUTS.placeholder}
        className="min-h-[48px] rounded-2xl border border-border bg-white px-4 py-3 text-base text-ink"
        {...props}
      />
    </View>
  );
}

export function CurrencyPicker({ value, onChange }: { value: string; onChange: (code: string) => void }) {
  const [more, setMore] = useState(false);
  const common: string[] = CUSTOMS_CURRENCIES.slice(0, 4);
  const shown: string[] = more ? [...CUSTOMS_CURRENCIES] : common.includes(value) ? common : [...common, value];
  return (
    <View className="flex-row flex-wrap gap-2">
      {shown.map((code) => (
        <Pressable
          key={code}
          accessibilityRole="radio"
          accessibilityState={{ selected: value === code }}
          accessibilityLabel={`Currency ${customsCurrencyLabel(code)}`}
          onPress={() => onChange(code)}
          className="min-h-[44px] items-center justify-center rounded-2xl border px-4"
          style={{ backgroundColor: value === code ? DUTS.purple : DUTS.card, borderColor: value === code ? DUTS.purple : DUTS.border }}
        >
          <Text className="text-sm font-bold" style={{ color: value === code ? "#FFFFFF" : DUTS.ink }}>{customsCurrencyLabel(code)}</Text>
        </Pressable>
      ))}
      {more ? null : (
        <Pressable accessibilityRole="button" accessibilityLabel="More currencies" onPress={() => setMore(true)} className="min-h-[44px] justify-center px-2">
          <Text className="text-sm font-bold" style={{ color: DUTS.purple }}>More</Text>
        </Pressable>
      )}
    </View>
  );
}

export type DeclarationDraft = {
  value: string;
  currency: string | null;
  confirmed: boolean;
  attachments: Array<{ kind: "PACKAGE_PHOTO" | "PACKAGE_DOCUMENT"; file: PickedCustomsFile }>;
};

export const EMPTY_DECLARATION: DeclarationDraft = { value: "", currency: null, confirmed: false, attachments: [] };

export function readDeclaration(draft: DeclarationDraft, input: { quantity: string; weightKg: string; fallbackCurrency: string }) {
  const declaredItemQuantity = Number(input.quantity.trim() || "0");
  const approxWeightGrams = parseKilogramsToGrams(input.weightKg);
  const declaredValueCents = /^0+(\.0{1,2})?$/.test(draft.value.trim()) ? 0 : parseCustomsAmount(draft.value);
  if (!Number.isInteger(declaredItemQuantity) || declaredItemQuantity < 1 || declaredItemQuantity > 999) return { error: "Enter the number of items." } as const;
  if (!approxWeightGrams) return { error: "Enter the approximate weight in kilograms." } as const;
  if (declaredValueCents == null || declaredValueCents > 100_000_000) return { error: "Enter the estimated value of the contents." } as const;
  if (!draft.confirmed) return { error: "Confirm that the information is accurate and the package has no prohibited goods." } as const;
  return {
    fields: {
      declaredValueCents,
      declaredCurrency: draft.currency ?? input.fallbackCurrency,
      declaredItemQuantity,
      approxWeightGrams,
      crossBorderAcknowledged: true
    }
  } as const;
}

/** Returns how many attachments could not be uploaded. Attachments never block the request. */
export async function uploadDeclarationFiles(token: string, taskId: string, draft: DeclarationDraft): Promise<number> {
  let failed = 0;
  for (const item of draft.attachments) {
    try {
      await api.bigieAddPackageDocument(token, taskId, { kind: item.kind, ...customsFileBody(item.file) });
    } catch {
      failed += 1;
    }
  }
  return failed;
}

export function CustomsDeclarationFields({
  draft,
  onChange,
  weightKg,
  onWeight,
  fallbackCurrency
}: {
  draft: DeclarationDraft;
  onChange: (draft: DeclarationDraft) => void;
  weightKg: string;
  onWeight: (value: string) => void;
  fallbackCurrency: string;
}) {
  const [error, setError] = useState<string | null>(null);
  const currency = draft.currency ?? fallbackCurrency;

  async function attach(kind: "PACKAGE_PHOTO" | "PACKAGE_DOCUMENT") {
    setError(null);
    try {
      const file = await pickCustomsFile(kind === "PACKAGE_DOCUMENT");
      if (file) onChange({ ...draft, attachments: [...draft.attachments, { kind, file }] });
    } catch (err) {
      setError(errorText(err, "That file could not be added."));
    }
  }

  return (
    <View className="gap-3">
      <Text className="text-base font-bold text-ink">Customs declaration</Text>
      <AssistField label="Approximate weight (kg)" value={weightKg} onChangeText={onWeight} placeholder="2.5" keyboardType="decimal-pad" />
      <AssistField label={`Estimated value (${customsCurrencyLabel(currency)})`} value={draft.value} onChangeText={(value) => onChange({ ...draft, value })} placeholder="40.00" keyboardType="decimal-pad" />
      <CurrencyPicker value={currency} onChange={(code) => onChange({ ...draft, currency: code })} />

      {draft.attachments.map((item, index) => (
        <View key={`${index}-${item.file.name}`} className="flex-row items-center gap-3 rounded-2xl border border-border bg-white p-3">
          {item.file.claimedType.startsWith("image/") ? (
            <Image source={{ uri: item.file.file }} style={{ width: 48, height: 48, borderRadius: 10 }} />
          ) : (
            <Ionicons name="document-text-outline" size={24} color={DUTS.purple} />
          )}
          <Text className="min-w-0 flex-1 text-sm text-ink" numberOfLines={1}>{CUSTOMS_DOCUMENT_LABELS[item.kind]}</Text>
          <Pressable accessibilityRole="button" accessibilityLabel="Remove attachment" onPress={() => onChange({ ...draft, attachments: draft.attachments.filter((_, i) => i !== index) })} className="min-h-[44px] justify-center">
            <Text className="text-sm font-bold text-danger">Remove</Text>
          </Pressable>
        </View>
      ))}
      {draft.attachments.length < 4 ? (
        <View className="flex-row flex-wrap gap-4">
          <Pressable accessibilityRole="button" onPress={() => void attach("PACKAGE_PHOTO")} className="min-h-[44px] justify-center">
            <Text className="text-base font-bold" style={{ color: DUTS.purple }}>+ Package photo</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={() => void attach("PACKAGE_DOCUMENT")} className="min-h-[44px] justify-center">
            <Text className="text-base font-bold" style={{ color: DUTS.purple }}>+ Receipt or document</Text>
          </Pressable>
        </View>
      ) : null}
      <Text className="text-sm leading-5 text-muted">Optional. Bigies can see package photos. Documents stay private until a Bigie is assigned.</Text>
      <ErrorMessage message={error} />

      <View className="rounded-2xl p-4" style={{ backgroundColor: DUTS.shopBg }}>
        <Text className="text-sm leading-5 text-ink">{CUSTOMS_NOTICE}</Text>
      </View>
      <Pressable
        accessibilityRole="checkbox"
        accessibilityState={{ checked: draft.confirmed }}
        aria-checked={draft.confirmed}
        accessibilityLabel={CUSTOMS_DECLARATION_CONFIRMATION}
        onPress={() => onChange({ ...draft, confirmed: !draft.confirmed })}
        className="min-h-[48px] flex-row items-center gap-3"
      >
        <Ionicons name={draft.confirmed ? "checkbox" : "square-outline"} size={26} color={DUTS.purple} />
        <Text className="min-w-0 flex-1 text-base leading-6 text-ink">{CUSTOMS_DECLARATION_CONFIRMATION}</Text>
      </Pressable>
    </View>
  );
}

function openPdf(dataUrl: string) {
  const bytes = Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(",") + 1)), (char) => char.charCodeAt(0));
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "duts-document.pdf";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** Shows PDF pages rendered by the server. Pages stay in memory and are dropped on close. */
function PdfViewer({ token, documentId, title, onClose }: { token: string; documentId: string; title: string; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [shown, setShown] = useState<Awaited<ReturnType<typeof api.bigieCustomsPdfPage>> | null>(null);
  const [zoom, setZoom] = useState(false);
  const [width, setWidth] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError(null);
    api
      .bigieCustomsPdfPage(token, documentId, page)
      .then((next) => live && setShown(next))
      .catch((err) => live && setError(errorText(err, "That document could not be opened.")))
      .finally(() => live && setLoading(false));
    return () => {
      live = false;
    };
  }, [token, documentId, page]);

  const pageWidth = width * (zoom ? 2 : 1);
  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: DUTS.surface, paddingTop: Platform.OS === "ios" ? 56 : 36, paddingBottom: 28 }}>
        <View className="flex-row items-center gap-3 px-4 pb-3">
          <Text className="min-w-0 flex-1 text-lg font-black text-ink" numberOfLines={1}>{title}</Text>
          {shown ? (
            <Pressable accessibilityRole="button" onPress={() => setZoom(!zoom)} className="min-h-[44px] justify-center px-2">
              <Text className="text-base font-bold" style={{ color: DUTS.purple }}>{zoom ? "Zoom out" : "Zoom in"}</Text>
            </Pressable>
          ) : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Close document" onPress={onClose} className="min-h-[44px] justify-center px-2">
            <Text className="text-base font-bold" style={{ color: DUTS.purple }}>Close</Text>
          </Pressable>
        </View>
        <View style={{ flex: 1 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
          {error ? <View className="px-4"><ErrorMessage message={error} /></View> : null}
          {loading ? <ActivityIndicator color={DUTS.purple} style={{ marginVertical: 16 }} /> : null}
          {shown && width > 0 ? (
            <ScrollView style={{ flex: 1 }}>
              <ScrollView horizontal scrollEnabled={zoom}>
                <Image
                  accessibilityLabel={`${title}, page ${shown.page}`}
                  source={{ uri: shown.dataUrl }}
                  resizeMode="contain"
                  style={{ width: pageWidth, height: (pageWidth * shown.height) / shown.width }}
                />
              </ScrollView>
            </ScrollView>
          ) : null}
        </View>
        {shown && shown.pages > 1 ? (
          <View className="flex-row items-center justify-between gap-2 px-4 pt-3">
            <AppButton label="Previous" variant="secondary" size="md" disabled={loading || shown.page <= 1} onPress={() => setPage(shown.page - 1)} />
            <Text className="text-sm font-bold text-ink">{`${shown.page} of ${shown.pages}`}</Text>
            <AppButton label="Next" variant="secondary" size="md" disabled={loading || shown.page >= shown.pages} onPress={() => setPage(shown.page + 1)} />
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

export function CustomsDocuments({ token, documents }: { token: string; documents: CustomsDocumentView[] }) {
  const [open, setOpen] = useState<{ id: string; uri: string } | null>(null);
  const [pdf, setPdf] = useState<CustomsDocumentView | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(doc: CustomsDocumentView) {
    setError(null);
    if (open?.id === doc.id) return setOpen(null);
    if (doc.contentType === "application/pdf" && Platform.OS !== "web") return setPdf(doc);
    try {
      const file = await api.bigieCustomsDocument(token, doc.id);
      if (file.contentType === "application/pdf") openPdf(file.dataUrl);
      else setOpen({ id: doc.id, uri: file.dataUrl });
    } catch (err) {
      setError(errorText(err, "That document could not be opened."));
    }
  }

  if (!documents.length) return null;
  return (
    <View className="gap-2">
      {documents.map((doc) => (
        <View key={doc.id} className="gap-2">
          <Pressable accessibilityRole="button" onPress={() => void toggle(doc)} className="min-h-[44px] flex-row items-center gap-2">
            <Ionicons name={doc.contentType.startsWith("image/") ? "image-outline" : "document-text-outline"} size={20} color={DUTS.purple} />
            <Text className="min-w-0 flex-1 text-sm font-bold" style={{ color: DUTS.purple }}>
              {open?.id === doc.id ? "Hide" : "View"} {CUSTOMS_DOCUMENT_LABELS[doc.kind].toLowerCase()}
            </Text>
            {doc.reviewStatus === "VERIFIED" ? <Text className="text-sm" style={{ color: DUTS.success }}>Verified</Text> : null}
            {doc.reviewStatus === "REJECTED" ? <Text className="text-sm text-danger">Not accepted</Text> : null}
          </Pressable>
          {open?.id === doc.id ? <Image source={{ uri: open.uri }} resizeMode="contain" style={{ width: "100%", height: 320, borderRadius: 12, backgroundColor: DUTS.surface }} /> : null}
        </View>
      ))}
      <ErrorMessage message={error} />
      {pdf ? <PdfViewer token={token} documentId={pdf.id} title={CUSTOMS_DOCUMENT_LABELS[pdf.kind]} onClose={() => setPdf(null)} /> : null}
    </View>
  );
}

export function CustomsDeclarationSummary({
  token,
  taskId,
  declaration,
  role,
  canAttach = false
}: {
  token: string;
  taskId: string;
  declaration: CustomsDeclaration;
  role: "customer" | "helper";
  canAttach?: boolean;
}) {
  const [documents, setDocuments] = useState<CustomsDocumentView[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    api.bigiePackageDocuments(token, taskId).then((saved) => live && setDocuments(saved.documents)).catch(() => undefined);
    return () => {
      live = false;
    };
  }, [token, taskId]);

  async function attach(kind: "PACKAGE_PHOTO" | "PACKAGE_DOCUMENT" = "PACKAGE_PHOTO") {
    setError(null);
    try {
      const file = await pickCustomsFile(kind === "PACKAGE_DOCUMENT");
      if (!file) return;
      const saved = await api.bigieAddPackageDocument(token, taskId, { kind, ...customsFileBody(file) });
      setDocuments((current) => (current.some((doc) => doc.id === saved.document.id) ? current : [...current, saved.document]));
    } catch (err) {
      setError(errorText(err, "That file could not be added."));
    }
  }

  return (
    <View className="gap-2">
      <Text className="text-base font-black text-ink">Declared contents</Text>
      {declaration.contents ? <Text className="text-base leading-6 text-ink">{declaration.contents}</Text> : null}
      {customsDeclarationLines(declaration).map((line) => (
        <Text key={line} className="text-sm leading-5 text-ink">{line}</Text>
      ))}
      <CustomsDocuments token={token} documents={documents} />
      {role === "helper" ? <Text className="text-sm leading-5 text-muted">{CUSTOMS_INSPECTION_COPY}</Text> : null}
      {canAttach && documents.length < 4 ? (
        <>
          <AppButton label="Add package photo" variant="secondary" size="md" onPress={() => void attach()} />
          <AppButton label="Add receipt or document" variant="secondary" size="md" onPress={() => void attach("PACKAGE_DOCUMENT")} />
        </>
      ) : null}
      <ErrorMessage message={error} />
    </View>
  );
}
