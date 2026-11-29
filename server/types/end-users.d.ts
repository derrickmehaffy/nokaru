/**
 * The entry points of the vendored end-users plugin that this project imports. The plugin's own
 * declarations are not built here (see src/plugins/end-users/VENDORED.md), so these name only what
 * config/plugins.ts uses, loosely typed.
 */
declare module '@strapi/plugin-end-users/auth' {
  export interface DefineAuthResult {
    readonly kind: 'end-users:auth';
    readonly options: Record<string, unknown>;
  }
  export function defineAuth(options: Record<string, unknown>): DefineAuthResult;
}

declare module '@strapi/plugin-end-users/auth/plugins' {
  type BetterAuthPlugin = { id: string } & Record<string, unknown>;
  export function emailOTP(options?: Record<string, unknown>): BetterAuthPlugin;
}
