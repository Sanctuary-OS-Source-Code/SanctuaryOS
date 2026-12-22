// Ambient type declarations for Supabase Edge Functions (Deno runtime) in VS Code
declare namespace Deno {
  export interface Env {
    get(key: string): string | undefined;
    set(key: string, value: string): void;
    delete(key: string): void;
    toObject(): Record<string, string>;
  }
  export const env: Env;
  export function serve(
    handler: (req: Request) => Response | Promise<Response>,
  ): void;
}

declare module "https://esm.sh/@supabase/supabase-js@2" {
  export function createClient(
    supabaseUrl: string,
    supabaseKey: string,
    options?: Record<string, any>,
  ): {
    from: (table: string) => any;
    rpc: (
      fn: string,
      params?: Record<string, any>,
    ) => Promise<{ data: any; error: any }>;
    auth: any;
  };
}

declare module "https://deno.land/std@0.177.0/http/server.ts" {
  export function serve(
    handler: (req: Request) => Response | Promise<Response>,
  ): void;
}

declare module "npm:@noble/post-quantum@0.8.0/ml-kem.js" {
  // Mirrors the audited `@noble/post-quantum` ML-KEM (FIPS 203) surface used by statutoryOfflineSeal.ts.
  export const ml_kem1024: {
    keygen(seed?: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
    encapsulate(
      publicKey: Uint8Array,
      msg?: Uint8Array,
    ): { cipherText: Uint8Array; sharedSecret: Uint8Array };
    decapsulate(cipherText: Uint8Array, secretKey: Uint8Array): Uint8Array;
  };
}

declare module "npm:web-push@3.6.7" {
  const webpush: {
    setVapidDetails(
      subject: string,
      publicKey: string,
      privateKey: string,
    ): void;
    sendNotification(
      subscription: {
        endpoint: string;
        keys: { p256dh: string; auth: string };
      },
      payload?: string,
      options?: {
        TTL?: number;
        urgency?: "very-low" | "low" | "normal" | "high";
      },
    ): Promise<any>;
  };
  export default webpush;
}
