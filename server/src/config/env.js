import "dotenv/config";
import { z } from "zod";

// Validates comma-separated list of valid URLs (using z.url() per trimmed origin)
const clientUrlSchema = z.string().min(1).refine(
  (val) => {
    const origins = val.split(",").map((o) => o.trim());
    return origins.every((origin) => {
      const result = z.url().safeParse(origin);
      if (!result.success) return false;

      try {
        const url = new URL(origin);
        return (
          (url.protocol === "http:" || url.protocol === "https:") &&
          url.pathname === "/" &&
          !origin.endsWith("/")
        );
      } catch {
        return false;
      }
    });
  },
  { message: "CLIENT_URL must be comma-separated http(s) origins with no path or trailing slash" }
);

// Optional single origin for email links (overrides first CLIENT_URL entry)
const appUrlSchema = z.string().optional().refine(
  (val) => {
    if (!val) return true;
    const result = z.url().safeParse(val);
    if (!result.success) return false;
    try {
      const url = new URL(val);
      return (
        (url.protocol === "http:" || url.protocol === "https:") &&
        url.pathname === "/" &&
        !val.endsWith("/")
      );
    } catch {
      return false;
    }
  },
  { message: "APP_URL must be a single http(s) origin with no path or trailing slash" }
);

const envSchema = z.object({
  PORT: z.coerce.number().int().positive().default(5001),
  MONGODB_URI: z.string().min(1),
  JWT_ACCESS_SECRET: z.string().min(32),
  JWT_REFRESH_SECRET: z.string().min(32),
  CLIENT_URL: clientUrlSchema,
  APP_URL: appUrlSchema,
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  TRUST_PROXY: z.coerce.number().int().min(0).default(1),
  COOKIE_SECURE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
  COOKIE_SAMESITE: z.enum(["strict", "lax", "none"]).default("lax"),

  // Active: Brevo HTTP API mailer config (works over HTTPS port 443 on Render Free)
  EMAIL_USER: z.email().optional(),
  BREVO_API_KEY: z.string().trim().min(1).optional(),
  MAIL_FROM: z.string().min(1).optional(),

  // --- Oracle Cloud / Gmail SMTP (uncomment when migrating off Render Free) ---
  // EMAIL_APP_PASSWORD: z.string().trim().min(16).optional(),
  // SMTP_PORT: z.coerce.number().int().refine((p) => p === 465 || p === 587, {
  //   message: "SMTP_PORT must be 465 or 587"
  // }).default(587),

  // Optional Google/GitHub OAuth config
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GITHUB_CLIENT_ID: z.string().min(1).optional(),
  GITHUB_CLIENT_SECRET: z.string().min(1).optional(),
  OAUTH_STATE_SECRET: z.string().min(32).optional(),

  // Email verification toggle (default false in dev/test, enable in production)
  REQUIRE_EMAIL_VERIFICATION: z.enum(["true", "false"]).default("false").transform((v) => v === "true")
}).superRefine((config, context) => {
  // Active: Brevo HTTP API validation
  if (Boolean(config.EMAIL_USER) !== Boolean(config.BREVO_API_KEY)) {
    context.addIssue({
      code: "custom",
      path: [config.EMAIL_USER ? "BREVO_API_KEY" : "EMAIL_USER"],
      message: "EMAIL_USER and BREVO_API_KEY must be configured together"
    });
  }

  const brevoConfigured = Boolean(config.EMAIL_USER && config.BREVO_API_KEY);
  if (
    config.NODE_ENV === "production" &&
    config.REQUIRE_EMAIL_VERIFICATION &&
    !brevoConfigured
  ) {
    context.addIssue({
      code: "custom",
      path: ["BREVO_API_KEY"],
      message: "EMAIL_USER and BREVO_API_KEY are required when production email verification is enabled"
    });
  }

  // --- Oracle Cloud / Gmail SMTP validation (uncomment when switching back) ---
  // if (Boolean(config.EMAIL_USER) !== Boolean(config.EMAIL_APP_PASSWORD)) {
  //   context.addIssue({
  //     code: "custom",
  //     path: [config.EMAIL_USER ? "EMAIL_APP_PASSWORD" : "EMAIL_USER"],
  //     message: "EMAIL_USER and EMAIL_APP_PASSWORD must be configured together"
  //   });
  // }
  //
  // const smtpConfigured = Boolean(config.EMAIL_USER && config.EMAIL_APP_PASSWORD);
  // if (
  //   config.NODE_ENV === "production" &&
  //   config.REQUIRE_EMAIL_VERIFICATION &&
  //   !smtpConfigured
  // ) {
  //   context.addIssue({
  //     code: "custom",
  //     path: ["EMAIL_USER"],
  //     message: "EMAIL_USER and EMAIL_APP_PASSWORD are required when production email verification is enabled"
  //   });
  // }

  for (const [provider, clientId, clientSecret] of [
    ["Google", config.GOOGLE_CLIENT_ID, config.GOOGLE_CLIENT_SECRET],
    ["GitHub", config.GITHUB_CLIENT_ID, config.GITHUB_CLIENT_SECRET]
  ]) {
    if (Boolean(clientId) !== Boolean(clientSecret)) {
      context.addIssue({
        code: "custom",
        path: [`${provider.toUpperCase()}_CLIENT_SECRET`],
        message: `${provider} OAuth client ID and secret must be configured together`
      });
    }
  }

  const oauthConfigured = Boolean(config.GOOGLE_CLIENT_ID || config.GITHUB_CLIENT_ID);
  if (oauthConfigured && !config.OAUTH_STATE_SECRET) {
    context.addIssue({
      code: "custom",
      path: ["OAUTH_STATE_SECRET"],
      message: "OAUTH_STATE_SECRET is required when an OAuth provider is configured"
    });
  }
});

const parsed = envSchema.parse(process.env);

// Derive primaryClientUrl: APP_URL if set, otherwise first CLIENT_URL entry
const primaryClientUrl = parsed.APP_URL || parsed.CLIENT_URL.split(",")[0].trim();

export const env = { ...parsed, primaryClientUrl };

// Export for testing
export { clientUrlSchema, envSchema };