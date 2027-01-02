/** Pick a city from the server's fixed list, never typed. `clearLabel` adds a "no city" choice. */
import { useState } from 'react';
import { View } from 'react-native';
import { Button, Field, T } from './index';
import { ChipRow, FilterChip } from './premium';
import { findCities } from '../lib/shipsFrom';
import { spacing } from '../theme';

export function CityPicker({ value, cities, onPick, clearLabel }: { value: string; cities: string[]; onPick: (c: string) => void; clearLabel?: string }) {
  const [open, setOpen] = useState(false);
  const [word, setWord] = useState('');
  if (!open) return <Button label={value || clearLabel || 'Choose city'} icon="location-outline" onPress={() => { setWord(''); setOpen(true); }} />;
  const found = findCities(cities, word);
  return (
    <View style={{ gap: spacing.sm }}>
      {/* The matches sit above the box: below it, the keyboard covers them. */}
      <ChipRow>
        {clearLabel ? <FilterChip label={clearLabel} on={!value} onPress={() => { onPick(''); setOpen(false); }} /> : null}
        {found.map((c) => <FilterChip key={c} label={c} on={c === value} onPress={() => { onPick(c); setOpen(false); }} />)}
      </ChipRow>
      {!found.length ? <T kind="caption">No such city in the list.</T> : null}
      <Field label="Find the city" value={word} onChangeText={setWord} autoCorrect={false} />
      <Button label="Close" variant="ghost" onPress={() => setOpen(false)} />
    </View>
  );
}
