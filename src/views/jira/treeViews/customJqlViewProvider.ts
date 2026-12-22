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
import { ProductJira } from '../../../atlclients/authInfo';
import { CommandContext, setCommandContext } from '../../../commandContext';
import { configuration } from '../../../config/configuration';
import { JQLEntry } from '../../../config/model';
import { Commands } from '../../../constants';
import { Container } from '../../../container';
import { SitesAvailableUpdateEvent } from '../../../siteManager';
import { RefreshTimer } from '../../RefreshTimer';
import { SearchJiraHelper } from '../searchJiraHelper';
import { buildIssueTree, createLabelItem, executeJqlQuery, JiraIssueNode } from './utils';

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

    private _onDidChangeTreeData = new EventEmitter<TreeItem | undefined | void>();
    readonly onDidChangeTreeData = this._onDidChangeTreeData.event;

    constructor() {
        super(() => this.dispose());

        const treeView = window.createTreeView(CustomJQLViewProviderId, { treeDataProvider: this });

        this._disposable = Disposable.from(
            Container.siteManager.onDidSitesAvailableChange(this.onSitesDidChange, this),
            new RefreshTimer('jira.explorer.enabled', 'jira.explorer.refreshInterval', () => this.refresh()),
            commands.registerCommand(Commands.RefreshCustomJqlExplorer, this.refresh, this),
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
            this.refresh();
        }
    }

    public override dispose() {
        this._disposable.dispose();
    }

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
            // Show viewsWelcome with login button if user is not authenticated
            return [];
        } else {
            SearchJiraHelper.clearIssues(CustomJQLViewProviderId);

            const jqlEntries = Container.jqlManager.enabledJQLEntries();
            return jqlEntries.length
                ? jqlEntries.map((jqlEntry) => new JiraIssueQueryNode(jqlEntry))
                : [CustomJQLViewProvider._treeItemConfigureJqlMessage];
        }
    }
}

class JiraIssueQueryNode extends TreeItem {
    private static readonly _treeItemNoIssuesMessage = createLabelItem(ViewStrings.NoIssuesMessage);

    private readonly children: Promise<TreeItem[]>;

    constructor(private jqlEntry: JQLEntry) {
        super(jqlEntry.name, TreeItemCollapsibleState.Collapsed);
        this.id = jqlEntry.id;

        this.children = (async () => {
            let issues = await executeJqlQuery(this.jqlEntry);
            if (!issues || !issues.length) {
                return [JiraIssueQueryNode._treeItemNoIssuesMessage];
            }

            // index only issues that are directly retrieved with the JQL queries, and not
            // the extra parent items retrieved to rebuild the issues hierarchy
            SearchJiraHelper.appendIssues(issues, CustomJQLViewProviderId);

            issues = Container.config.jira.explorer.nestSubtasks ? await buildIssueTree(issues, this.jqlEntry) : issues;

            return issues.map((issue) => new JiraIssueNode(JiraIssueNode.NodeType.CustomJqlQueriesNode, issue));
        })();
    }

    public getChildren(): Promise<TreeItem[]> {
        return this.children;
    }
}
