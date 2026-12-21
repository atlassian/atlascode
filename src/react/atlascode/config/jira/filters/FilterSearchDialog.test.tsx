import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';

import { emptySiteInfo } from '../../../../../atlclients/authInfo';
import { FilterSearchDialog } from './FilterSearchDialog';

jest.mock('@atlassianlabs/guipi-jira-components', () => ({ SiteSelector: () => null }));
jest.mock('./FilterSearchResultsTable', () => ({
    FilterSearchResultsTable: ({ onSelected }: { onSelected: (filters: object[]) => void }) => (
        <button onClick={() => onSelected([{ id: '42', name: 'Team backlog', jql: 'project = NEW ORDER BY rank' }])}>
            Select Team backlog
        </button>
    ),
}));

describe('importing a saved Jira filter', () => {
    it.each([
        ['Link to Jira', 'Team backlog', 'filter = 42', '42'],
        ['Make a local copy', 'Team backlog (local copy)', 'project = NEW ORDER BY rank', undefined],
    ])('%s saves the selected filter on its original site', (action, name, query, filterId) => {
        const onSave = jest.fn();
        render(
            <FilterSearchDialog
                open
                sites={[{ ...emptySiteInfo, id: 'site-a' }]}
                onCancel={jest.fn()}
                onSave={onSave}
            />,
        );
        fireEvent.click(screen.getByRole('button', { name: 'Select Team backlog' }));
        fireEvent.click(screen.getByRole('button', { name: action! }));

        const [entry] = onSave.mock.calls[0][0];
        expect(entry).toMatchObject({ siteId: 'site-a', name, query, id: expect.any(String) });
        expect(entry.filterId).toBe(filterId);
    });
});
