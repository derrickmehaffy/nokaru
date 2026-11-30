import { connectorUrl } from '../../src/lib/connector-url';

describe('connectorUrl (app-config)', () => {
  it('production with an https public URL: its origin + /api/fitness/mcp', () => {
    expect(connectorUrl({ publicUrl: 'https://api.nokaru.app' }, 'production')).toBe('https://api.nokaru.app/api/fitness/mcp');
    expect(connectorUrl({ publicUrl: 'https://api.nokaru.app/some/path/' }, 'production')).toBe('https://api.nokaru.app/api/fitness/mcp');
  });
  it('production without an https public URL (the 503 state): null', () => {
    expect(connectorUrl({ publicUrl: '' }, 'production')).toBeNull();
    expect(connectorUrl({ publicUrl: 'http://api.nokaru.app' }, 'production')).toBeNull();
    expect(connectorUrl(undefined, 'production')).toBeNull();
  });
  it('outside production: the configured address (http is fine locally), or null with none', () => {
    expect(connectorUrl({ publicUrl: 'http://localhost:1337' }, 'development')).toBe('http://localhost:1337/api/fitness/mcp');
    expect(connectorUrl({ publicUrl: '' }, 'development')).toBeNull();
  });
});
