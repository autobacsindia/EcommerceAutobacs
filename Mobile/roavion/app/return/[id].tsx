/**
 * Request a return for one order — four short steps: items, reason, photos and
 * the unboxing video, review.
 *
 * The SERVER decides everything that matters: which lines may come back, the
 * window, whether the evidence is acceptable and what is refunded. This screen
 * mirrors the website's form (src/returns/rules.ts) only so a customer is told
 * about a problem before recording a video, not after. The refund figure shown
 * on the last step is the server's estimate, never worked out here.
 */
import { useMemo, useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import * as ImagePicker from 'expo-image-picker';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { fetchOrder } from '../../src/api/account';
import { createReturn, fetchOrderReturns, fetchReturnEstimate, uploadReturnFile } from '../../src/api/returns';
import { Photo } from '../../src/components/ui';
import {
  DESCRIPTION_MAX, EMPTY_FORM, MAX_PHOTOS, RETURN_REASONS, RETURN_VIDEO_MAX_MB, RETURN_WINDOW_DAYS, RETURN_WINDOW_DAYS_OURS, STEPS,
  estimateBody, fileProblem, firstProblemStep, reasonFault, returnBody, returnableLines, stepProblem, type ReturnForm,
} from '../../src/returns/rules';
import { rupeesExact } from '../../src/checkout/summary';
import { useApp } from '../../src/store';
import { colors, elevation, font, radius, spacing, type } from '../../src/theme';
import { EmptyState, ErrorState, ListSkeleton, PremiumButton, StripeLoader, haptic } from '../../src/ui';

function Check({ on, label, onPress }: { on: boolean; label: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={s.check} accessibilityRole="checkbox" accessibilityState={{ checked: on }}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.green : colors.muted} />
      <Text style={s.checkText}>{label}</Text>
    </Pressable>
  );
}

