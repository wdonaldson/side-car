import type { Meta, StoryObj } from '@storybook/react-vite';
import { createRef } from 'react';
import { PlaceNoteContext } from './app/PlaceNote.js';
import { ScreenHeader } from './app/ScreenHeader.js';
import { resolvePlace } from './app/route-resolver.js';
import './app/app.css';

const KEY = 'gh:github.com/acme/api#412';
const titleRef = createRef<HTMLHeadingElement>();

const noteOf = (status: 'closed' | 'unseen') => {
  const r = resolvePlace({ tab: 'queue', params: { view: 'stale', sel: KEY } }, status);
  if (r.kind !== 'redirect') throw new Error('expected a note');
  return { note: r.note, dismiss: () => undefined };
};

const meta = {
  title: 'Shell/PlaceNote',
  component: ScreenHeader,
  parameters: { docs: { description: { component: 'Why the app opened somewhere else than the link asked (F18 edge cases): the pull request closed meanwhile, or the user cannot see it. It sits under the screen title and is announced politely.' } } },
} satisfies Meta<typeof ScreenHeader>;
export default meta;
type Story = StoryObj<typeof meta>;

export const ClosedMeanwhile: Story = {
  args: { title: 'Full queue', titleRef },
  render: (args) => (
    <PlaceNoteContext.Provider value={noteOf('closed')}>
      <ScreenHeader {...args} />
    </PlaceNoteContext.Provider>
  ),
};

export const NotVisibleToTheUser: Story = {
  args: { title: 'Focus', titleRef },
  render: (args) => (
    <PlaceNoteContext.Provider value={noteOf('unseen')}>
      <ScreenHeader {...args} />
    </PlaceNoteContext.Provider>
  ),
};
