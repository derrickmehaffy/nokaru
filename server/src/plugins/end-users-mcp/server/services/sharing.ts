import type { Core } from '@strapi/strapi';

/** Where the app keeps the user's sharing consent (Nokaru: the profile's `mcpSharing`). */
export interface SharingProvider {
  isOn(userDocumentId: string): Promise<boolean>;
  turnOn(userDocumentId: string): Promise<void>;
}

/**
 * The separate "share my data with connected apps" consent (spec §14, plan D7). The app installs
 * a provider at bootstrap; without one, sharing counts as on (the consent screen alone decides).
 */
export default ({ strapi: _strapi }: { strapi: Core.Strapi }) => {
  let provider: SharingProvider | null = null;
  return {
    setProvider(p: SharingProvider) {
      provider = p;
    },
    async isOn(userDocumentId: string): Promise<boolean> {
      return provider ? provider.isOn(userDocumentId) : true;
    },
    async turnOn(userDocumentId: string): Promise<void> {
      if (provider) await provider.turnOn(userDocumentId);
    },
  };
};
