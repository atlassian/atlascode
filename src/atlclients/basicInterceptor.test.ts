import { AxiosInstance } from 'axios';
import { expansionCastTo } from 'testsutil';
import { commands, window } from 'vscode';

import { Commands } from '../constants';
import { Logger } from '../logger';
import { AuthInfoState, DetailedSiteInfo, ProductJira } from './authInfo';
import { CredentialManager } from './authStore';
import { BasicInterceptor, isCredentialRejection } from './basicInterceptor';

jest.mock('vscode');
jest.mock('../logger');
jest.mock('../constants', () => ({
    Commands: {
        ShowJiraAuth: 'atlascode.showJiraAuth',
        ShowBitbucketAuth: 'atlascode.showBitbucketAuth',
    },
}));

const mockedWindow = jest.mocked(window);
const mockedCommands = jest.mocked(commands);
const mockedLogger = jest.mocked(Logger);

/** Builds an error shaped like the ones axios rejects with. */
function axiosError(status?: number, headers: Record<string, string> = {}, url?: string): any {
    const error: any = new Error(status ? `Request failed with status code ${status}` : 'Network Error');
    if (status) {
        error.response = { status, headers };
    }
    if (url) {
        error.config = { url };
    }
    return error;
}

/** Resolves with whatever the promise rejected with, so no rejection is left unhandled. */
async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
    try {
        await promise;
    } catch (reason) {
        return reason;
    }
    throw new Error('Expected the promise to reject');
}

