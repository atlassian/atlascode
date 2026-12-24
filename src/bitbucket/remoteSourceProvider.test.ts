import { emptySiteInfo, ProductBitbucket, ProductJira } from '../atlclients/authInfo';
import { Container } from '../container';
import { SitesAvailableUpdateEvent } from '../siteManager';
import { API as GitApi, RemoteSourceProvider } from '../typings/git';
import { registerBitbucketRemoteSources } from './remoteSourceProvider';

jest.mock('git-url-parse', () => ({ __esModule: true, default: jest.requireActual('git-url-parse') }));

jest.mock('../container', () => ({
    Container: {
        siteManager: { getSitesAvailable: jest.fn(), onDidSitesAvailableChange: jest.fn() },
        clientManager: { bbClient: jest.fn() },
    },
}));

it('exposes configured sites in the clone picker and looks up branches for the selected remote', async () => {
    const site = { ...emptySiteInfo, host: 'bb.example.com', isCloud: false };
    const unregister = jest.fn();
    const registerRemoteSourceProvider = jest.fn((_provider: RemoteSourceProvider) => ({ dispose: unregister }));
    const git = { registerRemoteSourceProvider } as unknown as GitApi;
    const repositories = {
        getCloneSources: jest.fn().mockResolvedValue([]),
        getBranches: jest.fn().mockResolvedValue(['feature/a']),
    };
    jest.mocked(Container.siteManager.getSitesAvailable).mockReturnValue([site]);
    jest.mocked(Container.clientManager.bbClient).mockResolvedValue({ repositories } as any);
    let updateSites!: (event: SitesAvailableUpdateEvent) => void;
    jest.mocked(Container.siteManager.onDidSitesAvailableChange).mockImplementation((handler) => {
        updateSites = handler;
        return { dispose: jest.fn() };
    });

    registerBitbucketRemoteSources(git);
    const [[provider]] = registerRemoteSourceProvider.mock.calls;
    expect(provider.name).toBe('Bitbucket');
    await provider.getRemoteSources('tools');
    expect(repositories.getCloneSources).toHaveBeenCalledWith('tools');
    await expect(provider.getBranches!('ssh://git@bb.example.com:7999/qa/tools.git')).resolves.toEqual(['feature/a']);
    expect(repositories.getBranches).toHaveBeenCalledWith({ details: site, ownerSlug: 'qa', repoSlug: 'tools' });

    updateSites({ product: ProductJira, sites: [] });
    expect(unregister).not.toHaveBeenCalled();
    updateSites({ product: ProductBitbucket, sites: [] });
    expect(unregister).toHaveBeenCalledTimes(1);
    expect(registerRemoteSourceProvider).toHaveBeenCalledTimes(1);
});
