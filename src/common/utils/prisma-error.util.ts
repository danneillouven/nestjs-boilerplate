import { safeError } from '../observability/operation-context';
import {
    BadRequestException,
    ConflictException,
    GatewayTimeoutException,
    HttpException,
    InternalServerErrorException,
    LoggerService,
    NotFoundException,
    ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

type PrismaLogger = Pick<LoggerService, 'error'>;

export interface PrismaErrorHandlerOptions {
    action?: string;
    logger?: PrismaLogger;
    knownErrorHandlers?: Partial<
        Record<
            string,
            (error: Prisma.PrismaClientKnownRequestError) => HttpException
        >
    >;
}

export function handlePrismaError(
    error: unknown,
    options: PrismaErrorHandlerOptions = {},
): never {
    throw translatePrismaError(error, options) ?? error;
}

/** Returns undefined for non-Prisma failures so their original behavior is preserved. */
export function translatePrismaError(
    error: unknown,
    options: PrismaErrorHandlerOptions = {},
): HttpException | undefined {
    const {
        action = 'DATABASE_OPERATION',
        logger,
        knownErrorHandlers,
    } = options;

    if (error instanceof HttpException) {
        return error;
    }

    if (error instanceof Prisma.PrismaClientKnownRequestError) {
        logger?.error(safeError(error));
        const customException = knownErrorHandlers?.[error.code]?.(error);
        if (customException) {
            return customException;
        }
        return mapKnownPrismaError(error);
    }

    if (error instanceof Prisma.PrismaClientValidationError) {
        logger?.error(safeError(error));
        return new BadRequestException('Invalid database query input.');
    }

    if (error instanceof Prisma.PrismaClientInitializationError) {
        logger?.error(safeError(error));
        return error.errorCode
            ? mapKnownPrismaError({ code: error.errorCode })
            : new ServiceUnavailableException(
                  'Database connection could not be initialized.',
              );
    }

    if (error instanceof Prisma.PrismaClientRustPanicError) {
        logger?.error(safeError(error));
        return new InternalServerErrorException(
            'Database engine encountered an unexpected error.',
        );
    }

    if (error instanceof Prisma.PrismaClientUnknownRequestError) {
        logger?.error(safeError(error));
        return new InternalServerErrorException(
            'Unexpected database error occurred.',
        );
    }

    return undefined;
}

function mapKnownPrismaError(error: { code: string }): HttpException {
    switch (error.code) {
        case 'P1000':
            return new ServiceUnavailableException(
                'Database authentication failed. Please contact support.',
            );
        case 'P1001':
        case 'P1003':
        case 'P1014':
            return new ServiceUnavailableException(
                'Database is currently unavailable. Please try again later.',
            );
        case 'P1002':
        case 'P1008':
            return new GatewayTimeoutException(
                'Database operation timed out. Please try again.',
            );
        case 'P1009':
        case 'P1010':
        case 'P1011':
        case 'P1012':
        case 'P1013':
        case 'P1015':
            return new ServiceUnavailableException(
                'Database configuration error. Please contact support.',
            );
        case 'P1016':
            return new InternalServerErrorException(
                'Database query could not be executed.',
            );
        case 'P1017':
            return new ServiceUnavailableException(
                'Database connection was interrupted. Please try again.',
            );
        case 'P2000':
            return new BadRequestException('An input value is too long.');
        case 'P2001':
            return new NotFoundException(
                'The requested record does not exist.',
            );
        case 'P2002':
            return new ConflictException(
                'A record with these details already exists.',
            );
        case 'P2003':
            return new BadRequestException(
                'A related record is missing or this record is still in use.',
            );
        case 'P2004':
            return new BadRequestException(
                'The requested change violates a data constraint.',
            );
        case 'P2005':
            return new BadRequestException('A stored value is invalid.');
        case 'P2006':
            return new BadRequestException('A provided value is invalid.');
        case 'P2007':
            return new BadRequestException('Data validation error.');
        case 'P2008':
            return new BadRequestException('Database query parsing failed.');
        case 'P2009':
            return new BadRequestException('Database query validation failed.');
        case 'P2010':
            return new InternalServerErrorException(
                'Database query could not be executed.',
            );
        case 'P2011':
            return new BadRequestException('A required value cannot be empty.');
        case 'P2012':
            return new BadRequestException('A required value is missing.');
        case 'P2013':
            return new BadRequestException('Missing required query argument.');
        case 'P2014':
            return new ConflictException(
                'The requested change would violate a required relation.',
            );
        case 'P2015':
            return new NotFoundException(
                'A related record could not be found.',
            );
        case 'P2016':
            return new BadRequestException('Query interpretation error.');
        case 'P2017':
            return new BadRequestException('The records are not connected.');
        case 'P2018':
            return new NotFoundException(
                'A required connected record was not found.',
            );
        case 'P2019':
            return new BadRequestException('Input error.');
        case 'P2020':
            return new BadRequestException(
                'Value out of range for the database type.',
            );
        case 'P2021':
            return new InternalServerErrorException(
                'Database configuration error. Please contact support.',
            );
        case 'P2022':
            return new InternalServerErrorException(
                'Database configuration error. Please contact support.',
            );
        case 'P2023':
            return new BadRequestException('Inconsistent column data.');
        case 'P2024':
            return new GatewayTimeoutException(
                'Timed out while waiting for a database connection.',
            );
        case 'P2025':
            return new NotFoundException(
                'A required record was not found for the requested operation.',
            );
        case 'P2026':
            return new BadRequestException(
                'The current database provider does not support this operation.',
            );
        case 'P2027':
            return new InternalServerErrorException(
                'Database query returned multiple errors.',
            );
        case 'P2028':
            return new InternalServerErrorException(
                'The operation could not be completed. Please try again.',
            );
        case 'P2029':
            return new BadRequestException('Query parameter limit exceeded.');
        case 'P2030':
            return new BadRequestException('Full-text index is missing.');
        case 'P2031':
            return new ServiceUnavailableException(
                'Database transactions are unavailable due to server configuration.',
            );
        case 'P2033':
            return new BadRequestException(
                'Number does not fit into a 64-bit signed integer.',
            );
        case 'P2034':
            return new ConflictException(
                'Another operation changed this data. Please try again.',
            );
        case 'P2035':
            return new InternalServerErrorException(
                'Database assertion violation.',
            );
        case 'P2036':
            return new ServiceUnavailableException(
                'External connector error while accessing the database.',
            );
        case 'P2037':
            return new ServiceUnavailableException(
                'Too many database connections are open.',
            );
        case 'P5011':
            return new HttpException(
                {
                    statusCode: 429,
                    message:
                        'Database service is busy. Please try again later.',
                    error: 'Too Many Requests',
                },
                429,
            );
        case 'P6002':
            return new ServiceUnavailableException(
                'Database service authentication failed. Please contact support.',
            );
        case 'P6001':
        case 'P6006':
        case 'P6010':
            return new ServiceUnavailableException(
                'Database service configuration error. Please contact support.',
            );
        case 'P6003':
        case 'P6008':
            return new ServiceUnavailableException(
                'Database service is temporarily unavailable. Please try again later.',
            );
        case 'P6004':
            return new GatewayTimeoutException(
                'Database query timed out. Please try again.',
            );
        case 'P6005':
            return new BadRequestException(
                'Invalid database transaction options.',
            );
        case 'P6009':
            return new BadRequestException(
                'The requested result is too large. Please narrow your request.',
            );
        case 'P6000':
        default:
            return new InternalServerErrorException(
                'Unexpected database error occurred. Please try again later.',
            );
    }
}
