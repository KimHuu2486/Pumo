/** Purpose: Declare Vite compile-time environment flags for isolated Lab builds. */
/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_BASE_URL?: string;
  readonly VITE_BASE_PATH?: string;
  readonly VITE_LAB_MODE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
