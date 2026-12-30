/** Start a project (a job). Who may, and who may pick another owner, is the server's answer on the Jobs list. */
import { router, useLocalSearchParams } from 'expo-router';
import { FeatureScreen } from '../../src/featureFlags';
import { ProjectForm } from '../../src/tasks/ProjectForm';
import { Screen } from '../../src/ui';

export default function NewJob() {
  const { pickOwner } = useLocalSearchParams<{ pickOwner?: string }>();
  return (
    <FeatureScreen feature="tasks" name="Tasks">
      <Screen>
        <ProjectForm canPickOwner={pickOwner === '1'} onCancel={() => router.back()} onDone={(p) => router.replace({ pathname: '/jobs/[id]', params: { id: p.id } })} />
      </Screen>
    </FeatureScreen>
  );
}
