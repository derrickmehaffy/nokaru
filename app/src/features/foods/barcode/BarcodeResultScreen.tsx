import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Linking, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { defaultSlot } from '@nokaru/shared';

import { eq } from 'drizzle-orm';

import { apiFetch } from '@/api/client';
import { handleForbidden } from '@/auth/state';
import { Button } from '@/auth/ui/kit';
import { useLive } from '@/data/live';
import { syncAll } from '@/data/sync';
import { useAppConfig } from '@/features/appConfig/appConfig';
import { myFoods, type MyFoodRow } from '@/features/foods/schema';
import { now } from '@/data/clock';
import { useDb } from '@/data/DbProvider';
import type { Slot } from '@/data/schema';
import { addFood, TooManyFoods } from '@/features/foods/logic';
import { FOOD_SERVING_STEP, foodItem, MAX_FOOD_SERVINGS, servingsText } from '@/features/foods/use';
import { groupThousands, logExactMeal, SLOT_LABEL, SLOTS } from '@/features/today/logic';
import { deviceTimeZone } from '@/setup/profile';
import { useProfile } from '@/state/profile';
import { useTheme } from '@/theme/ThemeProvider';
import { radii } from '@/theme/tokens';
import { body, caption, fonts, label, sectionLabel } from '@/theme/type';
import { Icon } from '@/ui/Icon';
import { ScreenHeader } from '@/ui/ScreenHeader';

import { BARCODE_COPY, ODBL_URL, OFF_URL } from './copy';
import { lookupBarcode, offProductUrl, type LookupResult, type PartialFood, type ScannedFood } from './lookup';
import { PackagePhotos } from './PackagePhotos';
import { setFoodPrefill } from '../prefill';
import { errorKind } from '@/features/meal/logSafe';

/** Route `/foods/barcode/[code]`: what a scanned barcode is, from Open Food Facts via our server. */
export function BarcodeResultScreen({ code }: { code: string }) {
  const { t } = useTheme();
  const router = useRouter();
  const packagePhoto = useAppConfig((c) => c.packagePhoto);
  const [result, setResult] = useState<LookupResult | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void lookupBarcode(code, controller.signal).then((r) => {
      if (controller.signal.aborted) return;
      setResult(r);
      AccessibilityInfo.announceForAccessibility(
        r.kind === 'found' ? `Found ${r.food.name}` : r.kind === 'partial' ? partialMessage(r.partial) : r.kind === 'mine' ? BARCODE_COPY.mine : messageOf(r.kind),
      );
    });
    return () => controller.abort();
  }, [code]);

  return (
    <View testID="barcode-result" style={{ flex: 1, backgroundColor: t.bg }}>
      <ScreenHeader title={BARCODE_COPY.title} back />
      {result == null ? (
        <View testID="barcode-reading" style={[styles.card, styles.reading, { backgroundColor: t.surface, margin: 16 }]}>
          <ActivityIndicator color={t.accent} />
          <Text style={[body, { color: t.text, flex: 1 }]}>{BARCODE_COPY.reading}</Text>
        </View>
      ) : result.kind === 'found' ? (
        <Found food={result.food} />
      ) : result.kind === 'mine' ? (
        <Mine documentId={result.documentId} code={code} />
      ) : result.kind === 'partial' ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={[styles.card, { backgroundColor: t.surface }]}>
            <Text accessibilityRole="header" style={[styles.name, { color: t.text }]}>
              {result.partial.name}
            </Text>
            <Text testID="barcode-message" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
              {partialMessage(result.partial)}
            </Text>
            <Button
              title={BARCODE_COPY.addTheRest}
              onPress={() => {
                const p = result.partial;
                setFoodPrefill({
                  name: p.name,
                  brand: p.brand ?? '',
                  servingSize: p.servingSize,
                  kcal: p.kcal != null ? String(p.kcal) : '',
                  protein: p.proteinG != null ? String(p.proteinG) : '',
                  source: 'label',
                  barcode: p.barcode,
                  dataSource: 'openfoodfacts',
                });
                router.replace('/foods/new' as Href);
              }}
            />
            <Button variant="secondary" title={BARCODE_COPY.readLabel} onPress={() => router.replace('/foods/new' as Href)} />
            <Button variant="plain" title={BARCODE_COPY.scanAgain} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          </View>
          <Attribution url={offProductUrl(result.partial.barcode)} />
        </ScrollView>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={[styles.card, { backgroundColor: t.surface }]}>
            <Text testID="barcode-message" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
              {result.kind === 'not_found' && packagePhoto ? BARCODE_COPY.notFoundPhotos : messageOf(result.kind)}
            </Text>
            {/* package-photos.md: after a miss, read the pack itself into a My food with this barcode */}
            {result.kind === 'not_found' && packagePhoto ? <PackagePhotos barcode={code} /> : null}
            <Button
              variant={result.kind === 'not_found' && packagePhoto ? 'secondary' : undefined}
              title={BARCODE_COPY.readLabel}
              onPress={() => router.replace('/foods/new' as Href)}
            />
            <Button variant="secondary" title={BARCODE_COPY.scanAgain} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
          </View>
          <Attribution />
        </ScrollView>
      )}
    </View>
  );
}

