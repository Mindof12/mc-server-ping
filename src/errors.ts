/** Machine-readable error codes used by every error this library throws. */
export type McPingErrorCode =
  | 'INVALID_ADDRESS'
  | 'INVALID_OPTION'
  | 'CONNECTION'
  | 'TIMEOUT'
  | 'ABORTED'
  | 'PROTOCOL'
  | 'PACKET_TOO_LARGE';

/** Base class of all errors thrown by mc-ping-kit. */
export class McPingError extends Error {
  readonly code: McPingErrorCode;

  constructor(code: McPingErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    if (options?.cause !== undefined) {
      (this as { cause?: unknown }).cause = options.cause;
    }
  }
}

/** The host or host:port string could not be parsed. */
export class InvalidAddressError extends McPingError {
  constructor(message: string) {
    super('INVALID_ADDRESS', message);
  }
}

/** An option had an unusable value (for example a negative timeout). */
export class InvalidOptionError extends McPingError {
  constructor(message: string) {
    super('INVALID_OPTION', message);
  }
}

/** The socket could not connect, errored, or closed before a full response arrived. */
export class ConnectionError extends McPingError {
  constructor(message: string, options?: { cause?: unknown }) {
    super('CONNECTION', message, options);
  }
}

/** The overall timeout elapsed. */
export class TimeoutError extends McPingError {
  readonly timeoutMs: number;

  constructor(timeoutMs: number) {
    super('TIMEOUT', `No complete response within ${timeoutMs} ms`);
    this.timeoutMs = timeoutMs;
  }
}

/** The caller's AbortSignal fired. */
export class AbortError extends McPingError {
  constructor(options?: { cause?: unknown }) {
    super('ABORTED', 'The ping was aborted', options);
  }
}

/** The server sent data that is not valid for the protocol. */
export class ProtocolError extends McPingError {
  constructor(message: string, code: 'PROTOCOL' | 'PACKET_TOO_LARGE' = 'PROTOCOL') {
    super(code, message);
  }
}
