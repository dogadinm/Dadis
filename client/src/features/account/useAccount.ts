import { useEffect, useSyncExternalStore } from "react";
import type { Account } from "./Account";

// Keeps the account open while the application is shown and returns its latest snapshot.
export function useAccount(account: Account) {
  const state = useSyncExternalStore(account.subscribe, account.getSnapshot);
  useEffect(() => {
    account.open();
    return () => account.close();
  }, [account]);
  return state;
}
