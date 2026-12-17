/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** The API's origin for a hosted build, e.g. https://api.nokaru.app. Unset: relative /api through the Vite proxy. */
  readonly VITE_API_BASE?: string;
}
