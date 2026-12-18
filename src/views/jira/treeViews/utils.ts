import { isMinimalIssue, MinimalIssue } from '@atlassian-pi/jira-pi-common-models';
import { Command, TreeItem, TreeItemCollapsibleState, Uri } from 'vscode';

import { DetailedSiteInfo, ProductJira } from '../../../atlclients/authInfo';
import { JQLEntry } from '../../../config/model';
import { Commands } from '../../../constants';
import { Container } from '../../../container';
import { fetchMinimalIssue } from '../../../jira/fetchIssue';
import { issuesForJQL } from '../../../jira/issuesForJql';
import { Logger } from '../../../logger';
import { AbstractBaseNode } from '../../../views/nodes/abstractBaseNode';

export function createLabelItem(label: string, command?: Command): TreeItem {
    const item = new TreeItem(label);
    item.resourceUri = Uri.parse(label);
    item.command = command;
    return item;
}

export interface TreeViewIssue extends MinimalIssue<DetailedSiteInfo> {
    source: { id: string };
    children: TreeViewIssue[];
}

export function isExpectedAuthError(error: unknown): boolean {
    const message = error instanceof Error ? error.message : String(error);
    const normalizedMessage = message.toLowerCase();
    const expectedAuthErrorMessages = ['site previously failed authentication', 'please sign in again to continue'];

    return expectedAuthErrorMessages.some((expectedMessage) => normalizedMessage.includes(expectedMessage));
}

/** This function returns a Promise that never rejects. */
export async function executeJqlQuery(jqlEntry: JQLEntry): Promise<TreeViewIssue[]> {
    try {
        if (jqlEntry) {
            const trimmedQuery = jqlEntry.query.trim();
            const hasOperator = /(=|!=|<|>|<=|>=|~|!~|\b(IN|NOT\s+IN|IS|IS\s+NOT|AND|OR)\b)/i.test(trimmedQuery);
            if (!hasOperator) {
                Logger.warn(
                    'Skipping JQL query execution: query appears incomplete (no operators found)',
                    jqlEntry.siteId,
                    jqlEntry.id,
                    trimmedQuery,
                );
                return [];
            }

            const jqlSite = Container.siteManager.getSiteForId(ProductJira, jqlEntry.siteId);
            if (jqlSite) {
                const issues = (await issuesForJQL(jqlEntry.query, jqlSite)) as TreeViewIssue[];

                issues.forEach((i) => {
                    i.source = jqlEntry;
                    i.children = [];
                });

                return issues;
            }
        }
    } catch (e) {
        if (isExpectedAuthError(e)) {
            const message = e instanceof Error ? e.message : String(e);
            Logger.warn('Failed to execute default JQL query for site', jqlEntry.siteId, message);
        } else {
            Logger.error(e as Error, 'Failed to execute default JQL query for site', jqlEntry.siteId);
        }
    }

    return [];
}

// On team-managed (next-gen) projects epics are parents of issues and parentKey points to them. On company-managed
// (classic) projects an issue's parentKey doesn't point to its epic, but its epicLink does. In both cases parentKey
// points to the parent task for sub-tasks. Since they're disjoint we can just take both and treat them the same.
function parentKeyOf(issue: TreeViewIssue): string | undefined {
    return issue.parentKey || issue.epicLink || undefined;
}

function isSameIssue(issue: TreeViewIssue, key: string, siteId: string): boolean {
    return issue.key === key && issue.siteDetails.id === siteId;
}

