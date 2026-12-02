/**
 * Deployment-environment helpers shared by server env validation.
 * Kept free of module-load side effects so unit tests can import it safely.
 */

/**
 * Prefer Vercel's deployment signal. Preview/development builds still set
 * NODE_ENV=production during `next build`, so NODE_ENV alone must not treat
 * Preview as Production.
 */
export function isProductionRuntimeFromEnv(env: {
  VERCEL_ENV?: string;
  NODE_ENV?: string;
}): boolean {
  const vercelEnv = env.VERCEL_ENV?.trim();
  if (vercelEnv) {
    return vercelEnv === "production";
  }
  return env.NODE_ENV === "production";
}

export function isProductionRuntime(): boolean {
  return isProductionRuntimeFromEnv({
    VERCEL_ENV: process.env.VERCEL_ENV,
    NODE_ENV: process.env.NODE_ENV,
  });
}
