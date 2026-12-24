import { useEffect, useSyncExternalStore } from "react";
import type { AppUpdate } from "./AppUpdate";

const noState = () => undefined;
const noSubscription = () => noState;

export function useUpdate(update: AppUpdate | undefined) {
  useEffect(() => {
    update?.open();
    return () => update?.close();
  }, [update]);
  return useSyncExternalStore(update?.subscribe ?? noSubscription, update?.getSnapshot ?? noState);
}
