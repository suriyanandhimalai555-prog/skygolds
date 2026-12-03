import { api } from "./client";

export interface PublicConfig {
  site_name: string;
  support_email: string;
  support_phone: string;
  maintenance_mode: boolean;
}

/** Unauthenticated app config (site name, support contact, maintenance flag). */
export function getPublicConfig(): Promise<PublicConfig> {
  return api.get<PublicConfig>("/public/config");
}
