import { CriteriaPanel } from '../sections/criteria/index.js';
import { browserLive } from '../sections/sync/index.js';
import type { WebContribution } from './context.js';

export const criteriaWeb: WebContribution = {
  settingsPanels: [
    {
      order: 50,
      render: (api, place) => (
        <CriteriaPanel
          api={api}
          live={browserLive}
          crit={place.params['crit']}
          onCrit={(id) => place.setParams(id === undefined ? { scope: 'global', stab: 'criteria' } : { scope: 'global', stab: 'criteria', crit: id })}
        />
      ),
    },
  ],
};
