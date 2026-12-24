import { env, Uri } from 'vscode';

import { copyWorkItem } from './copyWorkItem';

describe('Copy Work Item', () => {
    it.each(['https://team.atlassian.net/browse/APP-42', 'https://jira.example.com/jira/browse/APP-42'])(
        'copies the selected work item using its browse URL %s',
        async (url) => {
            await copyWorkItem({
                issue: { key: 'APP-42', summary: 'Show pending reviews' },
                getTreeItem: () => ({ resourceUri: Uri.parse(url) }),
            });

            expect(env.clipboard.writeText).toHaveBeenCalledWith(`[APP-42](${url}) (Show pending reviews)`);
        },
    );
});
