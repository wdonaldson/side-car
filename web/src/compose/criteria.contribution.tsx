import { CriteriaPanel, scopeFromAddress, scopeToAddress } from '../sections/criteria/index.js';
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
          scope={scopeFromAddress(place.params['scope'])}
          onCrit={(id) => place.setParams(id === undefined ? { scope: place.params['scope'] ?? 'global', stab: 'criteria' } : { scope: place.params['scope'] ?? 'global', stab: 'criteria', crit: id })}
          onScope={(next) => place.setParams({ scope: scopeToAddress(next), stab: 'criteria' })}
        />
      ),
    },
  ],
};
