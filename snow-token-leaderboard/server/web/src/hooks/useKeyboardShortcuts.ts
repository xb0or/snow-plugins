import { useEffect } from 'react';
import type { Range } from '../types';

interface ShortcutHandlers {
  onFocusSearch: () => void;
  onRangeChange: (range: Range) => void;
  onCycleTheme: () => void;
  onRefresh: () => void;
  onEscape: () => void;
}

const RANGE_KEYS: Record<string, Range> = {
  '1': 'today',
  '2': 'yesterday',
  '3': '7d',
  '4': '30d',
  '5': 'all'
};

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return target.isContentEditable;
}

export function useKeyboardShortcuts({
  onFocusSearch,
  onRangeChange,
  onCycleTheme,
  onRefresh,
  onEscape
}: ShortcutHandlers) {
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onEscape();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (isEditableTarget(event.target)) return;

      if (event.key === '/') {
        event.preventDefault();
        onFocusSearch();
        return;
      }

      const mappedRange = RANGE_KEYS[event.key];
      if (mappedRange) {
        onRangeChange(mappedRange);
        return;
      }

      const lower = event.key.toLowerCase();
      if (lower === 't') {
        onCycleTheme();
      } else if (lower === 'r') {
        onRefresh();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onCycleTheme, onEscape, onFocusSearch, onRangeChange, onRefresh]);
}