export default function ReturnScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const queryClient = useQueryClient();
  const { id: rawId } = useLocalSearchParams<{ id: string }>();
  const orderId = typeof rawId === 'string' ? rawId : '';
  const { customer } = useApp();

  const order = useQuery({ queryKey: ['order', orderId], queryFn: ({ signal }) => fetchOrder(orderId, signal), enabled: !!customer && !!orderId });
  const returns = useQuery({
    queryKey: ['order-returns', orderId],
    queryFn: ({ signal }) => fetchOrderReturns(orderId, signal),
    enabled: !!customer && !!orderId,
  });

  const [now] = useState(() => Date.now());
  const [step, setStep] = useState(1);
  const [form, setForm] = useState<ReturnForm>(EMPTY_FORM);
  /** Local previews of the uploaded photos, in the same order as form.photos. */
  const [thumbs, setThumbs] = useState<string[]>([]);
  const [uploading, setUploading] = useState<{ what: 'photo' | 'video'; fraction: number } | null>(null);
  const [error, setError] = useState('');
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState(false);

  const lines = useMemo(
    () => (order.data ? returnableLines(order.data, returns.data ?? [], now) : []),
    [order.data, returns.data, now],
  );
  // All-or-nothing only matters when there is more than one line to leave out.
  const mustReturnEverything = !!order.data?.fullRefundOnly && lines.length > 1;
  const opts = { mustReturnEverything, now };
  const picked = lines.filter((l) => (form.selected[l.itemId] ?? 0) > 0);

  // The server's estimate for exactly this selection + reason, on the last step only.
  const estimate = useQuery({
    queryKey: ['return-estimate', orderId, form.reason, picked.map((l) => `${l.itemId}:${form.selected[l.itemId]}`).join('|')],
    queryFn: ({ signal }) => fetchReturnEstimate(estimateBody(orderId, form), signal),
    enabled: step === 4 && !!form.reason && picked.length > 0,
    staleTime: 60_000,
    retry: false,
  });

  const patch = (p: Partial<ReturnForm>) => { setError(''); setForm((f) => ({ ...f, ...p })); };
  const setQty = (itemId: string, quantity: number) => patch({ selected: { ...form.selected, [itemId]: quantity } });

  const next = () => {
    const problem = stepProblem(step, form, lines, opts);
    if (problem) { haptic.error(); return setError(problem); }
    setError('');
    setStep((n) => Math.min(4, n + 1));
  };
  const back = () => { setError(''); setStep((n) => Math.max(1, n - 1)); };

  const upload = async (asset: ImagePicker.ImagePickerAsset, what: 'photo' | 'video', slot: string) => {
    const problem = fileProblem(what, asset.fileSize);
    if (problem) { setError(problem); return false; }
    setError('');
    setUploading({ what, fraction: 0 });
    try {
      const file = { uri: asset.uri, contentType: asset.mimeType || (what === 'video' ? 'video/mp4' : 'image/jpeg') };
      const up = await uploadReturnFile(file, slot, what === 'video' ? 'video' : 'image', (fraction) => setUploading({ what, fraction }));
      if (what === 'video') setForm((f) => ({ ...f, video: up, videoLink: '' }));
      else {
        setForm((f) => ({ ...f, photos: [...f.photos, up].slice(0, MAX_PHOTOS) }));
        setThumbs((t) => [...t, asset.uri].slice(0, MAX_PHOTOS));
      }
      haptic.success();
      return true;
    } catch (err) {
      haptic.error();
      setError((err as Error).message || 'Upload failed. Please try again.');
      return false;
    } finally {
      setUploading(null);
    }
  };

  /** Pick from the gallery or use the camera. Every picker call can reject; say so plainly. */
  const pick = async (what: 'photo' | 'video', from: 'library' | 'camera') => {
    if (uploading) return;
    try {
      const perm = from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) {
        return Alert.alert(
          from === 'camera' ? 'Camera access needed' : 'Photo access needed',
          'Allow access in your phone settings to add this, or paste a video link instead.',
        );
      }
      const room = MAX_PHOTOS - form.photos.length;
      const options: ImagePicker.ImagePickerOptions = what === 'video'
        ? { mediaTypes: ['videos'], videoExportPreset: ImagePicker.VideoExportPreset.H264_1920x1080 }
        : { mediaTypes: ['images'], quality: 0.8, ...(from === 'library' ? { allowsMultipleSelection: true, selectionLimit: room } : {}) };
      const res = from === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
      if (res.canceled || !res.assets?.length) return;
      if (what === 'video') return void (await upload(res.assets[0], 'video', 'video'));
      // One after another: each photo has its own numbered slot on the server.
      let index = form.photos.length;
      for (const asset of res.assets.slice(0, room)) {
        if (!(await upload(asset, 'photo', `photo${index}`))) return;
        index += 1;
      }
    } catch {
      haptic.error();
      setError(what === 'video' ? 'We could not open that video. Please try another, or paste a link.' : 'We could not open that photo. Please try another.');
    }
  };

  const removePhoto = (index: number) => {
    setForm((f) => ({ ...f, photos: f.photos.filter((_, i) => i !== index) }));
    setThumbs((t) => t.filter((_, i) => i !== index));
  };

  const submit = async () => {
    if (sending) return; // a double tap must not raise two returns
    const bad = firstProblemStep(form, lines, opts);
    if (bad) { setStep(bad); return setError(stepProblem(bad, form, lines, opts)); }
    setSending(true);
    setError('');
    try {
      await createReturn(returnBody(orderId, form));
      haptic.success();
      queryClient.invalidateQueries({ queryKey: ['order-returns', orderId] });
      queryClient.invalidateQueries({ queryKey: ['order', orderId] });
      setSent(true);
    } catch (err) {
      haptic.error();
      setError((err as Error).message || 'Could not send your return request. Please try again.');
      // It may have been raised by an earlier tap that timed out: show what is true now.
      returns.refetch();
    } finally {
      setSending(false);
    }
  };

  const title = <Stack.Screen options={{ title: 'Return items' }} />;

  if (!customer) {
    return (
      <View style={s.screen}>
        {title}
        <EmptyState
          icon="repeat-outline"
          title="Sign in to request a return"
          action={{ label: 'Sign in', onPress: () => router.push(`/login?next=${encodeURIComponent(`/return/${orderId}`)}`) }}
        />
      </View>
    );
  }
  if (order.isLoading || returns.isLoading) return <View style={s.screen}>{title}<ListSkeleton rows={4} thumb={52} /></View>;
  if (order.error || !order.data) return <View style={s.screen}>{title}<ErrorState error={order.error} onRetry={() => order.refetch()} /></View>;

  if (sent) {
    return (
      <View style={s.screen}>
        {title}
        <EmptyState
          icon="checkmark-circle-outline"
          title="Return request sent"
          body="Our team checks your photos and video, usually within a day. You will see every update on the order page."
          action={{ label: 'Back to the order', onPress: () => router.replace(`/order/${orderId}`) }}
        />
      </View>
    );
  }

  if (!lines.length) {
    return (
      <View style={s.screen}>
        {title}
        <EmptyState
          icon="time-outline"
          title="Nothing to return on this order"
          body={`Returns can be raised within ${RETURN_WINDOW_DAYS_OURS} days of delivery, for items that have arrived and are not already in a return.`}
          action={{ label: 'Back to the order', onPress: () => router.replace(`/order/${orderId}`) }}
        />
      </View>
    );
  }

  const hidden = order.data.items.filter((i) => !i.custom).length - lines.length;
  const fault = reasonFault(form.reason);

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      {title}
      <ScrollView contentContainerStyle={{ padding: spacing.lg, paddingBottom: 150 }} keyboardShouldPersistTaps="handled">
        <Text style={s.stepText} accessibilityRole="header">Step {step} of 4 · {STEPS[step - 1]}</Text>
        <View style={s.bar}><View style={[s.barFill, { width: `${step * 25}%` }]} /></View>

        {step === 1 && (
          <View style={s.card}>
            <Text style={s.h}>Which items are you returning?</Text>
            {mustReturnEverything && (
              <Text style={s.notice}>
                {order.data.paidByLabel ? `${order.data.paidByLabel} orders` : 'This order'} can only be refunded in full, so every item has to come back.
              </Text>
            )}
            {lines.map((l) => {
              const qty = form.selected[l.itemId] ?? 0;
              return (
                <View key={l.itemId} style={s.line}>
                  <Pressable
                    onPress={() => setQty(l.itemId, qty > 0 ? 0 : mustReturnEverything ? l.quantity : 1)}
                    style={s.lineMain}
                    accessibilityRole="checkbox"
                    accessibilityState={{ checked: qty > 0 }}
                    accessibilityLabel={l.name}
                  >
                    <Ionicons name={qty > 0 ? 'checkbox' : 'square-outline'} size={22} color={qty > 0 ? colors.green : colors.muted} />
                    <Photo uri={l.image} style={s.thumb} />
                    <Text style={s.lineName} numberOfLines={2}>{l.name}</Text>
                  </Pressable>
                  {qty > 0 && l.quantity > 1 && (
                    <View style={s.stepper}>
                      <Pressable onPress={() => setQty(l.itemId, Math.max(1, qty - 1))} style={s.stepBtn} accessibilityLabel="One fewer" hitSlop={6}>
                        <Ionicons name="remove" size={16} color={colors.ink} />
                      </Pressable>
                      <Text style={s.stepQty}>{qty} of {l.quantity}</Text>
                      <Pressable onPress={() => setQty(l.itemId, Math.min(l.quantity, qty + 1))} style={s.stepBtn} accessibilityLabel="One more" hitSlop={6}>
                        <Ionicons name="add" size={16} color={colors.ink} />
                      </Pressable>
                    </View>
                  )}
                </View>
              );
            })}
            {hidden > 0 && (
              <Text style={s.hint}>
                {hidden === 1 ? '1 item is' : `${hidden} items are`} not shown: not delivered yet, past the return window, or already in a return.
              </Text>
            )}
          </View>
        )}

        {step === 2 && (
          <View style={s.card}>
            <Text style={s.h}>What went wrong?</Text>
            {RETURN_REASONS.map((r) => {
              const on = form.reason === r.value;
              return (
                <Pressable key={r.value} onPress={() => patch({ reason: r.value })} style={[s.reason, on && s.reasonOn]} accessibilityRole="radio" accessibilityState={{ selected: on }}>
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={20} color={on ? colors.green : colors.muted} />
                  <View style={{ flex: 1 }}>
                    <Text style={s.reasonText}>{r.label}</Text>
                    <Text style={s.hint}>{r.description}</Text>
                  </View>
                </Pressable>
              );
            })}
            {fault === 'customer' && (
              <>
                <Text style={s.notice}>
                  For your own reason the return must be raised within {RETURN_WINDOW_DAYS} days of delivery, and the real pickup cost is taken off the refund.
                </Text>
                <Check
                  on={form.unusedDeclared}
                  label="The item is unused, not installed, and in its original box."
                  onPress={() => patch({ unusedDeclared: !form.unusedDeclared })}
                />
              </>
            )}
            <Text style={s.label}>Describe the problem</Text>
            <TextInput
              value={form.description}
              onChangeText={(description) => patch({ description })}
              style={s.textArea}
              placeholder="Tell us what is wrong with the item"
              placeholderTextColor={colors.muted}
              selectionColor={colors.green}
              multiline
              maxLength={DESCRIPTION_MAX}
              accessibilityLabel="Describe the problem"
            />
          </View>
        )}

        {step === 3 && (
          <View style={s.card}>
            <Text style={s.h}>Photos of the item</Text>
            <Text style={s.hint}>At least 1, up to {MAX_PHOTOS}. Show the item and the problem clearly.</Text>
            <View style={s.photos}>
              {thumbs.map((uri, i) => (
                <View key={`${uri}-${i}`}>
                  <Photo uri={uri} style={s.photo} />
                  <Pressable onPress={() => removePhoto(i)} style={s.photoX} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove photo ${i + 1}`}>
                    <Ionicons name="close" size={14} color={colors.white} />
                  </Pressable>
                </View>
              ))}
            </View>
            {form.photos.length < MAX_PHOTOS && (
              <View style={s.pickRow}>
                <PremiumButton label="Choose photos" icon="images-outline" variant="outline" size="sm" onPress={() => pick('photo', 'library')} disabled={!!uploading} />
                <PremiumButton label="Take photo" icon="camera-outline" variant="outline" size="sm" onPress={() => pick('photo', 'camera')} disabled={!!uploading} />
              </View>
            )}

            <Text style={[s.h, { marginTop: spacing.xl }]}>Unboxing video</Text>
            <Text style={s.hint}>
              Every return needs the video of you opening the parcel. Upload it (up to {RETURN_VIDEO_MAX_MB} MB), or paste a Google Drive or YouTube link if it is bigger.
            </Text>
            {form.video ? (
              <View style={s.done}>
                <Ionicons name="videocam" size={18} color={colors.green} />
                <Text style={s.doneText}>Video uploaded</Text>
                <Pressable onPress={() => patch({ video: null })} hitSlop={10} accessibilityRole="button" accessibilityLabel="Remove the video">
                  <Text style={s.remove}>Remove</Text>
                </Pressable>
              </View>
            ) : (
              <>
                <View style={s.pickRow}>
                  <PremiumButton label="Choose video" icon="film-outline" variant="outline" size="sm" onPress={() => pick('video', 'library')} disabled={!!uploading} />
                  <PremiumButton label="Record video" icon="videocam-outline" variant="outline" size="sm" onPress={() => pick('video', 'camera')} disabled={!!uploading} />
                </View>
                <Text style={s.label}>Or paste a link</Text>
                <TextInput
                  value={form.videoLink}
                  onChangeText={(videoLink) => patch({ videoLink })}
                  style={s.input}
                  placeholder="https://drive.google.com/…"
                  placeholderTextColor={colors.muted}
                  selectionColor={colors.green}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  accessibilityLabel="Link to the unboxing video"
                />
              </>
            )}
            {uploading && (
              <View style={s.progress} accessibilityLiveRegion="polite">
                <StripeLoader size="sm" />
                <Text style={s.hint}>
                  Uploading your {uploading.what}… {Math.round(uploading.fraction * 100)}%. Keep the app open.
                </Text>
              </View>
            )}
          </View>
        )}

        {step === 4 && (
          <View style={s.card}>
            <Text style={s.h}>Check and send</Text>
            {picked.map((l) => (
              <Text key={l.itemId} style={s.review}>{form.selected[l.itemId]} × {l.name}</Text>
            ))}
            <Text style={s.review}>Reason: {RETURN_REASONS.find((r) => r.value === form.reason)?.label}</Text>
            <Text style={s.review}>{form.photos.length} photo{form.photos.length === 1 ? '' : 's'} · {form.video ? 'video uploaded' : 'video link'}</Text>

            <View style={s.estimate}>
              {estimate.isLoading ? (
                <StripeLoader size="sm" />
              ) : estimate.data ? (
                <>
                  <View style={s.row}><Text style={s.rowK}>Item(s)</Text><Text style={s.rowV}>{rupeesExact(estimate.data.goods)}</Text></View>
                  {estimate.data.shippingShare > 0 && (
                    <View style={s.row}><Text style={s.rowK}>Delivery charge share</Text><Text style={s.rowV}>{rupeesExact(estimate.data.shippingShare)}</Text></View>
                  )}
                  <View style={[s.row, s.rowTotal]}>
                    <Text style={s.rowTotalK}>Estimated refund</Text><Text style={s.rowTotalK}>{rupeesExact(estimate.data.total)}</Text>
                  </View>
                  {estimate.data.installationOnBill && <Text style={s.hint}>Plus any installation charge on your bill for these items.</Text>}
                  {estimate.data.pickupCostDeducted && <Text style={s.hint}>Minus the real pickup cost, which we tell you before we refund.</Text>}
                </>
              ) : (
                <Text style={s.hint}>We will confirm the refund amount once the return is approved.</Text>
              )}
            </View>
            <Text style={s.hint}>The refund goes to the way you paid, after the item passes inspection.</Text>
            <Check
              on={form.policyAccepted}
              label="I have read and accept the return policy."
              onPress={() => patch({ policyAccepted: !form.policyAccepted })}
            />
          </View>
        )}

        {!!error && (
          <View style={s.errorBox} accessibilityLiveRegion="polite">
            <Ionicons name="alert-circle" size={18} color={colors.red} />
            <Text style={s.error}>{error}</Text>
          </View>
        )}
      </ScrollView>

      <View style={[s.footer, { paddingBottom: insets.bottom + spacing.md }]}>
        {step > 1 && <PremiumButton label="Back" variant="outline" onPress={back} disabled={sending || !!uploading} />}
        <View style={{ flex: 1 }}>
          {step < 4 ? (
            <PremiumButton label="Next" variant="green" onPress={next} disabled={!!uploading} full />
          ) : (
            <PremiumButton label={sending ? 'Sending…' : 'Send return request'} variant="green" onPress={submit} loading={sending} full />
          )}
        </View>
      </View>
    </KeyboardAvoidingView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  stepText: { fontFamily: font.semibold, fontSize: 13, color: colors.ink2 },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.line, marginTop: spacing.sm, marginBottom: spacing.lg, overflow: 'hidden' },
  barFill: { height: 4, backgroundColor: colors.green },
  card: {
    backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line,
    padding: spacing.lg, gap: spacing.md,
  },
  h: { ...type.h3 },
  hint: { ...type.caption, color: colors.muted },
  label: { fontFamily: font.semibold, fontSize: 13, color: colors.ink, marginTop: spacing.sm },
  notice: { ...type.caption, color: colors.ink2, backgroundColor: colors.greenFaint, borderRadius: radius.md, padding: spacing.md },

  line: { gap: spacing.sm, paddingTop: spacing.md, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.line },
  lineMain: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  thumb: { width: 48, height: 48, borderRadius: radius.sm, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  lineName: { flex: 1, fontFamily: font.medium, fontSize: 14, color: colors.ink },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginLeft: 34 },
  stepBtn: {
    width: 32, height: 32, borderRadius: 16, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.white,
    alignItems: 'center', justifyContent: 'center',
  },
  stepQty: { fontFamily: font.semibold, fontSize: 13, color: colors.ink },

  reason: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md,
    borderRadius: radius.md, borderWidth: 1, borderColor: colors.line,
  },
  reasonOn: { borderColor: colors.green, backgroundColor: colors.greenFaint },
  reasonText: { fontFamily: font.semibold, fontSize: 14, color: colors.ink },
  check: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md, paddingVertical: spacing.xs },
  checkText: { flex: 1, fontFamily: font.medium, fontSize: 13.5, lineHeight: 20, color: colors.ink },
  textArea: {
    minHeight: 96, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    padding: spacing.md, fontFamily: font.regular, fontSize: 14, color: colors.ink, textAlignVertical: 'top',
  },
  input: {
    height: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.page,
    paddingHorizontal: spacing.md, fontFamily: font.regular, fontSize: 14, color: colors.ink,
  },

  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  photo: { width: 68, height: 68, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.line },
  photoX: {
    position: 'absolute', top: -6, right: -6, width: 22, height: 22, borderRadius: 11, backgroundColor: colors.ink,
    alignItems: 'center', justifyContent: 'center',
  },
  pickRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  done: {
    flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 46, paddingHorizontal: spacing.md,
    borderRadius: radius.md, backgroundColor: colors.greenFaint, borderWidth: 1, borderColor: colors.greenSoft,
  },
  doneText: { flex: 1, fontFamily: font.semibold, fontSize: 14, color: colors.ink },
  remove: { fontFamily: font.semibold, fontSize: 13, color: colors.red },
  progress: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },

  review: { fontFamily: font.medium, fontSize: 14, lineHeight: 20, color: colors.ink },
  estimate: { gap: 6, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.page, borderWidth: 1, borderColor: colors.line },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  rowK: { fontFamily: font.regular, fontSize: 13.5, color: colors.ink2 },
  rowV: { fontFamily: font.semibold, fontSize: 13.5, color: colors.ink },
  rowTotal: { marginTop: 4, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.line },
  rowTotalK: { fontFamily: font.bold, fontSize: 15, color: colors.ink },

  errorBox: {
    flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start', marginTop: spacing.lg,
    padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.redSoft,
  },
  error: { fontFamily: font.medium, fontSize: 13, color: colors.red, lineHeight: 19, flex: 1 },

  footer: {
    position: 'absolute', left: 0, right: 0, bottom: 0, flexDirection: 'row', gap: spacing.md, backgroundColor: colors.white,
    paddingHorizontal: spacing.lg, paddingTop: spacing.md, ...elevation.e3,
  },
});
