import { useEffect, useMemo, useSyncExternalStore } from "react";
import type { Account } from "./Account";

const noState = () => undefined;
const noSubscription = () => noState;

// The account on the given server with its latest snapshot. Some servers have no accounts.
export function useAccount(
  createAccount: ((server: string) => Account | undefined) | undefined,
  server: string,
) {
  const account = useMemo(() => createAccount?.(server), [createAccount, server]);
  const state = useSyncExternalStore(
    account?.subscribe ?? noSubscription,
    account?.getSnapshot ?? noState,
  );
  useEffect(() => {
    account?.open();
    return () => account?.close();
  }, [account]);
  return { account, state };
}
