import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import type { ViewFilter } from '../../domain';
import { searchPhrases } from '../../explorer-core';
import {
  conditionsFor,
  draftFromFilter,
  emptyDraft,
  filterFromDraft,
  isSearchField,
  parseScalar,
  type ConditionId,
  type DraftInput,
  type FilterDraft,
  type FilterField,
} from '../filter-fields';
import { useFieldProblem } from './useFieldProblem';

/** What the editor's value control needs from its draft: the values, focus targets, and Enter. */
export interface DraftValueProps {
  readonly draft: FilterDraft;
  /** The input whose value has a problem, if any. */
  readonly problemInput: DraftInput | undefined;
  readonly controlRef: (element: HTMLElement | null) => void;
  readonly upperRef: (element: HTMLElement | null) => void;
  readonly onChange: (patch: Partial<FilterDraft>) => void;
  readonly onKeyDown: (event: KeyboardEvent) => void;
}

/**
 * The condition and value the filter editor edits on `field`, checked on submit. `submit` passes
 * the filter to `onSubmit`, keeping the id of `filter` when it edits one, or undefined for an
 * emptied search. An editor that opens on a known field starts in its value control, its text
 * selected; a condition without a value starts on the submit button, so Enter applies it.
 */
export function useFilterDraft(
  field: FilterField | undefined,
  filter: ViewFilter | undefined,
  onSubmit: (filter: ViewFilter | undefined) => void,
) {
  const [draft, setDraft] = useState(() => (filter ? draftFromFilter(filter) : emptyDraft(field)));
  const valueControl = useRef<HTMLElement | null>(null);
  const upperControl = useRef<HTMLElement | null>(null);
  const submitButton = useRef<HTMLButtonElement>(null);
  const problem = useFieldProblem<DraftInput>({ value: valueControl, upper: upperControl });
  const focusValue = useRef(field !== undefined);
  const conditions = field
    ? conditionsFor(field.field, filter && draftFromFilter(filter).condition)
    : [];

  useEffect(() => {
    if (!focusValue.current) return;
    focusValue.current = false;
    const control = valueControl.current ?? submitButton.current;
    control?.focus();
    if (control instanceof HTMLInputElement) control.select();
  }, [field, draft.condition]);

  function update(patch: Partial<FilterDraft>) {
    setDraft((current) => ({ ...current, ...patch }));
    problem.clear();
  }

  function submit() {
    if (!field) return;
    if (isSearchField(field.field) && searchPhrases(draft.value).length === 0) {
      onSubmit(undefined);
      return;
    }
    const result = filterFromDraft(draft, field, filter?.id ?? crypto.randomUUID());
    if (!result.ok) {
      problem.report(result.input, result.problem);
      return;
    }
    onSubmit(result.filter);
  }

  const valueProps: DraftValueProps = {
    draft,
    problemInput: problem.field,
    controlRef: (element) => {
      valueControl.current = element;
    },
    upperRef: (element) => {
      upperControl.current = element;
    },
    onChange: update,
    onKeyDown: (event) => {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      submit();
    },
  };

  return {
    draft,
    conditions,
    condition: conditions.find((candidate) => candidate.id === draft.condition),
    message: problem.field ? problem.messageFor(problem.field) : undefined,
    valueProps,
    submitButton,
    submit,
    /** Sets the condition and moves focus to its value control, or else to the submit button. */
    chooseCondition: (next: ConditionId) => {
      focusValue.current = true;
      update({ condition: next });
    },
    /**
     * Starts the draft over for `next`, which the caller makes the new `field`, or with the value
     * of the filter that `next` edits. The typed value and the condition stay when `next` can
     * take them.
     */
    changeField: (next: FilterField, edited?: ViewFilter) => {
      focusValue.current = true;
      const offered = conditionsFor(next.field);
      const kept = field && offered.find((candidate) => candidate.id === draft.condition);
      const condition = kept ?? offered[0];
      const keepsValue = condition !== undefined && parseScalar(draft.value, condition.input).ok;
      setDraft({
        ...(edited ? draftFromFilter(edited) : emptyDraft(next)),
        ...(kept ? { condition: kept.id } : {}),
        ...(keepsValue && !edited ? { value: draft.value } : {}),
      });
      problem.clear();
    },
  };
}
