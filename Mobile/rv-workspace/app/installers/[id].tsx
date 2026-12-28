/**
 * Add or edit one installer — RV web's installer editor (app/admin/installers/page.tsx):
 *   GET    /installers/admin/:id          the installer (edit)
 *   POST   /installers/admin/lookup       a pasted Google Maps link or address → pin + address parts
 *   POST   /installers/admin · PUT /installers/admin/:id   save (the server purges the site's caches)
 *   DELETE /installers/admin/:id          admin only
 *   POST   /uploads/signature { folder: 'installers' }     where a photo goes
 *
 * The phone has no map widget (that would need a new native module), so the pin
 * is the latitude / longitude the lookup fills in — or typed — with a button to
 * check it on Google Maps. SEO (search title / description) stays on RV web; a
 * phone save never sends it, so it is kept.
 */
import { useRef, useState } from 'react';
import { Image, Linking, Switch, View } from 'react-native';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { errorMessage, opsApi } from '../../src/api';
import { useAccess } from '../../src/auth/session';
import { uploadPublicImage } from '../../src/files/imageUpload';
import { choosePhotos, PICK_FAILED } from '../../src/files/pick';
import {
  applyFoundPlace, emptyInstallerForm, fieldErrorsOf, formFromInstaller, formPoint, installerProblem, latLngFromMapsLink,
  mapsLinkFor, MAX_PHOTOS, payloadFromForm, WEEK_DAYS, type InstallerForm,
} from '../../src/lib/installerForm';
import { INSTALLERS_KEY } from '../../src/work/keys';
import { colors, radius, spacing } from '../../src/theme';
import { Button, ErrorState, Field, Screen, T } from '../../src/ui';
import { ConfirmButton } from '../../src/ui/ConfirmButton';
import { DetailSkeleton, Section } from '../../src/ui/kit';
import { showToast } from '../../src/ui/toast';
import { Pressable } from '../../src/ui/selectable';

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
      <T style={{ flex: 1 }}>{label}</T>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.green }} accessibilityLabel={label} />
    </View>
  );
}

