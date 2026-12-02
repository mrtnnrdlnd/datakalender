import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Ett meddelande som kan visas tillfälligt. `flash(värde, ms)` visar det och tar bort det efter `ms`;
 * utan `ms` ligger det kvar. Ett nytt meddelande avbryter det förras timer, så att en gammal timer
 * inte släcker ett nyare meddelande i förtid. Timern rensas också när komponenten tas bort.
 */
export function useFlashMessage<T>(): [T | null, (value: T | null, clearAfterMs?: number) => void] {
  const [message, setMessage] = useState<T | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const flash = useCallback((value: T | null, clearAfterMs?: number) => {
    clearTimeout(timer.current);
    timer.current = undefined;
    setMessage(value);
    if (value !== null && clearAfterMs !== undefined) {
      timer.current = setTimeout(() => setMessage(null), clearAfterMs);
    }
  }, []);

  useEffect(() => () => clearTimeout(timer.current), []);

  return [message, flash];
}
