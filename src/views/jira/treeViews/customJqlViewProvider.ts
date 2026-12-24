import axios from 'axios';
import {
    commands,
    ConfigurationChangeEvent,
    Disposable,
    EventEmitter,
    TreeDataProvider,
    TreeItem,
    TreeItemCollapsibleState,
    TreeViewVisibilityChangeEvent,
    window,
} from 'vscode';

import { viewScreenEvent } from '../../../analytics';
import { DetailedSiteInfo, ProductJira } from '../../../atlclients/authInfo';
import { CommandContext, setCommandContext } from '../../../commandContext';
import { configuration } from '../../../config/configuration';
import { JQLEntry } from '../../../config/model';
import { Commands } from '../../../constants';
import { Container } from '../../../container';
import { fetchMinimalIssue } from '../../../jira/fetchIssue';
import { SitesAvailableUpdateEvent } from '../../../siteManager';
import { RefreshTimer } from '../../RefreshTimer';
import { SearchJiraHelper } from '../searchJiraHelper';
import { createLabelItem, executeJqlQuery, JiraIssueNode, TreeViewIssue } from './utils';

const enum ViewStrings {
    ConfigureJqlMessage = 'Configure JQL entries in settings to view Jira issues',
    NoIssuesMessage = 'No issues match this query',
}

const CustomJQLViewProviderId = 'atlascode.views.jira.customJqlTreeView';

export class CustomJQLViewProvider extends Disposable implements TreeDataProvider<TreeItem> {
    private static readonly _treeItemConfigureJqlMessage = createLabelItem(ViewStrings.ConfigureJqlMessage, {
        command: Commands.ShowJiraIssueSettings,
        title: 'Configure Filters',
        arguments: ['ConfigureJQLNode'],
    });

    private _disposable: Disposable;
    private queryNodes = new Map<string, JiraIssueQueryNode>();

    private _onDidChangeTreeData = new EventEmitter<TreeItem | undefined | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    constructor() {
        super(() => this.dispose());

        const treeView = window.createTreeView(CustomJQLViewProviderId, { treeDataProvider: this });

        this._disposable = Disposable.from(
            Container.siteManager.onDidSitesAvailableChange(this.onSitesDidChange, this),
            new RefreshTimer('jira.explorer.enabled', 'jira.explorer.refreshInterval', () => this.refresh()),
            commands.registerCommand(Commands.RefreshCustomJqlExplorer, this.refresh, this),
            treeView.onDidExpandElement(({ element }) => {
                if (element instanceof JiraIssueQueryNode && element.refreshLinkedFilter()) {
                    this._onDidChangeTreeData.fire(element);
                }
            }),
            treeView.onDidChangeVisibility((e) => this.onDidChangeVisibility(e)),
            treeView,
        );

        const jqlEntries = Container.jqlManager.enabledJQLEntries();
        if (jqlEntries.length) {
            setCommandContext(CommandContext.CustomJQLExplorer, Container.config.jira.explorer.enabled);
        }

        Container.context.subscriptions.push(configuration.onDidChange(this.onConfigurationChanged, this));
        this._onDidChangeTreeData.fire();
    }

    private async onDidChangeVisibility(event: TreeViewVisibilityChangeEvent): Promise<void> {
        if (event.visible && Container.siteManager.productHasAtLeastOneSite(ProductJira)) {
            viewScreenEvent(CustomJQLViewProviderId, undefined, ProductJira).then((e) => {
                Container.analyticsClient.sendScreenEvent(e);
            });
        }
    }

    private onConfigurationChanged(e: ConfigurationChangeEvent) {
        if (
            configuration.changed(e, 'jira.jqlList') ||
            configuration.changed(e, 'jira.explorer') ||
            configuration.changed(e, 'jira.explorer.enabled')
        ) {
            const jqlEntries = Container.jqlManager.enabledJQLEntries();
            if (jqlEntries.length) {
                setCommandContext(CommandContext.CustomJQLExplorer, Container.config.jira.explorer.enabled);
            } else {
                setCommandContext(CommandContext.CustomJQLExplorer, false);
            }
            this.refresh();
        }
    }

