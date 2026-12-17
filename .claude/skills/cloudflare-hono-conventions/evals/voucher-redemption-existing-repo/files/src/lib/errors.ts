import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class AppError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: ContentfulStatusCode,
  ) {
    super(message);
  }
}

export const unauthorized = () => new AppError('unauthorized', 'Authentication required', 401);
export const forbidden = () => new AppError('forbidden', 'Not allowed', 403);
export const notFound = (what: string) => new AppError('not_found', `${what} not found`, 404);
