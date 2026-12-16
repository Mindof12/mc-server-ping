import { InvalidAddressError } from './errors';

export interface ParsedAddress {
  host: string;
  /** The port from the input, or `undefined` when none was given. */
  port: number | undefined;
}

function parsePort(text: string, input: string): number {
  if (!/^\d{1,5}$/.test(text)) throw new InvalidAddressError(`Invalid port in "${input}"`);
  const port = Number(text);
  if (port < 1 || port > 65535) throw new InvalidAddressError(`Port out of range in "${input}"`);
  return port;
}

/**
 * Parse `host`, `host:port`, `[v6]`, `[v6]:port` or a bare IPv6 literal.
 * A bare IPv6 literal (two or more colons, no brackets) never carries a port.
 */
export function parseAddress(input: string): ParsedAddress {
  const text = input.trim();
  if (text === '') throw new InvalidAddressError('Address is empty');
  if (/\s/.test(text)) throw new InvalidAddressError(`Address contains whitespace: "${input}"`);

  if (text.startsWith('[')) {
    const end = text.indexOf(']');
    if (end === -1) throw new InvalidAddressError(`Missing closing bracket in "${input}"`);
    const host = text.slice(1, end);
    if (host === '' || !host.includes(':')) {
      throw new InvalidAddressError(`Bracketed host must be an IPv6 literal: "${input}"`);
    }
    const rest = text.slice(end + 1);
    if (rest === '') return { host, port: undefined };
    if (!rest.startsWith(':')) throw new InvalidAddressError(`Unexpected text after bracket in "${input}"`);
    return { host, port: parsePort(rest.slice(1), input) };
  }

  const colons = text.split(':').length - 1;
  if (colons === 0) return { host: text, port: undefined };
  if (colons > 1) return { host: text, port: undefined }; // bare IPv6
  const idx = text.indexOf(':');
  const host = text.slice(0, idx);
  if (host === '') throw new InvalidAddressError(`Host is empty in "${input}"`);
  return { host, port: parsePort(text.slice(idx + 1), input) };
}

/** Format a host and port back into a connectable string, bracketing IPv6. */
export function formatAddress(host: string, port: number): string {
  return host.includes(':') ? `[${host}]:${port}` : `${host}:${port}`;
}
