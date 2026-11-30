import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

describe("production mail delivery", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  afterEach(() => {
    vi.doUnmock("../../src/config/env.js");
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.resetModules();
  });

  it("does not use mock transport when production email is unconfigured", async () => {
    vi.doMock("../../src/config/env.js", () => ({
      env: {
        NODE_ENV: "production",
        EMAIL_USER: undefined,
        BREVO_API_KEY: undefined,
        primaryClientUrl: "https://cashdash.example.com"
      }
    }));

    const { sendVerificationEmail, mockTransport } = await import("../../src/services/mailer.js");

    await expect(sendVerificationEmail("user@example.com", "token"))
      .rejects.toThrow("Email delivery is not configured");
    expect(mockTransport.sentEmails).toHaveLength(0);
  });

  it("sends verification email via Brevo HTTPS API in production", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true,
      status: 201,
      json: async () => ({ messageId: "<msg-123@relay.brevo.com>" })
    });
    vi.stubGlobal("fetch", fetchMock);

    vi.doMock("../../src/config/env.js", () => ({
      env: {
        NODE_ENV: "production",
        EMAIL_USER: "cashdash@gmail.com",
        BREVO_API_KEY: "xkeysib-test-key",
        primaryClientUrl: "https://cashdash.example.com"
      }
    }));

    const { sendVerificationEmail, mockTransport } = await import("../../src/services/mailer.js");

    await expect(sendVerificationEmail("recruiter@example.com", "verify-token-123"))
      .resolves.toBe(true);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe("https://api.brevo.com/v3/smtp/email");
    expect(options.method).toBe("POST");
    expect(options.headers["api-key"]).toBe("xkeysib-test-key");

    const payload = JSON.parse(options.body);
    expect(payload.sender).toEqual({ name: "CashDash", email: "cashdash@gmail.com" });
    expect(payload.to).toEqual([{ email: "recruiter@example.com" }]);
    expect(payload.subject).toContain("Verify");
    expect(payload.htmlContent).toContain("https://cashdash.example.com/verify-email?token=verify-token-123");
    expect(payload.textContent).toContain("verify-token-123");
    expect(mockTransport.sentEmails).toHaveLength(0);
  });

  it("throws a status error when Brevo rejects the request", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false,
      status: 401
    });
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(console, "error").mockImplementation(() => {});

    vi.doMock("../../src/config/env.js", () => ({
      env: {
        NODE_ENV: "production",
        EMAIL_USER: "cashdash@gmail.com",
        BREVO_API_KEY: "xkeysib-invalid-key",
        primaryClientUrl: "https://cashdash.example.com"
      }
    }));

    const { sendPasswordResetEmail } = await import("../../src/services/mailer.js");

    await expect(sendPasswordResetEmail("recruiter@example.com", "reset-token-123"))
      .rejects.toThrow("Email send failed: 401");
  });
});