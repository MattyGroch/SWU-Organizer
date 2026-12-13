/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Stamped into the Docker image by CI: the release tag, or main-<commit>. Unset in dev. */
  readonly VITE_APP_VERSION?: string;
}
