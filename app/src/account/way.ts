import { router, type Href } from 'expo-router';

/** After signing in, a fan goes back to the tab they came from. */

let last: Href = '/';

/** `name` is the file of the tab. */
export function visited(name: string) {
  if (name !== 'account' && name !== 'matches') last = name === 'index' ? '/' : (`/${name}` as Href);
}

/** Leaves the account screens at their first page, and opens the tab from before. */
export function goBack() {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(last);
}