function Form({ id, initial }: { id?: string; initial: InstallerForm }) {
  const qc = useQueryClient();
  const access = useAccess();
  const [f, setF] = useState<InstallerForm>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [problem, setProblem] = useState('');
  const [place, setPlace] = useState('');
  const [found, setFound] = useState('');
  const [uploading, setUploading] = useState(false);
  /** The latest text looked up: an answer to an older one is dropped. */
  const latest = useRef('');
  const set = <K extends keyof InstallerForm>(k: K) => (value: InstallerForm[K]) => setF((x) => ({ ...x, [k]: value }));
  const point = formPoint(f);

  const lookup = useMutation({
    mutationFn: (text: string) => opsApi.lookupPlace(text),
    onMutate: (text) => { latest.current = text.trim(); setFound(''); },
    onSuccess: (p, text) => {
      if (latest.current !== text.trim()) return;
      setF((x) => applyFoundPlace(x, p));
      setFound([p.address, p.city, p.state].filter(Boolean).join(', ') || `${p.lat}, ${p.lng}`);
    },
  });

  const save = useMutation({
    meta: { haptic: true },
    mutationFn: () => opsApi.saveInstaller(payloadFromForm(f), id),
    onMutate: () => { setErrors({}); },
    onError: (e) => setErrors(fieldErrorsOf(e)),
    onSettled: () => qc.invalidateQueries({ queryKey: INSTALLERS_KEY }),
    onSuccess: () => {
      showToast({ text: id ? 'Saved. The website shows the change within a minute.' : 'Installer added. It is on the map now.', icon: 'checkmark-circle-outline', tone: 'ok' });
      router.back();
    },
  });
  const remove = useMutation({
    meta: { haptic: true },
    mutationFn: () => opsApi.removeInstaller(id as string),
    onSettled: () => qc.invalidateQueries({ queryKey: INSTALLERS_KEY }),
    onSuccess: () => { showToast({ text: 'Installer deleted.', icon: 'trash-outline', tone: 'ok' }); router.back(); },
  });
  const busy = save.isPending || remove.isPending || uploading || lookup.isPending;

  const addPhoto = async () => {
    if (uploading || f.photos.length >= MAX_PHOTOS) return;
    setProblem('');
    let files;
    try { files = await choosePhotos(1); } catch { setProblem(PICK_FAILED); return; }
    if (!files[0]) return;
    setUploading(true);
    try {
      const up = await uploadPublicImage(files[0], (contentType) => opsApi.installerPhotoTarget(contentType));
      setF((x) => ({ ...x, photos: [...x.photos, { url: up.url, alt: '' }].slice(0, MAX_PHOTOS) }));
    } catch (e) {
      setProblem(errorMessage(e));
    } finally {
      setUploading(false);
    }
  };
  const submit = () => {
    const p = installerProblem(f);
    setProblem(p);
    if (!p) save.mutate();
  };

  return (
    <>
      <Section title={id ? 'Change location (optional)' : 'Paste the Google Maps link or the full address'}>
        <Field label="Link or address" value={place} onChangeText={setPlace} multiline autoCapitalize="none" autoCorrect={false}
          placeholder={'https://maps.app.goo.gl/…\nor: Kakkanad Car Care, Seaport-Airport Rd, Kochi 682030'} />
        <Button label={lookup.isPending ? 'Finding…' : 'Find'} icon="location-outline" loading={lookup.isPending} disabled={!place.trim() || busy} onPress={() => lookup.mutate(place)} />
        <T kind="caption">In Google Maps: open the shop → Share → Copy link, then paste here. Or copy the full address from Google.</T>
        {lookup.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(lookup.error)}</T> : null}
        {found ? <T kind="small" style={{ color: colors.green }}>Found: {found}</T> : null}
        {errors.place || errors.location ? <T kind="small" style={{ color: colors.bad }}>{errors.place || errors.location}</T> : null}
        <Field label="Business name *" value={f.name} onChangeText={set('name')} maxLength={120} error={errors.name} />
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}><Field label="Latitude" value={f.lat} onChangeText={set('lat')} keyboardType="numbers-and-punctuation" placeholder="9.9816" /></View>
          <View style={{ flex: 1 }}><Field label="Longitude" value={f.lng} onChangeText={set('lng')} keyboardType="numbers-and-punctuation" placeholder="76.2999" /></View>
        </View>
        {point ? (
          <Button label="Check the pin on Google Maps" variant="ghost" icon="open-outline" onPress={() => void Linking.openURL(mapsLinkFor(point))} />
        ) : (
          <T kind="caption">No pin yet: Find the place, or type the latitude and longitude.</T>
        )}
      </Section>

      <Section title="Page and address">
        <Field label="Page link (optional) — /installers/…" value={f.slug} onChangeText={set('slug')} maxLength={140} autoCapitalize="none" placeholder="made from name + city" error={errors.slug} />
        <Field label="About (shown on their page)" value={f.description} onChangeText={set('description')} maxLength={1000} multiline />
        <Field label="Street address" value={f.address} onChangeText={set('address')} maxLength={300} error={errors.address} />
        <Field label="City" value={f.city} onChangeText={set('city')} maxLength={80} error={errors.city} />
        <Field label="State" value={f.state} onChangeText={set('state')} maxLength={80} error={errors.state} />
        <Field label="Pincode" value={f.pincode} onChangeText={set('pincode')} maxLength={6} keyboardType="number-pad" error={errors.pincode} />
        <Field
          label="Google Maps link (for the “Open in Google Maps” button)"
          value={f.googleMapsUrl}
          onChangeText={(v) => {
            const p = latLngFromMapsLink(v);
            setF((x) => ({ ...x, googleMapsUrl: v, ...(p ? { lat: String(p.lat), lng: String(p.lng) } : {}) }));
          }}
          autoCapitalize="none"
          autoCorrect={false}
          error={errors.googleMapsUrl}
        />
      </Section>

      <Section title="Contact">
        <Field label="Phone" value={f.phone} onChangeText={set('phone')} keyboardType="phone-pad" placeholder="98470 12345" error={errors.phone} />
        <Field label="WhatsApp" value={f.whatsapp} onChangeText={set('whatsapp')} keyboardType="phone-pad" placeholder="mobile number" error={errors.whatsapp} />
        <Field label="Email" value={f.email} onChangeText={set('email')} keyboardType="email-address" autoCapitalize="none" error={errors.email} />
        <Field label="Services (comma separated)" value={f.services} onChangeText={set('services')} multiline placeholder="Android screen fitting, Ambient lighting" />
        <Field label="Brands fitted (comma separated)" value={f.brands} onChangeText={set('brands')} multiline placeholder="Autobacs, Roavion" />
      </Section>

      <Section title="Opening hours">
        <T kind="caption">24-hour time, e.g. 09:30 and 19:00.</T>
        {WEEK_DAYS.map((day) => {
          const h = f.hours[day];
          const setDay = (patch: Partial<typeof h>) => setF((x) => ({ ...x, hours: { ...x.hours, [day]: { ...x.hours[day], ...patch } } }));
          return (
            <View key={day} style={{ gap: spacing.xs }}>
              <Toggle label={h.open ? day : `${day} — closed`} value={h.open} onChange={(open) => setDay({ open })} />
              {h.open ? (
                <View style={{ flexDirection: 'row', gap: spacing.sm }}>
                  <View style={{ flex: 1 }}><Field label="Opens" value={h.opens} onChangeText={(opens) => setDay({ opens })} maxLength={5} keyboardType="numbers-and-punctuation" /></View>
                  <View style={{ flex: 1 }}><Field label="Closes" value={h.closes} onChangeText={(closes) => setDay({ closes })} maxLength={5} keyboardType="numbers-and-punctuation" /></View>
                </View>
              ) : null}
            </View>
          );
        })}
        {errors.openingHours ? <T kind="small" style={{ color: colors.bad }}>{errors.openingHours}</T> : null}
        <Field label="Note (optional)" value={f.hoursNote} onChangeText={set('hoursNote')} maxLength={200} placeholder="e.g. Lunch break 1–2 pm" />
      </Section>

      <Section title={`Photos (${f.photos.length}/${MAX_PHOTOS})`}>
        {f.photos.map((p, i) => (
          <View key={p.url} style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' }}>
            <Image source={{ uri: p.url }} style={{ width: 96, height: 72, borderRadius: radius.sm, backgroundColor: colors.line }} accessibilityIgnoresInvertColors />
            <View style={{ flex: 1 }}>
              <Field label="Describe the photo" value={p.alt} maxLength={160}
                onChangeText={(alt) => setF((x) => ({ ...x, photos: x.photos.map((y, j) => (j === i ? { ...y, alt } : y)) }))} />
            </View>
            <Pressable onPress={() => setF((x) => ({ ...x, photos: x.photos.filter((_, j) => j !== i) }))} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove photo ${i + 1}`}>
              <Ionicons name="trash-outline" size={20} color={colors.bad} />
            </Pressable>
          </View>
        ))}
        {f.photos.length < MAX_PHOTOS ? <Button label={uploading ? 'Uploading…' : 'Add a photo'} icon="images-outline" loading={uploading} disabled={busy} onPress={() => void addPhoto()} /> : null}
        {errors.photos ? <T kind="small" style={{ color: colors.bad }}>{errors.photos}</T> : null}
      </Section>

      <Toggle label="Show on website and app" value={f.isActive} onChange={set('isActive')} />
      <T kind="caption">Search title and description (SEO) are edited on RV web; saving here keeps them.</T>

      {problem ? <T kind="small" style={{ color: colors.bad }}>{problem}</T> : null}
      {save.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(save.error)}</T> : null}
      <Button label={id ? 'Save changes' : 'Add installer'} variant="primary" loading={save.isPending} disabled={busy && !save.isPending} onPress={submit} />
      {id && f.slug ? <T kind="caption">Their page: autobacsindia.com/installers/{f.slug}</T> : null}
      {id && access.installerDelete ? (
        <>
          {remove.error ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(remove.error)}</T> : null}
          <ConfirmButton label="Delete" variant="danger" icon="trash-outline" confirmLabel="Yes, delete it" loading={remove.isPending} disabled={save.isPending}
            question={`Delete "${f.name}"? It disappears from the website and app. This cannot be undone — to hide it for now, switch off "Show on website" instead.`}
            onConfirm={() => remove.mutate()} />
        </>
      ) : null}
      <Button label="Cancel" variant="ghost" disabled={save.isPending || remove.isPending} onPress={() => router.back()} />
    </>
  );
}

export default function InstallerScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isNew = id === 'new';
  const q = useQuery({ queryKey: [...INSTALLERS_KEY, 'one', id], queryFn: () => opsApi.installer(id), enabled: !isNew, gcTime: 0, refetchOnWindowFocus: false });
  const title = isNew ? 'Add installer' : 'Edit installer';
  if (isNew) return <Screen><Stack.Screen options={{ title }} /><Form initial={emptyInstallerForm()} /></Screen>;
  if (q.isPending) return <Screen><Stack.Screen options={{ title }} /><DetailSkeleton /></Screen>;
  if (!q.data) return <Screen><Stack.Screen options={{ title }} /><ErrorState message={errorMessage(q.error)} onRetry={() => void q.refetch()} /></Screen>;
  return <Screen><Stack.Screen options={{ title }} /><Form id={id} initial={formFromInstaller(q.data)} /></Screen>;
}
