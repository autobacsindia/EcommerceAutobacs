/**
 * Post a lesson (RV web: /team/lessons/new) — a team head or the admin (the
 * server's `postTo` in lesson meta; it refuses anyone else).
 *   POST /staff/lessons { title, body, topic, audience, ownerId }
 * After saving, the lesson's own page opens: that is where files are added.
 * Nothing shows as posted until the server has answered with the lesson.
 */
import { router } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { learnApi } from '../../src/api';
import { LessonForm } from '../../src/learn/LessonForm';
import { EMPTY_LESSON, newLessonBody, type LessonDraft } from '../../src/lib/learn';
import { LESSONS_KEY, lessonKey } from '../../src/work/keys';
import { Screen } from '../../src/ui';
import { FeatureScreen } from '../../src/featureFlags';

function NewLessonContent() {
  const qc = useQueryClient();
  const create = useMutation({
    meta: { haptic: true },
    mutationFn: (d: LessonDraft) => learnApi.createLesson(newLessonBody(d)),
    onSuccess: (lesson) => {
      qc.setQueryData(lessonKey(lesson.id), lesson);
      void qc.invalidateQueries({ queryKey: [...LESSONS_KEY, 'list'] });
      router.replace(`/lessons/${lesson.id}`);
    },
  });
  return (
    <Screen>
      <LessonForm initial={EMPTY_LESSON} canManage editing={false} submitLabel="Save and add files"
        busy={create.isPending} error={create.error} onSubmit={(d) => create.mutate(d)} onCancel={() => router.back()} />
    </Screen>
  );
}

/** Feature switch "Training" (Developer head, staff panel → Feature switches). */
export default function NewLesson() {
  return <FeatureScreen feature="training" name="Training"><NewLessonContent /></FeatureScreen>;
}
