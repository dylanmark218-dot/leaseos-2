/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LEASEOS_SHELL?: string;
  readonly VITE_LEASEOS_PLATFORM?: string;
  readonly VITE_LEASEOS_API_ORIGIN?: string;
  readonly VITE_AGENTS_HUB_URL?: string;
  readonly VITE_AGENTS_HUB_TOKEN?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
