import { useCallback, useLayoutEffect, useRef } from "react";

/** Keep event handlers stable for memoized children while reading the latest committed state. */
export function useStableCallback<Args extends unknown[]>(handler: (...args: Args) => void): (...args: Args) => void;
export function useStableCallback<Args extends unknown[]>(handler?: (...args: Args) => void): ((...args: Args) => void) | undefined;
export function useStableCallback<Args extends unknown[]>(handler?: (...args: Args) => void) {
  const latest = useRef(handler);
  useLayoutEffect(() => {
    latest.current = handler;
  }, [handler]);
  const callback = useCallback((...args: Args) => latest.current?.(...args), []);
  return handler ? callback : undefined;
}
