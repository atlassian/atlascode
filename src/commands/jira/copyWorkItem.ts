import { env } from 'vscode';

import type { AbstractBaseNode } from '../../views/nodes/abstractBaseNode';

export async function copyWorkItem(
    node: Pick<AbstractBaseNode, 'getTreeItem'> & { issue: { key: string; summary: string } },
) {
    const { resourceUri } = await node.getTreeItem();
    if (resourceUri) {
        await env.clipboard.writeText(`[${node.issue.key}](${resourceUri.toString()}) (${node.issue.summary})`);
    }
}
