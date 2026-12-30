import { Uri, window } from 'vscode';

import { CheckoutHelper } from '../../bitbucket/interfaces';
import { Logger } from '../../logger';
import { BasicUriHandler } from './basicUriHandler';

/**
 * Use a deep link to open pull request
 *
 * Expected link:
 * `vscode://atlassian.atlascode/openPullRequest?q=...[&source=...]`
 *
 * Query params:
 * - `q`: the pull request URL
 * - `source`: (optional) the source of the deep link
 */
export class OpenPullRequestUriHandler extends BasicUriHandler {
    constructor(private bitbucketHelper: CheckoutHelper) {
        super('openPullRequest', (uri) => this.customHandle(uri));
    }

    private async customHandle(uri: Uri): Promise<void> {
        const query = new URLSearchParams(uri.query);
        const prUrl = decodeURIComponent(query.get('q') || '');
        if (!prUrl) {
            throw new Error(`Cannot parse pull request URL from: ${query}`);
        }

        const { repoUrl, prId } = this.parsePrUrl(prUrl);

        try {
            await this.bitbucketHelper.pullRequest(repoUrl, prId);
        } catch (e) {
            Logger.debug('error opening pull request:', e);
            window.showErrorMessage('Error opening pull request (check log for details)');
            throw e;
        }
    }

    private parsePrUrl(url: string): { repoUrl: string; prId: number } {
        // The ID can be followed by a slash, `/diff`, the title, a query or a fragment
        const match = url.match(/^(.*?)\/pull-requests\/(\d+)(?=$|[/?#])/);
        if (!match) {
            throw new Error(`Cannot parse repository's URL: ${url}`);
        }

        return { repoUrl: match[1], prId: parseInt(match[2], 10) };
    }
}
