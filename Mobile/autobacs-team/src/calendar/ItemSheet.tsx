/**
 * A holiday, an absence, a home day, the salary date, a sales item or a task: read here. HR and admin change holidays,
 * company home days and the salary date; a sales event can be marked done.
 */
import { Modal, ScrollView, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canSeeStaff } from '../lib/staff';
import { useCapabilities } from '../auth/capabilities';
import { formatDay } from '../lib/dates';
import { colors, radius, spacing } from '../theme';
import { Button, T } from '../ui';
import { SalesEvent } from './SalesEvent';
import { lookOf, whenText, type HrItem, type SalesItem } from './model';
import { Tile } from './ui';
import { Pressable } from '../ui/selectable';

function hint(i: HrItem | SalesItem): string {
  if (i.kind === 'task') return 'Open RV Workspace or the staff panel to work on this task.';
  if (i.kind === 'event') return 'To change the date or delete it, open the sales calendar in the staff panel.';
  if (i.kind !== 'hr') return 'Open the sales calendar in the staff panel to change this.';
  if (i.category === 'holiday') return [i.optional ? 'Optional holiday: staff may take it, the office stays open.' : '', i.sites?.length ? 'Only for some work sites.' : ''].filter(Boolean).join(' ');
  if (i.category === 'salary') return !i.can.edit ? '' : i.chosen ? `Set by HR for this month. The usual date is ${formatDay(i.usual ?? i.day)}.` : i.usual && i.usual !== i.day ? `The usual date, ${formatDay(i.usual)}, is a Sunday or a holiday, so this is the working day before.` : '';
  if (i.everyone) return ['A normal working day for everyone, from home. Clock in from home as usual.', i.sites?.length ? 'Only for some work sites.' : ''].filter(Boolean).join(' ');
  return i.mine ? 'To cancel it, open the Leave tab.' : '';
}

export function ItemSheet({ item, onClose }: { item: HrItem | SalesItem | null; onClose: () => void }) {
  const insets = useSafeAreaInsets();
  const hr = canSeeStaff(useCapabilities());
  if (!item) return null;
  const look = lookOf(item);
  const editable = item.kind === 'hr' && item.can.edit && item.category !== 'leave' && (item.category !== 'home' || !!item.everyone);
  const change = () => { onClose(); router.push({ pathname: '/calendar/hr', params: { item: JSON.stringify(item) } } as unknown as Href); };
  const text = hint(item);
  const person = hr && item.kind === 'hr' ? item.employeeId : undefined;
  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={{ flex: 1, backgroundColor: 'rgba(15,17,17,0.35)' }} onPress={onClose} accessibilityLabel="Close" />
      <View style={{ backgroundColor: colors.card, maxHeight: '70%', borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, paddingBottom: insets.bottom + spacing.lg }}>
        <ScrollView contentContainerStyle={{ padding: spacing.lg, gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}><Tile main={look.main} icon={look.icon} size={28} /><T kind="label">{look.one}</T></View>
          <T kind="h2">{item.title}</T>
          <T>{item.kind === 'hr' && item.half ? `${formatDay(item.day)}, half day` : whenText(item)}</T>
          {item.kind !== 'hr' && item.customerName ? <T>{item.customerName}</T> : null}
          {item.kind !== 'hr' && item.people?.length ? <T kind="small">{item.people.map((p) => p.name).join(', ')}</T> : null}
          {item.kind === 'event' ? <SalesEvent key={item.id} id={item.id} /> : null}
          {text ? <T kind="small">{text}</T> : null}
          {editable ? <Button label={item.category === 'salary' ? 'Change this month' : 'Change or remove'} variant="primary" onPress={change} /> : null}
          {person ? <Button label={`Open ${item.kind === 'hr' && item.person ? `${item.person}’s` : 'their'} staff page`} icon="person-outline" onPress={() => { onClose(); router.push(`/staff/${person}` as Href); }} /> : null}
          <Button label="Close" onPress={onClose} />
        </ScrollView>
      </View>
    </Modal>
  );
}
