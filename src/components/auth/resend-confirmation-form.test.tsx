import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ResendConfirmationForm } from "./resend-confirmation-form";
import { GENERIC_RESEND_SUCCESS_MESSAGE } from "@/modules/auth/resend-confirmation";

const actionMock = vi.fn();

vi.mock("@/modules/auth/actions", () => ({
  resendSignupConfirmationAction: (
    ...args: unknown[]
  ) => actionMock(...args),
}));

describe("ResendConfirmationForm", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    actionMock.mockResolvedValue({
      success: GENERIC_RESEND_SUCCESS_MESSAGE,
    });
  });

  it("renders the resend form controls", () => {
    render(<ResendConfirmationForm />);
    expect(screen.getByLabelText("Email address")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Resend confirmation email" })
    ).toBeEnabled();
  });

  it("submits the email through the resend action", async () => {
    const user = userEvent.setup();
    render(<ResendConfirmationForm />);

    await user.type(screen.getByLabelText("Email address"), "pilot@example.com");
    await user.click(
      screen.getByRole("button", { name: "Resend confirmation email" })
    );

    expect(actionMock).toHaveBeenCalled();
  });
});
