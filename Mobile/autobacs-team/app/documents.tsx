/** My documents: the shared list (src/ui/DocumentList.tsx) for my own profile. */
import { useQueryClient } from '@tanstack/react-query';
import { useEmployee } from '../src/auth/session';
import { Screen } from '../src/ui';
import { DocumentList } from '../src/ui/DocumentList';
import { FeatureScreen } from '../src/featureFlags';

function DocumentsContent() {
  const employee = useEmployee();
  const qc = useQueryClient();
  return (
    <Screen edges={['bottom']} onRefresh={() => qc.refetchQueries({ queryKey: ['documents', employee.id] })}>
      <DocumentList employeeId={employee.id} emptyMessage="HR adds your offer letter and ID papers here." />
    </Screen>
  );
}

/** Feature switch "Documents" (Developer head, staff panel → Feature switches). */
export default function Documents() {
  return <FeatureScreen feature="documents" name="Documents"><DocumentsContent /></FeatureScreen>;
}