    private async onSitesDidChange(e: SitesAvailableUpdateEvent) {
        if (e.product.key === ProductJira.key) {
            this.clearQueryNodes();
            this.refresh();
        }
    }

    public override dispose() {
        this.clearQueryNodes();
        this._disposable.dispose();
    }

    private clearQueryNodes() {
        this.queryNodes.clear();
        SearchJiraHelper.clearIssues(CustomJQLViewProviderId);
    }

    private updateSearchIndex = () => {
        const issues = Array.from(this.queryNodes.values()).flatMap((node) => node.searchableIssues);
        SearchJiraHelper.setIssues(issues, CustomJQLViewProviderId);
    };

    private refresh(delay?: number): Promise<void> {
        return new Promise<void>((resolve) =>
            setTimeout(() => {
                SearchJiraHelper.clearIssues(CustomJQLViewProviderId);
                this._onDidChangeTreeData.fire();
                resolve();
            }, delay || 1),
        );
    }

    public getTreeItem(element: TreeItem): TreeItem {
        return element;
    }

    public async getChildren(element?: TreeItem): Promise<TreeItem[]> {
        if (element instanceof JiraIssueQueryNode || element instanceof JiraIssueNode) {
            return await element.getChildren();
        } else if (!Container.siteManager.productHasAtLeastOneSite(ProductJira)) {
            this.clearQueryNodes();
            // Show viewsWelcome with login button if user is not authenticated
            return [];
        } else {
            SearchJiraHelper.clearIssues(CustomJQLViewProviderId);

            const entries = Container.jqlManager.enabledJQLEntries();
            const nodes = entries.map(
                (entry) => new JiraIssueQueryNode(entry, this.updateSearchIndex, this.queryNodes.get(entry.id)),
            );
            this.queryNodes = new Map(nodes.map((node) => [node.id!, node]));
            return nodes.length ? nodes : [CustomJQLViewProvider._treeItemConfigureJqlMessage];
        }
    }
}

class JiraIssueQueryNode extends TreeItem {
    private static readonly _treeItemNoIssuesMessage = createLabelItem(ViewStrings.NoIssuesMessage);

    public searchableIssues: TreeViewIssue[] = [];
    private children: Promise<TreeItem[]>;
    private loading = false;
    private lastLoaded?: TreeItem[];

    constructor(
        private jqlEntry: JQLEntry,
        private updateSearchIndex: () => void,
        previous?: JiraIssueQueryNode,
    ) {
        super(jqlEntry.name, TreeItemCollapsibleState.Collapsed);
        this.id = jqlEntry.id;
        if (
            jqlEntry.filterId &&
            previous?.jqlEntry.filterId === jqlEntry.filterId &&
            previous.jqlEntry.siteId === jqlEntry.siteId
        ) {
            this.lastLoaded = previous.lastLoaded;
        }
        this.children = this.loadChildren();
    }

    public refreshLinkedFilter(): boolean {
        if (!this.jqlEntry.filterId || this.loading) {
            return false;
        }
        this.children = this.loadChildren();
        return true;
    }

