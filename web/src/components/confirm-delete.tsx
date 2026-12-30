"use client";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogFooter,
  AlertDialogHeader,
} from "@kanzo-tech/ui";

/**
 * A list's delete, asked first: open while `target` is set, it says what goes (`title`, and
 * `description` of the target), and deletes only on *Delete*. Every resource list deletes through it,
 * so no row goes on one click.
 */
export function ConfirmDelete<T>({
  target,
  title,
  description,
  onDelete,
  onClose,
}: {
  target: T | null;
  title: string;
  description: (target: T) => string;
  onDelete: (target: T) => void;
  onClose: () => void;
}) {
  return (
    <AlertDialog onOpenChange={(d) => !d.open && onClose()} open={target !== null}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader description={target === null ? "" : description(target)} title={title} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={() => target !== null && onDelete(target)} variant="destructive">
            Delete
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
