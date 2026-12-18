import { Button, useToast } from '../../ui/kit';
import { PageHead } from '../../ui/parts';
import { Icon } from '../../ui/Icon';
import { API_BASE } from '../../data/api';
import { useAppConfig } from '../../data/store';
import { Section } from './common';

/**
 * Settings › Claude on the web: how to connect, and where to manage it. Connecting apps, what each
 * can see and change, turning sharing off and the access history are phone-only: a web session gets
 * 403 WEB_NOT_ALLOWED on every /api/me/connected-apps* route and on PUT /api/me/mcp-sharing
 * (docs/contracts/web-session.md §6), so the web never calls them.
 */
const MCP_PATH = '/api/fitness/mcp';

/**
 * The connector address (app/src/features/claudeAccess/connector.ts): `null` from the server means
 * the connector is off; an https address on the server's own host is used as sent; anything else
 * falls back to this server's built-in path.
 */
function connectorAddress(sent: unknown): { kind: 'url'; url: string } | { kind: 'off' } {
  const serverUrl = API_BASE || window.location.origin;
  const fallback = { kind: 'url' as const, url: `${serverUrl}${MCP_PATH}` };
  if (sent === null) return { kind: 'off' };
  if (typeof sent !== 'string' || !sent.trim() || sent.length > 512) return fallback;
  try {
    const u = new URL(sent.trim());
    const s = new URL(serverUrl);
    if (u.protocol !== 'https:' || u.username || u.password || u.host.toLowerCase() !== s.host.toLowerCase()) return fallback;
    return { kind: 'url', url: sent.trim() };
  } catch {
    return fallback;
  }
}

export function ClaudePage() {
  const cfg = useAppConfig();
  const connector = connectorAddress(cfg.connectorUrl);
  return (
    <>
      <PageHead title="Claude access" sub="What Claude can see and change in Nokaru." />
      <div className="set-grid">
        <Section title="Connect Claude">
          {connector.kind === 'url' ? (
            <>
              <p className="muted">To connect Claude, add Nokaru as a custom connector in Claude’s settings, with this address:</p>
              <ConnectorUrl url={connector.url} />
              <p className="muted t-caption">Connecting has no options. Claude starts able to read your data and can’t change anything until you allow it in the phone app.</p>
            </>
          ) : (
            <p className="set-off-line">
              <Icon name="off" size={18} /> The Claude connector isn’t available on this server yet
            </p>
          )}
          <a className="set-ext-link" href="https://github.com/derrickmehaffy/nokaru/blob/main/docs/mcp-connect.md" target="_blank" rel="noopener noreferrer">
            How to connect Claude
            <span className="sr-only"> (opens in a new tab)</span>
            <Icon name="chevron" size={16} />
          </a>
        </Section>
        <Section title="Done in the phone app" sub="Who can reach your data is set where your account’s security checks are: Settings › Claude access.">
          <ul className="set-phone-list">
            <li>
              <Icon name="phone" size={18} /> See and disconnect connected apps
            </li>
            <li>
              <Icon name="phone" size={18} /> Choose what Claude can see and change
            </li>
            <li>
              <Icon name="phone" size={18} /> Turn sharing off
            </li>
            <li>
              <Icon name="phone" size={18} /> Access history
            </li>
          </ul>
        </Section>
      </div>
    </>
  );
}

function ConnectorUrl({ url }: { url: string }) {
  const { toast } = useToast();
  return (
    <div className="set-url">
      <code className="set-break">{url}</code>
      <Button
        icon="copy"
        onClick={() =>
          // The clipboard API needs a secure context; on plain http it's missing, so say so.
          navigator.clipboard
            ? void navigator.clipboard.writeText(url).then(
                () => toast('Address copied'),
                () => toast('Couldn’t copy. Select the address instead.'),
              )
            : toast('Couldn’t copy. Select the address instead.')
        }
      >
        Copy
      </Button>
    </div>
  );
}
