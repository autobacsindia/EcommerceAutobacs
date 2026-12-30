/**
 * Keeps an order at the top of this person's own lists (RV web's PinButton).
 * Nobody else's lists change. The server allows 5 pins and says so when a sixth
 * is tried. A pin moves an order in every list, so every order list is read again.
 */
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Ionicons } from '@expo/vector-icons';
import { errorMessage, ordersApi } from '../api';
import { colors } from '../theme';
import { showToast } from '../ui/toast';
import { Pressable } from '../ui/selectable';
import { WORK_QUEUE_KEY } from '../work/keys';

export function PinButton({ orderId, pinned }: { orderId: string; pinned: boolean }) {
  const qc = useQueryClient();
  const toggle = useMutation({
    meta: { haptic: true },
    mutationFn: () => ordersApi.setPinned(orderId, !pinned),
    onSuccess: () => Promise.all([qc.invalidateQueries({ queryKey: ['orders'] }), qc.invalidateQueries({ queryKey: WORK_QUEUE_KEY })]),
    onError: (e) => showToast({ text: errorMessage(e), tone: 'bad' }),
  });
  return (
    <Pressable
      onPress={() => toggle.mutate()}
      disabled={toggle.isPending}
      accessibilityRole="button"
      accessibilityState={{ selected: pinned, disabled: toggle.isPending }}
      accessibilityLabel={pinned ? 'Unpin this order' : 'Pin this order to the top of my list'}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: toggle.isPending ? 0.4 : 1 }}
    >
      <Ionicons name={pinned ? 'pin' : 'pin-outline'} size={19} color={pinned ? colors.green : colors.muted} />
    </Pressable>
  );
}