    private async loadChildren(): Promise<TreeItem[]> {
        this.loading = true;
        try {
            const matches = await executeJqlQuery(this.jqlEntry);
            const issues = Container.config.jira.explorer.nestSubtasks
                ? await this.constructIssueTree(matches)
                : matches;
            const items = issues.length
                ? issues.map((issue) => new JiraIssueNode(JiraIssueNode.NodeType.CustomJqlQueriesNode, issue))
                : [JiraIssueQueryNode._treeItemNoIssuesMessage];
            this.searchableIssues = matches;
            if (this.jqlEntry.filterId) {
                this.lastLoaded = items;
            }
            return items;
        } catch (error) {
            if (!this.jqlEntry.filterId) {
                throw error;
            }
            this.searchableIssues = [];
            if (axios.isAxiosError(error)) {
                const status = error.response?.status;
                if (status === 429 || (error.request && !error.response) || (status !== undefined && status >= 500)) {
                    const reason = status === 429 ? 'Jira rate limit reached.' : 'Jira is unreachable.';
                    if (this.lastLoaded) {
                        return [createLabelItem(`${reason} Showing last loaded results.`), ...this.lastLoaded];
                    }
                    const retry = status === 429 ? 'Try again later.' : 'Refresh to retry.';
                    return [createLabelItem(`${reason} ${retry}`)];
                }
            }
            this.lastLoaded = undefined;
            return [createLabelItem('Saved Jira filter unavailable. Check the filter and your access in Jira.')];
        } finally {
            this.loading = false;
            this.updateSearchIndex();
        }
    }

    public getChildren(): Promise<TreeItem[]> {
        return this.children;
    }

    private async constructIssueTree(jqlIssues: TreeViewIssue[]): Promise<TreeViewIssue[]> {
        const parentIssues = await this.fetchMissingAncestorIssues(jqlIssues);
        const jqlAndParents = [...jqlIssues, ...parentIssues];

        const rootIssues: TreeViewIssue[] = [];
        jqlAndParents.forEach((i) => {
            const parentKey = i.parentKey ?? i.epicLink;
            if (parentKey) {
                const parent = jqlAndParents.find((i2) => parentKey === i2.key);
                if (parent) {
                    parent.children.push(i);
                }
            } else {
                rootIssues.push(i);
            }
        });

        return [...rootIssues];
    }

    // Fetch any ancestors that might be missing from the set to ensure that a path can be drawn all
    // the way from a subtask up to the root issue, regardless of hierarchy depth.
    private async fetchMissingAncestorIssues(newIssues: TreeViewIssue[]): Promise<TreeViewIssue[]> {
        if (!newIssues.length) {
            return [];
        }
        const site = newIssues[0].siteDetails;

        // Iteratively fetch missing ancestors until the full hierarchy is resolved or the depth
        // cap is reached. A fixed 2-round approach fails for projects with hierarchies deeper than
        // subtask -> task -> epic (e.g. Sub-Initiative -> Epic -> Task -> Root).
        const fetched: TreeViewIssue[] = [];
        let allIssues = [...newIssues];
        for (let depth = 0; depth < 10; depth++) {
            const missingKeys = this.calculateMissingParentKeys(allIssues);
            if (!missingKeys.length) {
                break;
            }
            const batch = await this.fetchIssuesForKeys(site, missingKeys);
            fetched.push(...batch);
            allIssues = [...allIssues, ...batch];
        }

        return fetched;
    }

    private calculateMissingParentKeys(issues: TreeViewIssue[]): string[] {
        // On NextGen projects epics are considered parents to issues and parentKey points to them. On classic projects
        // issues parentKey doesn't point to its epic, but its epicLink does. In both cases parentKey points to the
        // parent task for subtasks. Since they're disjoint we can just take both and treat them the same.
        const parentKeys = issues.map((i) => i.parentKey).filter((x): x is string => !!x);
        const epicKeys = issues.map((i) => i.epicLink).filter((x) => !!x);
        const uniqueParentKeys = Array.from(new Set([...parentKeys, ...epicKeys]));
        return uniqueParentKeys.filter((k) => !issues.some((i) => i.key === k));
    }

    private async fetchIssuesForKeys(site: DetailedSiteInfo, keys: string[]): Promise<TreeViewIssue[]> {
        return await Promise.all(
            keys.map(async (issueKey) => {
                const parent = (await fetchMinimalIssue(issueKey, site)) as TreeViewIssue;
                parent.source = this.jqlEntry;
                parent.children = [];
                return parent;
            }),
        );
    }
}
