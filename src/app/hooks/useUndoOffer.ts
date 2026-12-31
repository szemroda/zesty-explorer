import { useMemo, useRef } from 'react';
import { toast } from 'sonner';
import type { CollectionNode } from '../../domain';

// Toasts with an action stay long enough to reach the button.
export const actionToastDuration = 8_000;

interface PendingUndo {
  readonly toastId: string | number;
  // The tree the action left behind; any other structure makes the undo stale.
  structure: string;
  // Undo brings back the whole view that another root replaced.
  readonly restoresView: boolean;
}

// A tree without its presentation. Tables save sorting and columns into the tree on their own, so
// a presentation change is not a change the user made to the tree.
function treeStructure(root: CollectionNode | undefined): string {
  const structure = ({ id, name, reference, relationship, children }: CollectionNode): unknown => ({
    id,
    name,
    reference,
    relationship,
    children: children.map(structure),
  });
  return JSON.stringify(root ? structure(root) : null);
}

export interface UndoOffer {
  /** Shows an undo toast that stays usable only until the tree changes again. */
  readonly offer: (
    title: string,
    description: string,
    nextTreeRoot: CollectionNode | undefined,
    undo: () => void,
    restoresView?: boolean,
  ) => void;
  /** An undo offer only makes sense until the user moves on to another change. */
  readonly withdraw: () => void;
  /** Withdraws an offer made for a tree of another structure. */
  readonly withdrawUnlessFor: (treeRoot: CollectionNode | undefined) => void;
  /**
   * Opening a root together with its related collections is one action, so the undo that brings
   * the replaced view back stays valid for the filled tree. False when there is no such undo.
   */
  readonly extendTo: (filledTree: CollectionNode) => boolean;
}

/** One undo at a time, offered in a toast after a change to the view or its tree. */
export function useUndoOffer(): UndoOffer {
  const pending = useRef<PendingUndo>(undefined);
  return useMemo(() => {
    const withdraw = () => {
      if (!pending.current) return;
      toast.dismiss(pending.current.toastId);
      pending.current = undefined;
    };
    return {
      offer: (title, description, nextTreeRoot, undo, restoresView = false) => {
        withdraw();
        const forget = (closed: { readonly id: string | number }) => {
          if (pending.current?.toastId === closed.id) pending.current = undefined;
        };
        const toastId = toast(title, {
          description,
          duration: actionToastDuration,
          onDismiss: forget,
          onAutoClose: forget,
          action: {
            label: 'Undo',
            onClick: () => {
              pending.current = undefined;
              undo();
            },
          },
        });
        pending.current = { toastId, structure: treeStructure(nextTreeRoot), restoresView };
      },
      withdraw,
      withdrawUnlessFor: (treeRoot) => {
        if (pending.current?.structure !== treeStructure(treeRoot)) withdraw();
      },
      extendTo: (filledTree) => {
        if (!pending.current?.restoresView) return false;
        pending.current.structure = treeStructure(filledTree);
        return true;
      },
    };
  }, []);
}
