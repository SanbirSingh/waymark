// Errors that carry an HTTP status. Thrown by services, turned into JSON by the app error handler.
export type HttpStatus = 400 | 404 | 409 | 413 | 415 | 500;

export class HttpError extends Error {
  readonly status: HttpStatus;

  constructor(status: HttpStatus, message: string) {
    super(message);
    this.status = status;
  }
}
