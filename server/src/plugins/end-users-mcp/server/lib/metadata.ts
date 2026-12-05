import { CONNECTOR_PATHS, PLUGIN_PATH, allScopes, endpoints, resourceNameOf, resourceOf, type McpConnector, type McpPluginConfig } from '../config';

/** RFC 9728 protected-resource metadata for a connector's MCP endpoint (the main one by default). */
export function protectedResourceMetadata(config: McpPluginConfig, requestOrigin?: string, connector: McpConnector = 'main') {
  const { issuer } = endpoints(config, requestOrigin);
  return {
    resource: resourceOf(config, connector, requestOrigin),
    authorization_servers: [issuer],
    scopes_supported: allScopes(config),
    bearer_methods_supported: ['header'],
    resource_name: resourceNameOf(config, connector),
  };
}

/**
 * RFC 8414 authorization-server metadata. Public clients only (`none`), PKCE S256, client ID
 * metadata documents first with registration as the fallback, and `iss` on every redirect.
 * `offline_access` is listed here only (not in the PRM), so Claude asks for a refresh token.
 */
export function authorizationServerMetadata(config: McpPluginConfig, requestOrigin?: string) {
  const { issuer } = endpoints(config, requestOrigin);
  const base = `${issuer}${PLUGIN_PATH}`;
  return {
    issuer,
    authorization_endpoint: `${base}/authorize`,
    token_endpoint: `${base}/token`,
    registration_endpoint: `${base}/register`,
    revocation_endpoint: `${base}/revoke`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    revocation_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...allScopes(config), 'offline_access'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };
}

/** The `WWW-Authenticate` challenge that sends a client to the metadata (RFC 9728 §5.1). */
export function bearerChallenge(config: McpPluginConfig, requestOrigin: string | undefined, error?: 'invalid_token' | 'insufficient_scope', connector: McpConnector = 'main') {
  const { issuer } = endpoints(config, requestOrigin);
  const parts = [`resource_metadata="${issuer}/.well-known/oauth-protected-resource${CONNECTOR_PATHS[connector]}"`, `scope="${allScopes(config).join(' ')}"`];
  if (error) parts.push(`error="${error}"`);
  return `Bearer ${parts.join(', ')}`;
}
