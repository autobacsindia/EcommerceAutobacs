/** HR's screens about everyone, in one list (the HR tab shows the same one). */
import { HrGate } from '../../src/staff/Gate';
import { HrLinks } from '../../src/staff/HrLinks';
import { Screen } from '../../src/ui';

export default function HrTools() {
  return <HrGate><Screen edges={['bottom']}><HrLinks /></Screen></HrGate>;
}
