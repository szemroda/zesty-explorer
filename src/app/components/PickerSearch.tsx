import { Link2, Search, X } from 'lucide-react';
import type { KeyboardEvent, RefObject } from 'react';
import type { UrlRefusal } from '../hooks/usePastedUrl';
import type { PickerList } from '../hooks/usePickerList';
import { looksLikeUrl } from '../pasted-url';
import { splitByTerms } from '../picker-list';
import { Button } from './ui/button';
import { Input } from './ui/input';
import { cn } from '../lib/utils';

interface PickerSearchProps {
  /** Names the field for assistive technology and doubles as its placeholder. */
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** The listbox the arrow keys move through. */
  readonly listId: string;
  readonly activeOptionId: string | undefined;
  readonly list: PickerList;
  readonly onMove: (offset: number) => void;
  readonly onEnter: () => void;
  /** Called when a URL is pasted, so a paste opens it without pressing Enter. */
  readonly onPasteUrl: (url: string) => void;
  /** The element that says what is wrong with a pasted URL, while something is. */
  readonly problemId: string | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly autoFocus?: boolean;
}

/**
 * The search field above a picker list. It owns the list's keyboard: arrows move the active
 * option and Enter chooses it, while focus stays in the field (the ARIA combobox pattern). Enter
 * first reveals an option scrolled out of sight, and Escape clears the search before it closes a
 * dialog around the picker.
 */
export function PickerSearch({
  label,
  value,
  onChange,
  listId,
  activeOptionId,
  list,
  onMove,
  onEnter,
  onPasteUrl,
  problemId,
  inputRef,
  autoFocus = false,
}: PickerSearchProps) {
  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    // Keys that end or steer an IME composition belong to it.
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'Escape') {
      if (!value) return;
      event.preventDefault();
      event.stopPropagation();
      onChange('');
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (!list.revealActive()) onEnter();
      return;
    }
    const down = event.key === 'ArrowDown' || event.key === 'PageDown';
    if (!down && event.key !== 'ArrowUp' && event.key !== 'PageUp') return;
    event.preventDefault();
    const distance = event.key.startsWith('Page') ? list.pageSize() : 1;
    onMove(down ? distance : -distance);
  };

  return (
    <div className="relative">
      <Search
        size={16}
        className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
        aria-hidden="true"
      />
      <Input
        ref={inputRef}
        role="combobox"
        aria-label={label}
        aria-expanded="true"
        aria-controls={listId}
        aria-activedescendant={activeOptionId}
        aria-autocomplete="list"
        aria-invalid={problemId ? true : undefined}
        aria-describedby={problemId}
        autoComplete="off"
        spellCheck={false}
        autoFocus={autoFocus}
        value={value}
        placeholder={label}
        className="h-10 pr-10 pl-9"
        onChange={(event) => onChange(event.target.value)}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text').trim();
          if (!looksLikeUrl(pasted)) return;
          // A URL replaces the search, whatever was typed before it.
          event.preventDefault();
          onChange(pasted);
          onPasteUrl(pasted);
        }}
        onKeyDown={onKeyDown}
      />
      {value ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label="Clear search"
          className="absolute top-1/2 right-1.5 -translate-y-1/2"
          onClick={() => {
            onChange('');
            inputRef.current?.focus();
          }}
        >
          <X size={14} aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

/** Text of an option with the searched words marked. */
export function MatchedText({
  text,
  terms,
}: {
  readonly text: string;
  readonly terms: readonly string[];
}) {
  return splitByTerms(text, terms).map((part, index) =>
    index % 2 === 0 ? (
      part
    ) : (
      <mark key={index} className="text-primary bg-transparent">
        {part}
      </mark>
    ),
  );
}

/** Rows that hold the place of a picker's options while they load. */
export function PickerSkeleton({
  label,
  rowClassName,
}: {
  readonly label: string;
  /** The height of the picker's own rows, so nothing moves once they load. */
  readonly rowClassName: string;
}) {
  return (
    <div role="status" aria-label={label}>
      {['w-40', 'w-28', 'w-48', 'w-32', 'w-44', 'w-24'].map((width) => (
        <div key={width} className={cn('grid content-center gap-2 px-3', rowClassName)}>
          <div className={cn('bg-muted h-3 animate-pulse rounded', width)} />
          <div className="bg-muted/60 h-2.5 w-52 animate-pulse rounded" />
        </div>
      ))}
    </div>
  );
}

/** The single option a picker list shows while its search holds a URL. */
export function PastedUrlOption({
  id,
  url,
  onChoose,
}: {
  readonly id: string;
  readonly url: string;
  readonly onChoose: () => void;
}) {
  return (
    <div
      id={id}
      role="option"
      aria-selected="true"
      tabIndex={-1}
      className="bg-accent m-1 flex cursor-pointer items-center gap-3 rounded-md px-3 py-2.5 text-sm"
      onClick={onChoose}
    >
      <Link2 size={16} className="text-muted-foreground shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        <span className="block font-medium">Open this Zesty URL</span>
        <span className="text-muted-foreground block truncate text-xs">{url.trim()}</span>
      </span>
    </div>
  );
}

/** What a pasted URL may name, and what is wrong with it; it sits below the list, not in it. */
export function PastedUrlHelp({
  problemId,
  refusal,
  description,
}: {
  readonly problemId: string;
  readonly refusal: UrlRefusal | undefined;
  readonly description: string;
}) {
  return (
    <div className="grid gap-2 px-4 py-2">
      <p className="text-muted-foreground text-xs">{description}</p>
      {refusal ? (
        <p key={refusal.attempt} id={problemId} className="text-destructive text-sm" role="alert">
          {refusal.problem}
        </p>
      ) : null}
    </div>
  );
}
