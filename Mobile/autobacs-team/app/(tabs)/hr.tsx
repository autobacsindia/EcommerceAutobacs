/** The HR tab: all of HR, for an HR login and for an admin standing in. Nobody else has the tab. */
import { HrGate } from '../../src/staff/Gate';
import { HrLinks } from '../../src/staff/HrLinks';
import { Screen, T } from '../../src/ui';

export default function HrTab() {
  return (
    <HrGate>
      <Screen>
        <T kind="h1">HR</T>
        <HrLinks />
      </Screen>
    </HrGate>
  );
}
