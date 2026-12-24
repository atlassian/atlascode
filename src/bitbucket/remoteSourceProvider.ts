import { Disposable } from 'vscode';

import { DetailedSiteInfo, ProductBitbucket } from '../atlclients/authInfo';
import { Container } from '../container';
import { API as GitApi, RemoteSourceProvider } from '../typings/git';
import { parseGitUrl } from './bbUtils';

export function registerBitbucketRemoteSources(git: GitApi): Disposable {
    let registrations: Disposable[] = [];
    const registerSites = (sites: DetailedSiteInfo[]) => {
        registrations.forEach((registration) => registration.dispose());
        registrations = sites.map((site) => {
            const provider: RemoteSourceProvider = {
                name: sites.length === 1 ? 'Bitbucket' : `Bitbucket (${site.host})`,
                icon: 'repo',
                supportsQuery: true,
                async getRemoteSources(query) {
                    const client = await Container.clientManager.bbClient(site);
                    return client.repositories.getCloneSources(query);
                },
                async getBranches(url) {
                    const { owner, name } = parseGitUrl(url);
                    const client = await Container.clientManager.bbClient(site);
                    return client.repositories.getBranches({ details: site, ownerSlug: owner, repoSlug: name });
                },
            };
            return git.registerRemoteSourceProvider(provider);
        });
    };

    registerSites(Container.siteManager.getSitesAvailable(ProductBitbucket));
    const listener = Container.siteManager.onDidSitesAvailableChange(({ product, sites }) => {
        if (product.key === ProductBitbucket.key) {
            registerSites(sites);
        }
    });
    return Disposable.from(listener, {
        dispose: () => registrations.forEach((registration) => registration.dispose()),
    });
}
