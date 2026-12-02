import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ResendConfirmationForm } from "./resend-confirmation-form";
import { GENERIC_RESEND_SUCCESS_MESSAGE } from "@/modules/auth/resend-confirmation";

const actionMock = vi.fn();

vi.mock("@/modules/auth/actions", () => ({
  resendSignupConfirmationAction: (...args: unknown[]) => actionMock(...args),
}));

describe("ResendConfirmationForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actionMock.mockResolvedValue({
      success: GENERIC_RESEND_SUCCESS_MESSAGE,
      retryAfterSeconds: 60,
    });
  });

  it("shows the bound email as non-editable text", () => {
    render(<ResendConfirmationForm email="original@example.com" />);
    expect(screen.getByText("original@example.com")).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Resend confirmation email" })
    ).toBeEnabled();
  });

  it("submits without an editable email field", async () => {
    const user = userEvent.setup();
    render(<ResendConfirmationForm email="original@example.com" />);

    await user.click(
      screen.getByRole("button", { name: "Resend confirmation email" })
    );

    expect(actionMock).toHaveBeenCalled();
  });

  it("disables resend while a cooldown is active", async () => {
    actionMock.mockResolvedValue({
      success: GENERIC_RESEND_SUCCESS_MESSAGE,
      retryAfterSeconds: 60,
    });
    const user = userEvent.setup();
    render(<ResendConfirmationForm email="original@example.com" />);

    await user.click(
      screen.getByRole("button", { name: "Resend confirmation email" })
    );

    expect(
      await screen.findByText(/You can request another email in/i)
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: /Resend available in/i })
    ).toBeDisabled();
  });
});