/** "Open Food Facts only has calories for this one. Add the rest?" (or protein). */
const partialMessage = (p: PartialFood) => (p.kcal != null ? BARCODE_COPY.onlyCalories : BARCODE_COPY.onlyProtein);

function messageOf(kind: Exclude<LookupResult['kind'], 'found' | 'partial' | 'mine'>): string {
  switch (kind) {
    case 'not_found':
      return BARCODE_COPY.notFound;
    case 'invalid':
      return BARCODE_COPY.invalid;
    case 'offline':
      return BARCODE_COPY.offline;
    case 'limited':
      return BARCODE_COPY.limited;
    case 'unavailable':
      return BARCODE_COPY.unavailable;
  }
}

/**
 * The user's own My food with this barcode (package-photos.md §3a), from this phone's synced copy.
 * Not here yet (saved on another device, not pulled): one sync, then a calm line, never a second
 * lookup or a new food.
 */
function Mine({ documentId }: { documentId: string; code: string }) {
  const { t } = useTheme();
  const db = useDb();
  // A deleted row (a tombstone here) counts as missing: it gets the sync and the calm line too (QA 2)
  const own = useLive(
    () => {
      const row = db.select().from(myFoods).where(eq(myFoods.documentId, documentId)).get();
      return row && !row.deletedAt ? row : null;
    },
    [db, documentId],
    ['my_foods'],
  );
  const [synced, setSynced] = useState(false);
  const asked = useRef(false);
  useEffect(() => {
    if (own || asked.current) return;
    asked.current = true;
    syncAll(db, apiFetch, { onForbidden: () => handleForbidden() })
      .catch((e: unknown) => console.warn('barcode: sync for an own food failed', errorKind(e)))
      .finally(() => setSynced(true));
  }, [own, db]);
  if (own) return <Found food={ownAsScanned(own)} own={own} />;
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <View style={[styles.card, { backgroundColor: t.surface }]}>
        {synced ? (
          <Text testID="barcode-mine-later" accessibilityLiveRegion="polite" style={[body, { color: t.text }]}>
            {BARCODE_COPY.mineLater}
          </Text>
        ) : (
          <View style={styles.reading}>
            <ActivityIndicator color={t.accent} />
            <Text style={[body, { color: t.text, flex: 1 }]}>{BARCODE_COPY.reading}</Text>
          </View>
        )}
      </View>
    </ScrollView>
  );
}

const ownAsScanned = (f: MyFoodRow): ScannedFood => ({
  barcode: '',
  name: f.name,
  brand: f.brand,
  servingSize: f.servingSize,
  kcalPerServing: f.kcalPerServing,
  proteinPerServing: f.proteinPerServing,
  nutrients: f.nutrients,
  complete: true,
  sourceUrl: '',
});

