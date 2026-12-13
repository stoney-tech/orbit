declare namespace Cloudflare {
  interface Env {
    LIBRARY_ADMIN_CODE?: string;
    LIBRARY_SESSION_SECRET?: string;
    DB?: D1Database;
    BUCKET?: R2Bucket;
  }
}

declare namespace Cloudflare {
 interface Env {
  STREAM_CREDENTIAL_SECRET?: string;
  ORION_APP_KEY?: string;
  ORBIT_OWNER_ORION_KEY?: string;
  ORBIT_OWNER_TORBOX_KEY?: string;
  ORBIT_OWNER_TMDB_KEY?: string;
 }
}
