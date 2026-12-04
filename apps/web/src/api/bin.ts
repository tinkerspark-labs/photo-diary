/** How long a deleted diary waits in the bin before it is removed for good (the server's BIN_DAYS). */
export const BIN_DAYS = 30;
const DAY = 86_400_000;

/** Plain words for how long ago a diary was deleted and how long it has left. */
export function binWording(deletedAt: string | null, now = new Date()): string {
  const at = deletedAt ? new Date(deletedAt).getTime() : NaN;
  if (Number.isNaN(at)) return '';
  const gone = Math.max(0, Math.floor((now.getTime() - at) / DAY));
  const left = Math.max(0, BIN_DAYS - gone);
  const when = gone === 0 ? 'today' : gone === 1 ? 'yesterday' : `${gone} days ago`;
  const rest =
    left === 0
      ? 'It will be removed soon.'
      : left === 1
        ? 'It can be brought back for 1 more day.'
        : `It can be brought back for ${left} more days.`;
  return `Deleted ${when}. ${rest}`;
}