async function fetchMissingParents(issues: TreeViewIssue[], parentSource: { id: string }): Promise<TreeViewIssue[]> {
    const missing = new Map<string, { key: string; site: DetailedSiteInfo }>();
    for (const issue of issues) {
        for (const key of [issue.parentKey, issue.epicLink]) {
            if (key && !issues.some((i) => isSameIssue(i, key, issue.siteDetails.id))) {
                missing.set(`${issue.siteDetails.id}/${key}`, { key, site: issue.siteDetails });
            }
        }
    }

    const fetched = await Promise.all(
        Array.from(missing.values()).map(async ({ key, site }): Promise<TreeViewIssue | undefined> => {
            try {
                const parent = await fetchMinimalIssue(key, site);
                return { ...parent, source: parentSource, children: [] };
            } catch (e) {
                Logger.warn('Failed to fetch parent issue', key, e instanceof Error ? e.message : String(e));
                return undefined;
            }
        }),
    );
    return fetched.filter((x): x is TreeViewIssue => !!x);
}

/**
 * Nests issues under their parents (sub-tasks under tasks, tasks under epics) and returns the top-level issues.
 * Parents and grandparents missing from `issues` are fetched, so that a path can be drawn from a sub-task to its
 * epic; they get `parentSource` as their source. An issue whose parent can't be fetched stays at the top level.
 * The issues passed in are not modified.
 */
export async function buildIssueTree(issues: TreeViewIssue[], parentSource: { id: string }): Promise<TreeViewIssue[]> {
    const copies: TreeViewIssue[] = issues.map((i) => ({ ...i, children: [] }));
    const parents = await fetchMissingParents(copies, parentSource);
    // If an issue is a sub-task, a second call is needed to get its parent's epic.
    const grandparents = await fetchMissingParents([...copies, ...parents], parentSource);
    const all = [...copies, ...parents, ...grandparents];

    const roots: TreeViewIssue[] = [];
    for (const issue of all) {
        const parentKey = parentKeyOf(issue);
        const parent = parentKey ? all.find((i) => isSameIssue(i, parentKey, issue.siteDetails.id)) : undefined;
        if (parent) {
            parent.children.push(issue);
        } else {
            roots.push(issue);
        }
    }
    return roots;
}

export function getJiraIssueUri(issue: MinimalIssue<DetailedSiteInfo>): Uri {
    return Uri.parse(`${issue.siteDetails.baseLinkUrl}/browse/${issue.key}`);
}

export const loginToJiraMessageNode = createLabelItem('Please login to Jira', {
    command: Commands.JiraLogin,
    title: 'Login to Jira',
});

export class JiraIssueNode extends TreeItem implements AbstractBaseNode {
    private children: JiraIssueNode[];

    constructor(
        nodeType: JiraIssueNode.NodeType,
        public issue: TreeViewIssue,
    ) {
        const collapsibleState = issue.children.length
            ? TreeItemCollapsibleState.Expanded
            : TreeItemCollapsibleState.None;
        super(issue.key, collapsibleState);

        // this id is constructed to ensure unique values for the same jira issue across multiple jql queries.
        // therefore, multiple jql entries must have a unique id for the same site.
        this.id = `${issue.key}_${issue.siteDetails.id}_${issue.source.id}`;

        const summary = isMinimalIssue(issue) && issue.isEpic ? issue.epicName : issue.summary;
        this.description = `${summary} | ${issue.status.name}`;
        this.command = { command: Commands.ShowIssue, title: 'Show Issue', arguments: [issue] };
        this.iconPath = Uri.parse(issue.issuetype.iconUrl);
        this.contextValue = nodeType;
        this.tooltip = `${issue.key} - ${issue.summary}\n\n${issue.priority.name}    |    ${issue.status.name}`;
        this.resourceUri = getJiraIssueUri(issue);
        this.children = issue.children.map((x) => new JiraIssueNode(nodeType, x));
    }

    getTreeItem(): Promise<TreeItem> | TreeItem {
        return this;
    }

    getChildren(): Promise<JiraIssueNode[]> {
        return Promise.resolve(this.children);
    }

    dispose(): void {}
}

export namespace JiraIssueNode {
    export enum NodeType {
        JiraAssignedIssuesNode = 'assignedJiraIssue',
        CustomJqlQueriesNode = 'jiraIssue',
        RelatedJiraIssueInBitbucketPR = 'relatedJiraIssueBB',
    }
}