describe('BasicInterceptor', () => {
    let mockSite: DetailedSiteInfo;
    let mockAuthStore: jest.Mocked<CredentialManager>;
    let mockAxiosInstance: jest.Mocked<AxiosInstance>;
    let mockRequestInterceptorUse: jest.Mock;
    let mockResponseInterceptorUse: jest.Mock;

    beforeEach(() => {
        jest.clearAllMocks();

        mockSite = expansionCastTo<DetailedSiteInfo>({
            id: 'test-site-id',
            host: 'test.atlassian.net',
            baseApiUrl: 'https://test.atlassian.net',
            baseLinkUrl: 'https://test.atlassian.net',
            product: ProductJira,
        });

        mockAuthStore = {
            getAuthInfo: jest.fn(),
            saveAuthInfo: jest.fn(),
            handleApiUnauthorized: jest.fn(),
        } as any;

        mockRequestInterceptorUse = jest.fn();
        mockResponseInterceptorUse = jest.fn();
        mockAxiosInstance = {
            interceptors: {
                request: {
                    use: mockRequestInterceptorUse,
                },
                response: {
                    use: mockResponseInterceptorUse,
                },
            },
        } as any;

        mockedWindow.showErrorMessage = jest.fn().mockResolvedValue(undefined);
    });

    describe('constructor', () => {
        it('should initialize with valid credentials state', () => {
            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            expect(interceptor).toBeDefined();
        });
    });

    describe('attachToAxios', () => {
        it('should mark credentials as invalid if authInfo state is Invalid', async () => {
            const invalidAuthInfo = expansionCastTo<any>({
                state: AuthInfoState.Invalid,
            });
            mockAuthStore.getAuthInfo.mockResolvedValue(invalidAuthInfo);

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            expect(mockedLogger.debug).toHaveBeenCalledWith('Credentials are already marked as invalid.');
            expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(
                `Credentials refused for ${mockSite.baseApiUrl}`,
                { modal: false },
                'Update Credentials',
            );
        });

        it('should not mark credentials as invalid if authInfo state is Valid', async () => {
            const validAuthInfo = expansionCastTo<any>({
                state: AuthInfoState.Valid,
            });
            mockAuthStore.getAuthInfo.mockResolvedValue(validAuthInfo);

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            expect(mockedLogger.debug).not.toHaveBeenCalledWith('Credentials are already marked as invalid.');
            expect(mockedWindow.showErrorMessage).not.toHaveBeenCalled();
        });
    });

    describe('error interceptor', () => {
        it('should call handleApiUnauthorized on 401', async () => {
            mockAuthStore.handleApiUnauthorized.mockResolvedValue({ isOAuth: false });

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            const errorInterceptor = mockResponseInterceptorUse.mock.calls[0][1];
            const error401 = { response: { status: 401 } };

            await expect(errorInterceptor(error401)).rejects.toBe(error401);

            expect(mockedLogger.debug).toHaveBeenCalledWith('Received 401 - marking credentials as invalid');
            expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(
                `Credentials refused for ${mockSite.baseApiUrl}`,
                { modal: false },
                'Update Credentials',
            );
            expect(mockAuthStore.handleApiUnauthorized).toHaveBeenCalledWith(mockSite);
        });

        it('should not invalidate credentials on a permission-only 403', async () => {
            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            const requestInterceptor = mockRequestInterceptorUse.mock.calls[0][0];
            const errorInterceptor = mockResponseInterceptorUse.mock.calls[0][1];
            const error403 = axiosError(403);

            expect(await rejectionOf(errorInterceptor(error403))).toBe(error403);

            expect(mockedLogger.debug).toHaveBeenCalledWith(
                'Received 403 without an authentication failure - not marking credentials as invalid',
            );
            expect(mockAuthStore.handleApiUnauthorized).not.toHaveBeenCalled();
            expect(mockedWindow.showErrorMessage).not.toHaveBeenCalled();

            // later requests on the same client still go through
            const config = { url: '/rest/api/2/issue/ABC-1' };
            expect(await requestInterceptor(config)).toBe(config);
        });

        it('should not invalidate credentials on repeated permission-only 403s', async () => {
            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            const errorInterceptor = mockResponseInterceptorUse.mock.calls[0][1];
            for (const key of ['WS-2', 'WS-5', 'WS-6']) {
                const error403 = axiosError(403, {}, `/rest/api/2/issue/${key}`);
                expect(await rejectionOf(errorInterceptor(error403))).toBe(error403);
            }

            expect(mockAuthStore.handleApiUnauthorized).not.toHaveBeenCalled();
        });

        it.each([
            ['x-authentication-denied-reason', 'CAPTCHA_CHALLENGE; login-url=https://test.atlassian.net/login.jsp'],
            ['x-seraph-loginreason', 'AUTHENTICATION_DENIED'],
            ['x-seraph-loginreason', 'AUTHENTICATED_FAILED'],
        ])('should call handleApiUnauthorized on 403 with %s: %s', async (header, value) => {
            mockAuthStore.handleApiUnauthorized.mockResolvedValue({ isOAuth: false });

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            const requestInterceptor = mockRequestInterceptorUse.mock.calls[0][0];
            const errorInterceptor = mockResponseInterceptorUse.mock.calls[0][1];
            const error403 = axiosError(403, { [header]: value });

            expect(await rejectionOf(errorInterceptor(error403))).toBe(error403);

            expect(mockedLogger.debug).toHaveBeenCalledWith('Received 403 - marking credentials as invalid');
            expect(mockAuthStore.handleApiUnauthorized).toHaveBeenCalledWith(mockSite);
            const blocked = await rejectionOf(requestInterceptor({}));
            expect((blocked as Error).message).toContain('Credentials are invalid');
        });

        it('should ignore errors without a 401 or 403 response', async () => {
            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            await interceptor.attachToAxios(mockAxiosInstance);

            const errorInterceptor = mockResponseInterceptorUse.mock.calls[0][1];
            for (const error of [axiosError(404), axiosError()]) {
                expect(await rejectionOf(errorInterceptor(error))).toBe(error);
            }

            expect(mockAuthStore.handleApiUnauthorized).not.toHaveBeenCalled();
            expect(mockedWindow.showErrorMessage).not.toHaveBeenCalled();
        });
    });

    describe('isCredentialRejection', () => {
        it('should read headers from an AxiosHeaders-style object', () => {
            const headers = {
                get: (name: string) => (name === 'x-seraph-loginreason' ? 'AUTHENTICATION_DENIED' : undefined),
            };
            expect(isCredentialRejection({ response: { status: 403, headers } })).toBe(true);
        });

        it('should treat a 403 with an unrelated login reason as a permission error', () => {
            expect(
                isCredentialRejection({ response: { status: 403, headers: { 'x-seraph-loginreason': 'OK' } } }),
            ).toBe(false);
        });
    });

    describe('showError', () => {
        it('should show error message and execute command when user clicks Update Credentials', async () => {
            mockedWindow.showErrorMessage.mockResolvedValue('Update Credentials' as any);
            mockedCommands.executeCommand.mockResolvedValue(undefined);

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            interceptor.showError();

            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(
                `Credentials refused for ${mockSite.baseApiUrl}`,
                { modal: false },
                'Update Credentials',
            );
            expect(mockedCommands.executeCommand).toHaveBeenCalledWith(Commands.ShowJiraAuth);
        });

        it('should show error message but not execute command when user dismisses', async () => {
            mockedWindow.showErrorMessage.mockResolvedValue(undefined);

            const interceptor = new BasicInterceptor(mockSite, mockAuthStore);
            interceptor.showError();

            await new Promise((resolve) => setTimeout(resolve, 0));

            expect(mockedWindow.showErrorMessage).toHaveBeenCalledWith(
                `Credentials refused for ${mockSite.baseApiUrl}`,
                { modal: false },
                'Update Credentials',
            );
            expect(mockedCommands.executeCommand).not.toHaveBeenCalled();
        });
    });
});
