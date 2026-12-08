// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { parseCommand } from './main.js';

describe('parseCommand', () => {
  it.each([
    [[], { kind: 'serve', port: 5173, open: true }],
    [['--port', '8080', '--no-open'], { kind: 'serve', port: 8080, open: false }],
    // Help and version skip port validation.
    [['--help', '--port', 'x'], { kind: 'help' }],
    [['--version', '--port', 'x'], { kind: 'version' }],
  ])('reads %j', (args, command) => {
    expect(parseCommand(args)).toEqual(command);
  });

  it.each(['0', '65536', '80.5', 'abc', '-1'])('rejects port %s', (port) => {
    expect(() => parseCommand([`--port=${port}`])).toThrow(`Invalid port "${port}"`);
  });

  it('rejects unknown options with a pointer to --help', () => {
    expect(() => parseCommand(['--host'])).toThrow('Run zestyx --help for usage.');
  });
});
