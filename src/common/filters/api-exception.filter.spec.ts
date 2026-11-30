import { Prisma } from '@prisma/client';
import type { ArgumentsHost } from '@nestjs/common';
import { ApiExceptionFilter, problem } from './api-exception.filter';
import { StructuredLogger } from '../observability/structured-logger';
function responseHost() {
    const response = {
        getHeader: jest.fn().mockReturnValue('request'),
        setHeader: jest.fn(),
        locals: {},
        status: jest.fn(),
        type: jest.fn(),
        send: jest.fn(),
    };
    response.status.mockReturnValue(response);
    response.type.mockReturnValue(response);
    return {
        response,
        host: {
            switchToHttp: () => ({
                getRequest: () => ({
                    method: 'POST',
                    path: '/safe',
                    url: '/safe',
                }),
                getResponse: () => response,
            }),
        } as ArgumentsHost,
    };
}
describe('central exception logging and translation', () => {
    it('preserves translated Prisma conflict statuses without leaking database errors', async () => {
        const { response, host } = responseHost();
        await new ApiExceptionFilter().catch(
            new Prisma.PrismaClientKnownRequestError('secret SQL password', {
                code: 'P2002',
                clientVersion: 'test',
            }),
            host,
        );
        expect(response.status).toHaveBeenCalledWith(409);
        expect(JSON.stringify(response.send.mock.calls)).not.toContain(
            'secret',
        );
    });
    it('logs an unexpected error once with correlation and safe stack locations', async () => {
        const log = jest
            .spyOn(StructuredLogger.prototype, 'error')
            .mockImplementation(() => {});
        try {
            const { response, host } = responseHost();
            await new ApiExceptionFilter().catch(
                new Error('private connection'),
                host,
            );
            expect(log).toHaveBeenCalledTimes(1);
            expect(log).toHaveBeenCalledWith(
                expect.objectContaining({
                    requestId: 'request',
                    event: 'http.error',
                }),
            );
            expect(JSON.stringify(log.mock.calls)).not.toContain(
                'private connection',
            );
            expect(response.status).toHaveBeenCalledWith(500);
        } finally {
            log.mockRestore();
        }
    });
    it('keeps expected business failures out of unexpected-error logs', async () => {
        const log = jest
            .spyOn(StructuredLogger.prototype, 'error')
            .mockImplementation(() => {});
        try {
            const { response, host } = responseHost();
            await new ApiExceptionFilter().catch(
                problem('invalid_credentials'),
                host,
            );
            expect(response.status).toHaveBeenCalledWith(401);
            expect(log).not.toHaveBeenCalled();
        } finally {
            log.mockRestore();
        }
    });
});