function Found({ food, own = null }: { food: ScannedFood; own?: MyFoodRow | null }) {
  const { t } = useTheme();
  const db = useDb();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const tz = useProfile((s) => s.profile?.timezone) ?? deviceTimeZone();
  const [servings, setServings] = useState(1);
  const [slot, setSlot] = useState<Slot>(() => defaultSlot(new Date(now()), tz));
  const [busy, setBusy] = useState<'log' | 'save' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const asFood = { documentId: own?.documentId ?? null, name: food.name, servingSize: food.servingSize, kcalPerServing: food.kcalPerServing, proteinPerServing: food.proteinPerServing, nutrients: food.nutrients, source: 'label' as const };
  const item = foodItem(asFood, servings);
  const leave = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const log = async () => {
    setBusy('log');
    setError(null);
    try {
      await logExactMeal(
        db,
        { description: food.name.slice(0, 500), items: [item], calories: item.calories, proteinG: item.proteinG, source: 'manual' },
        { slot, tz, at: now() },
      );
      AccessibilityInfo.announceForAccessibility(`Added ${food.name} to ${SLOT_LABEL[slot]}`);
      leave();
    } catch (e) {
      console.warn('barcode: could not log it', errorKind(e));
      setError(BARCODE_COPY.couldntLog);
      setBusy(null);
    }
  };

  const save = async () => {
    setBusy('save');
    setError(null);
    try {
      // The user's own copy (barcode-lookup.md §2): never touches the server's cache
      await addFood(db, {
        name: food.name,
        brand: food.brand,
        servingSize: food.servingSize,
        kcalPerServing: food.kcalPerServing,
        proteinPerServing: food.proteinPerServing,
        nutrients: food.nutrients,
        source: 'label',
        barcode: food.barcode,
        dataSource: 'openfoodfacts',
      });
      setSaved(true);
      AccessibilityInfo.announceForAccessibility(BARCODE_COPY.saved);
    } catch (e) {
      setError(e instanceof TooManyFoods ? BARCODE_COPY.tooManyFoods : BARCODE_COPY.couldntSave);
      if (!(e instanceof TooManyFoods)) console.warn('barcode: could not save the food', errorKind(e));
    }
    setBusy(null);
  };

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={styles.content}>
        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[styles.name, { color: t.text }]}>
            {food.name}
          </Text>
          {food.brand ? <Text style={[caption, { color: t.muted }]}>{food.brand}</Text> : null}
          <Text style={[caption, { color: t.muted }]}>{`A serving: ${food.servingSize} · ${groupThousands(food.kcalPerServing)} kcal · ${food.proteinPerServing} g protein`}</Text>
          {!food.complete ? (
            <View accessibilityLiveRegion="polite" style={styles.note}>
              <Icon name="info" size={18} color={t.text} />
              <Text testID="barcode-incomplete" style={[caption, { color: t.text, flex: 1 }]}>
                {BARCODE_COPY.incomplete}
              </Text>
            </View>
          ) : null}
        </View>

        <View style={[styles.card, { backgroundColor: t.surface }]}>
          <Text accessibilityRole="header" style={[sectionLabel, { color: t.muted }]}>
            {BARCODE_COPY.meal}
          </Text>
          <View accessibilityRole="radiogroup" accessibilityLabel={BARCODE_COPY.meal} style={styles.slots}>
            {SLOTS.map((s) => {
              const on = s === slot;
              return (
                <Pressable
                  key={s}
                  accessibilityRole="radio"
                  accessibilityLabel={SLOT_LABEL[s]}
                  accessibilityState={{ checked: on }}
                  onPress={() => setSlot(s)}
                  style={[styles.slot, { backgroundColor: on ? t.accent : t.surface2 }]}
                >
                  <Text numberOfLines={1} adjustsFontSizeToFit maxFontSizeMultiplier={1.3} style={[label, { fontFamily: fonts.body600, color: on ? t.onAccent : t.text }]}>
                    {SLOT_LABEL[s]}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {own ? null : <Attribution url={food.sourceUrl} />}
      </ScrollView>

      <View style={[styles.footer, { borderTopColor: t.border, paddingBottom: 12 + insets.bottom }]}>
        <View style={styles.stepperRow}>
          <Text style={[body, { color: t.text, flex: 1 }]}>{BARCODE_COPY.servings}</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={BARCODE_COPY.fewer}
            disabled={servings <= FOOD_SERVING_STEP}
            onPress={() => setServings((s) => Math.max(FOOD_SERVING_STEP, s - FOOD_SERVING_STEP))}
            style={styles.stepper}
          >
            <Icon name="remove" color={servings <= FOOD_SERVING_STEP ? t.muted : t.accent} />
          </Pressable>
          <Text testID="barcode-servings" style={[styles.count, { color: t.text }]}>
            {servingsText(servings)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={BARCODE_COPY.more}
            disabled={servings >= MAX_FOOD_SERVINGS}
            onPress={() => setServings((s) => Math.min(MAX_FOOD_SERVINGS, s + FOOD_SERVING_STEP))}
            style={styles.stepper}
          >
            <Icon name="add" color={servings >= MAX_FOOD_SERVINGS ? t.muted : t.accent} />
          </Pressable>
        </View>
        <Text testID="barcode-total" accessibilityLiveRegion="polite" style={[body, { color: t.text, fontFamily: fonts.body600 }]}>
          {`= ${groupThousands(item.calories)} kcal · ${item.proteinG} g protein`}
        </Text>
        {error ? (
          <Text accessibilityLiveRegion="polite" style={[caption, { color: t.text }]}>
            {error}
          </Text>
        ) : null}
        <Button title={BARCODE_COPY.logNow} busy={busy === 'log'} disabled={busy != null} onPress={() => void log()} />
        {/* Already one of the user's own foods: nothing to save */}
        {own ? null : (
          <Button
            variant="secondary"
            title={saved ? BARCODE_COPY.saved : BARCODE_COPY.saveFood}
            busy={busy === 'save'}
            disabled={busy != null || saved}
            onPress={() => void save()}
          />
        )}
      </View>
    </View>
  );
}

/** "Data from Open Food Facts (ODbL)", both linked (barcode-lookup.md §1). */
export function Attribution({ url }: { url?: string }) {
  const { t } = useTheme();
  return (
    <View testID="barcode-attribution" style={styles.attribution}>
      <Text style={[caption, { color: t.muted }]}>{BARCODE_COPY.dataFrom}</Text>
      <Pressable
        accessibilityRole="link"
        accessibilityLabel={url ? BARCODE_COPY.offLink : BARCODE_COPY.offSite}
        onPress={() => void Linking.openURL(url ?? OFF_URL)}
        style={styles.link}
      >
        <Text style={[caption, styles.linkText, { color: t.accent }]}>Open Food Facts</Text>
      </Pressable>
      <Pressable accessibilityRole="link" accessibilityLabel={BARCODE_COPY.odblLink} onPress={() => void Linking.openURL(ODBL_URL)} style={styles.link}>
        <Text style={[caption, styles.linkText, { color: t.accent }]}>(ODbL)</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 16, gap: 12, paddingBottom: 24 },
  card: { borderRadius: radii.lg, padding: 16, gap: 8 },
  reading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { fontFamily: fonts.body600, fontSize: 18, lineHeight: 24 },
  note: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  slots: { flexDirection: 'row', gap: 4 },
  slot: { flex: 1, minHeight: 48, borderRadius: radii.full, paddingHorizontal: 6, alignItems: 'center', justifyContent: 'center' },
  attribution: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 4, paddingHorizontal: 6 },
  link: { minHeight: 48, justifyContent: 'center' },
  linkText: { textDecorationLine: 'underline', fontFamily: fonts.body600 },
  footer: { paddingHorizontal: 16, paddingTop: 8, gap: 6, borderTopWidth: StyleSheet.hairlineWidth },
  stepperRow: { flexDirection: 'row', alignItems: 'center', gap: 4, minHeight: 48 },
  stepper: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  count: { width: 48, textAlign: 'center', fontFamily: fonts.numeral700, fontSize: 18, fontVariant: ['tabular-nums'] },
});
