export class SessionExpiredError extends Error {
  constructor(message = 'session expired; run `npm run login` and continue') {
    super(message);
    this.name = 'SessionExpiredError';
  }
}
