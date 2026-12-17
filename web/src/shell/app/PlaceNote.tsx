import { createContext, useContext } from "react";
import { Button, Icon } from "../../ui/index.js";
import type { PlaceNote as Note } from "./route-resolver.js";

/** The note the shell is showing for the place the user was sent to (set by the shell, read by the screen header). */
export interface ShownNote {
  readonly note: Note;
  readonly dismiss: () => void;
}

export const PlaceNoteContext = createContext<ShownNote | null>(null);

/**
 * Says why the app opened somewhere else than the link asked: the pull request closed meanwhile, or the user cannot
 * see it. It sits under the screen's title, is announced politely, and goes away on Dismiss or on the next move.
 * Text only: the name in it comes from the address.
 */
export function PlaceNoteView() {
  const shown = useContext(PlaceNoteContext);
  if (shown === null) return null;
  return (
    <div className="ui-notice app-place-note" data-tone="warning" role="status">
      <Icon name="info" />
      <div className="ui-notice__text">
        <p className="ui-notice__title">{shown.note.title}</p>
        <p className="ui-notice__hint">{shown.note.hint}</p>
      </div>
      <Button onClick={shown.dismiss}>Dismiss</Button>
    </div>
  );
}
