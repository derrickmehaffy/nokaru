/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The API's origin for a hosted build, e.g. https://api.nokaru.app. Unset: relative /api through the Vite proxy. */
  readonly VITE_API_BASE?: string;
}

/** True only in local builds (no VITE_API_BASE): the Bearer token mode. Set by vite.config.ts `define`. */
declare const __NOKARU_TOKEN_AUTH__: boolean;
