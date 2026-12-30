import { useState, useEffect } from 'react';

/**
 * Hook to safely detect if component is mounted to prevent hydration errors
 *
 * Also used to hold a form's submit button until the page's code is running. Before that
 * the browser sends the form itself, and a plain form puts every field in the address:
 * /login?email=…&password=… (seen live, 2026-12-30). Such a form also says method="post",
 * so nothing typed can reach the address even if it is sent early.
 * @returns boolean indicating if component is mounted
 */
export default function useIsMounted() {
  const [isMounted, setIsMounted] = useState(false);

  useEffect(() => {
    setIsMounted(true);
  }, []);

  return isMounted;
}