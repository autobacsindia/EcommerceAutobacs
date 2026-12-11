/** My documents: the shared list (src/ui/DocumentList.tsx) for my own profile. */
import { useQueryClient } from '@tanstack/react-query';
import { useEmployee } from '../src/auth/session';
import { Screen } from '../src/ui';
import { DocumentList } from '../src/ui/DocumentList';

export default function Documents() {
  const employee = useEmployee();
  const qc = useQueryClient();
  return (
    <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['documents', employee.id] })}>
      <DocumentList employeeId={employee.id} emptyMessage="HR adds your offer letter and ID papers here." />
    </Screen>
  );
}
