/** Purpose: Build the HTTP application. Input: HTTP requests. Output: safe JSON responses. */
import express, {
  type ErrorRequestHandler,
  type Express,
  type Request,
  type Response,
} from 'express';
import { healthResponseSchema } from '@pumo/shared';
/** Return API health. @param _request Incoming request. @param response Outgoing response. @returns Nothing. */
function health(_request: Request, response: Response): void {
  response.json(healthResponseSchema.parse({ status: 'ok' }));
}
/** Handle an unexpected error safely. @param _error Internal error. @param _request Request. @param response Response. @param _next Next middleware. @returns Nothing. */
const handleError: ErrorRequestHandler = function handleError(
  _error,
  _request,
  response,
  _next,
): void {
  response.status(500).json({ error: 'Internal server error' });
};
/** Create an isolated application. @returns An Express application. */
export function createApp(): Express {
  const app = express();
  app.disable('x-powered-by');
  app.get('/health', health);
  app.use(handleError);
  return app;
}
