import type { ReactNode } from 'react';
import { PlaceNoteContext } from '../PlaceNote.js';
import { usePlaceResolver } from '../usePlaceResolver.js';
import type { ShellExtension, ShellState } from './types.js';

function PlaceNoteProvider({ shell, children }: { shell: ShellState; children: ReactNode }) {
  const note = usePlaceResolver(shell.place, shell.go, shell.status);
  return <PlaceNoteContext.Provider value={note}>{children}</PlaceNoteContext.Provider>;
}

/** The note on a place that is gone (a pull request that closed, or one the user cannot see): the place is replaced and the note says why. */
export const placeNoteExt: ShellExtension = { order: 10, wrap: PlaceNoteProvider };
