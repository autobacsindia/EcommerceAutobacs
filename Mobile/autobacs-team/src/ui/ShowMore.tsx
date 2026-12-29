/** "Show more" under a list that has another page. Says so when that page could not load. */
import { errorMessage } from '../api';
import { colors } from '../theme';
import { Button, T } from './index';

export function ShowMore({ q }: { q: { hasNextPage: boolean; isFetchingNextPage: boolean; isFetchNextPageError?: boolean; error: unknown; fetchNextPage: () => unknown } }) {
  if (!q.hasNextPage) return null;
  return (
    <>
      {q.isFetchNextPageError ? <T kind="small" style={{ color: colors.bad }}>{errorMessage(q.error)}</T> : null}
      <Button label="Show more" onPress={() => void q.fetchNextPage()} loading={q.isFetchingNextPage} />
    </>
  );
}
