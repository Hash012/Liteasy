/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_LITEASY_LOCAL_ONLY?: string;
  readonly VITE_LITEASY_AUTOMATIC_THIN_READING_VISUALIZATION?: string;
  readonly VITE_LITEASY_PERSONAL_CLOUD_COLLECTION?: string;
  readonly VITE_FORUM_API_URL?: string;
  readonly VITE_LITEASY_CLOUD_URL?: string;
  readonly VITE_LITEASY_DEV_CLOUD_PORT?: string;
  readonly VITE_LITEASY_MODEL_PROVIDER?: string;
  readonly VITE_LITEASY_OPENAI_MODEL?: string;
}

declare module "*.jpg" {
  const src: string;
  export default src;
}
