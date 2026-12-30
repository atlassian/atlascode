import { MinimalIssue } from '@atlassian-pi/jira-pi-common-models';
import { format } from 'date-fns';
import pSettle from 'p-settle';
import { JQLEntry, savedFilterClause } from 'src/config/model';
import { commands, window } from 'vscode';

import { DetailedSiteInfo, ProductJira } from '../../atlclients/authInfo';
import { showIssue } from '../../commands/jira/showIssue';
import { Container } from '../../container';
import { issuesForJQL } from '../../jira/issuesForJql';
import { Logger } from '../../logger';

type JQLSettleResult = { jqlName: string; issues: MinimalIssue<DetailedSiteInfo>[] };

export class NewIssueMonitor {
    private readonly _jqlFetcher: () => JQLEntry[];
    private _timestamp = new Date();

    constructor(jqlFetcher?: () => JQLEntry[]) {
        this._jqlFetcher = jqlFetcher || (() => Container.jqlManager.notifiableJQLEntries());
    }

    private addCreatedTimeToQuery(jqlQuery: string, ts: string): string {
        const orderByIndex = jqlQuery.toUpperCase().indexOf('ORDER BY');
        const orderBy = orderByIndex > -1 ? ` ${jqlQuery.slice(orderByIndex)}` : '';
        let clause = (orderByIndex > -1 ? jqlQuery.slice(0, orderByIndex) : jqlQuery).trim();

        // AND binds tighter than OR, so the filter would only apply to the last alternative
        if (/\bOR\b/i.test(clause)) {
            clause = `(${clause})`;
        }

        const createBits = `created > "${ts}"`;
        return `${clause ? `${clause} AND ${createBits}` : createBits}${orderBy}`;
    }

    async checkForNewIssues() {
        if (
            !Container.config.jira.explorer.monitorEnabled ||
            !Container.siteManager.productHasAtLeastOneSite(ProductJira)
        ) {
            return;
        }

        const ts = format(this._timestamp, 'yyyy-MM-dd HH:mm');
        try {
            const enabledJQLs = this._jqlFetcher();
            const jqlPromises: Promise<JQLSettleResult>[] = [];
            enabledJQLs.forEach((entry) => {
                jqlPromises.push(
                    (async () => {
                        const site = Container.siteManager.getSiteForId(ProductJira, entry.siteId);
                        if (site) {
                            const query = entry.filterId ? savedFilterClause(entry.filterId) : entry.query;
                            const issues = await issuesForJQL(this.addCreatedTimeToQuery(query, ts), site);
                            return { jqlName: entry.name, issues: issues };
                        }
                        return Promise.reject(`no site for id ${entry.siteId}`);
                    })(),
                );
            });

            const foundIssues: MinimalIssue<DetailedSiteInfo>[] = [];

            const jqlResults = await pSettle<JQLSettleResult>(jqlPromises);
            jqlResults.forEach((result) => {
                if (result.isFulfilled) {
                    const newIssues = result.value.issues.filter((issue) => issue.created! > this._timestamp);
                    if (newIssues.length > 0) {
                        newIssues.forEach((issue) => {
                            foundIssues.push(issue);
                            if (issue.created! > this._timestamp) {
                                this._timestamp = issue.created!;
                            }
                        });
                    }
                }
            });

            const notifyIssues = foundIssues.reduce(
                (result: MinimalIssue<DetailedSiteInfo>[], item: MinimalIssue<DetailedSiteInfo>) => {
                    if (!result.find((iss) => iss.key === item.key && iss.siteDetails.id === item.siteDetails.id)) {
                        return result.concat(item);
                    } else {
                        return result;
                    }
                },
                [],
            );

            this.showNotification(notifyIssues);
        } catch (e) {
            Logger.error(e, 'Error checking for new issues');
        }
    }

    private showNotification(newIssues: MinimalIssue<DetailedSiteInfo>[]) {
        if (newIssues.length === 0) {
            return;
        }

        const issueNames = newIssues.map((issue) => `[${issue.key}] "${issue.summary}"`);
        let message = '';
        if (newIssues.length === 1) {
            message = `${issueNames[0]} added to explorer`;
        } else if (newIssues.length <= 3) {
            message = `${issueNames.slice(0, -1).join(', ')} and ${issueNames.slice(-1)} added to explorer`;
        } else {
            message = `${issueNames.slice(0, 2).join(', ')} and ${
                newIssues.length - 2
            } other new issues added to explorer`;
        }

        const title = newIssues.length === 1 ? 'Open Issue' : 'View Atlassian Explorer';
        window.showInformationMessage(message, title).then((selection) => {
            if (selection) {
                if (newIssues.length === 1) {
                    showIssue(newIssues[0]);
                } else {
                    commands.executeCommand('workbench.view.extension.atlascode-drawer');
                }
            }
        });
    }
}
