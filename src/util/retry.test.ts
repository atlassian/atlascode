import { Logger } from '../logger';
import { categorizeNetworkError, retryWithBackoff } from './retry';

jest.mock('../logger');

describe('retryWithBackoff', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });
    it('should succeed on first attempt if no error', async () => {
        const mockOperation = jest.fn().mockResolvedValue('success');

        const result = await retryWithBackoff(mockOperation, { maxAttempts: 3 });

        expect(result).toBe('success');
        expect(mockOperation).toHaveBeenCalledTimes(1);
    });

    it('should retry on network errors and eventually succeed', async () => {
        const mockOperation = jest
            .fn()
            .mockRejectedValueOnce(new Error('ETIMEDOUT'))
            .mockRejectedValueOnce(new Error('ENOTFOUND'))
            .mockResolvedValue('success');

        const result = await retryWithBackoff(mockOperation, {
            maxAttempts: 3,
            initialDelayMs: 10,
        });

        expect(result).toBe('success');
        expect(mockOperation).toHaveBeenCalledTimes(3);
    });

    it('should throw after max attempts if all fail', async () => {
        const mockError = new Error('ENOTFOUND api.bitbucket.org');
        const mockOperation = jest.fn().mockRejectedValue(mockError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
            }),
        ).rejects.toThrow();

        expect(mockOperation).toHaveBeenCalledTimes(3);
    });

    it('should not retry non-retryable errors (e.g. 401 auth)', async () => {
        const authError = { response: { status: 401 }, message: 'Unauthorized' };
        const mockOperation = jest.fn().mockRejectedValue(authError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
            }),
        ).rejects.toEqual(authError);

        expect(mockOperation).toHaveBeenCalledTimes(1);
    });

    it('should not log errors when retries are exhausted (caller responsible)', async () => {
        const mockError = new Error('ENOTFOUND api.bitbucket.org');
        const mockOperation = jest.fn().mockRejectedValue(mockError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
            }),
        ).rejects.toThrow();

        // Verify Logger.error was NOT called - caller is responsible for logging
        expect(Logger.error).not.toHaveBeenCalled();
        expect(mockOperation).toHaveBeenCalledTimes(3);
    });

    it('should not log errors for non-retryable errors (caller responsible)', async () => {
        const authError = { response: { status: 401 }, message: 'Unauthorized' };
        const mockOperation = jest.fn().mockRejectedValue(authError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
            }),
        ).rejects.toEqual(authError);

        // Verify Logger.error was NOT called - caller is responsible for logging
        expect(Logger.error).not.toHaveBeenCalled();
        expect(mockOperation).toHaveBeenCalledTimes(1);
    });

    it('should retry errors whose HTTP status is in retryableStatusCodes', async () => {
        const rateLimitError = {
            response: { status: 429, headers: {} },
            message: 'Request failed with status code 429',
        };
        const mockOperation = jest.fn().mockRejectedValueOnce(rateLimitError).mockResolvedValue('success');

        const result = await retryWithBackoff(mockOperation, {
            maxAttempts: 3,
            initialDelayMs: 10,
            retryableStatusCodes: [429],
        });

        expect(result).toBe('success');
        expect(mockOperation).toHaveBeenCalledTimes(2);
    });

    it('should not retry any errors when retryableErrors is empty', async () => {
        const timeoutError = { code: 'ECONNABORTED', message: 'timeout of 30000ms exceeded' };
        const mockOperation = jest.fn().mockRejectedValue(timeoutError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
                retryableErrors: [],
                retryableStatusCodes: [429],
            }),
        ).rejects.toEqual(timeoutError);

        expect(mockOperation).toHaveBeenCalledTimes(1);
    });

    it('should not retry HTTP statuses that are not in retryableStatusCodes', async () => {
        const serverError = { response: { status: 500 }, message: 'Request failed with status code 500' };
        const mockOperation = jest.fn().mockRejectedValue(serverError);

        await expect(
            retryWithBackoff(mockOperation, {
                maxAttempts: 3,
                initialDelayMs: 10,
                retryableStatusCodes: [429],
            }),
        ).rejects.toEqual(serverError);

        expect(mockOperation).toHaveBeenCalledTimes(1);
    });

    describe('Retry-After header', () => {
        beforeEach(() => {
            jest.useFakeTimers();
        });

        afterEach(() => {
            jest.useRealTimers();
        });

        const rateLimitErrorWithRetryAfter = (retryAfter: string) => ({
            response: { status: 429, headers: { 'retry-after': retryAfter } },
            message: 'Request failed with status code 429',
        });

        it('should wait for the Retry-After delay in seconds before retrying', async () => {
            const mockOperation = jest
                .fn()
                .mockRejectedValueOnce(rateLimitErrorWithRetryAfter('3'))
                .mockResolvedValue('success');

            const result = retryWithBackoff(mockOperation, {
                initialDelayMs: 10,
                retryableStatusCodes: [429],
            });

            await jest.advanceTimersByTimeAsync(2999);
            expect(mockOperation).toHaveBeenCalledTimes(1);

            await jest.advanceTimersByTimeAsync(1);
            await expect(result).resolves.toBe('success');
            expect(mockOperation).toHaveBeenCalledTimes(2);
        });

        it('should wait until a Retry-After HTTP date before retrying', async () => {
            const retryAt = new Date(Date.now() + 5000).toUTCString();
            const mockOperation = jest
                .fn()
                .mockRejectedValueOnce(rateLimitErrorWithRetryAfter(retryAt))
                .mockResolvedValue('success');

            const result = retryWithBackoff(mockOperation, {
                initialDelayMs: 10,
                retryableStatusCodes: [429],
            });

            await jest.advanceTimersByTimeAsync(3999);
            expect(mockOperation).toHaveBeenCalledTimes(1);

            await jest.advanceTimersByTimeAsync(1001);
            await expect(result).resolves.toBe('success');
            expect(mockOperation).toHaveBeenCalledTimes(2);
        });

        it('should cap the Retry-After delay at maxDelayMs', async () => {
            const mockOperation = jest
                .fn()
                .mockRejectedValueOnce(rateLimitErrorWithRetryAfter('120'))
                .mockResolvedValue('success');

            const result = retryWithBackoff(mockOperation, {
                initialDelayMs: 10,
                maxDelayMs: 5000,
                retryableStatusCodes: [429],
            });

            await jest.advanceTimersByTimeAsync(5000);
            await expect(result).resolves.toBe('success');
            expect(mockOperation).toHaveBeenCalledTimes(2);
        });
    });
});

describe('categorizeNetworkError', () => {
    it('should categorize DNS errors', () => {
        const error = { code: 'ENOTFOUND', message: 'getaddrinfo ENOTFOUND api.bitbucket.org' };
        const result = categorizeNetworkError(error);

        expect(result.category).toBe('dns');
        expect(result.message).toContain('DNS resolution failed');
    });

    it('should categorize timeout errors', () => {
        const error = { code: 'ETIMEDOUT', message: 'timeout of 30000ms exceeded' };
        const result = categorizeNetworkError(error);

        expect(result.category).toBe('timeout');
        expect(result.message).toContain('Request timeout');
    });

    it('should categorize auth errors', () => {
        const error = { response: { status: 401 }, message: 'Unauthorized' };
        const result = categorizeNetworkError(error);

        expect(result.category).toBe('auth');
        expect(result.message).toContain('Authentication error');
    });

    it('should categorize network errors', () => {
        const error = { code: 'ECONNRESET', message: 'Connection reset by peer' };
        const result = categorizeNetworkError(error);

        expect(result.category).toBe('network');
        expect(result.message).toContain('Network error');
    });
});
