/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Public base URL of the FastAPI backend, e.g. https://shop.example.com (no trailing slash, no /api). */
  readonly VITE_API_URL?: string
}

interface ImportMeta {
  readonly env: ImportMetaEnv
}
