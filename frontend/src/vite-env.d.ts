/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_API_URL: string;
  readonly VITE_SOCKET_URL: string;
  readonly VITE_MACHINE_BRIDGE_ENABLED?: string;
  readonly VITE_MACHINE_BRIDGE_URL?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare module 'figma:asset/*' {
  const src: string;
  export default src;
}
