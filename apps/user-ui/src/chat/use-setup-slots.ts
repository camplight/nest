// The Setup line's "Apps here" slots for a host (the active chat window and the passive ones): null while it shows no
// Setup line, so the thread keeps "Apps here" in its own place.
import {useMemo,useState} from 'react';
import type {ChatSetupSlots} from './header-slots';

export function useSetupSlots(hasSetup: boolean): ChatSetupSlots | null {
  const [apps, setApps] = useState<HTMLElement | null>(null);
  const [chip, setChip] = useState<HTMLElement | null>(null);
  return useMemo(() => hasSetup ? {apps, chip, setApps, setChip} : null, [hasSetup, apps, chip]);
}
