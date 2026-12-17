import { backTo as backLabel } from '@prdash/shared';
import type { ReactNode, Ref } from 'react';
import { Button } from '../../ui/index.js';
import { OpenInPlatform, type OpenInPlatformProps } from '../../ui/index.js';
import { PlaceNoteView } from './PlaceNote.js';

export interface ScreenHeaderProps {
  title: string;
  /** Takes focus when the user arrives here, so keyboard and screen-reader users start at the top of the new screen. */
  titleRef: Ref<HTMLHeadingElement>;
  /** The place "← Back" returns to; when given, the header shows the Back button (AC-F18-1.1). */
  backTo?: string | null;
  onBack?: () => void;
  /** The pull request's page on its platform. Always the right end of the header row, whatever the screen (UX-24). */
  openIn?: OpenInPlatformProps;
  /** More controls beside the title. */
  children?: ReactNode;
}

export function ScreenHeader({ title, titleRef, backTo, onBack, openIn, children }: ScreenHeaderProps) {
  return (
    <div className="app-screen__head">
      {onBack === undefined ? null : (
        <Button className="app-screen__back" icon="back" onClick={onBack}>
          {backLabel(backTo ?? 'Focus')}
        </Button>
      )}
      <h1 className="app-screen__title" tabIndex={-1} ref={titleRef}>
        {title}
      </h1>
      {children}
      {openIn === undefined ? null : (
        <span className="app-screen__open">
          <OpenInPlatform {...openIn} />
        </span>
      )}
      <PlaceNoteView />
    </div>
  );
}
