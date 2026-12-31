import { fireEvent, render, screen, within } from "@testing-library/react";
import { DesignSystemPreview } from "../design-system-preview";
import { RevampThemeProvider } from "../theme";
import { tagTones } from "../tokens";

const originalObserver = globalThis.ResizeObserver;
beforeAll(() => {
  globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
afterAll(() => { globalThis.ResizeObserver = originalObserver; });

it("returns to the required input on every failed validation and clears stale feedback", () => {
  render(<RevampThemeProvider><DesignSystemPreview /></RevampThemeProvider>);
  const name = screen.getByRole("textbox", { name: /Campaign name/ });
  const validate = screen.getByRole("button", { name: "Validate example" });
  for (const value of ["", "  ", "  "]) {
    fireEvent.change(name, {target:{value}});
    validate.focus();
    expect(validate).toHaveAccessibleDescription("Complete all required fields.");
    fireEvent.click(validate);
    expect(name).toHaveFocus();
    expect(name).toHaveAttribute("aria-invalid","true");
    expect(name).toHaveAccessibleDescription("Enter a campaign name.");
    expect(screen.getByText("Enter a campaign name.")).toHaveAttribute("aria-live","polite");
  }
  fireEvent.change(name, {target:{value:"测试 QA"}});
  expect(validate).not.toHaveAttribute("aria-describedby");
  expect(name).toHaveAttribute("aria-invalid","false");
  fireEvent.click(validate);
  expect(screen.getByText(/Example validated/)).toHaveAttribute("role","status");
  fireEvent.change(name, {target:{value:""}});
  expect(screen.queryByText(/Example validated/)).not.toBeInTheDocument();
});

it("exposes both tag shapes and the four feedback tones in either theme", () => {
  render(<RevampThemeProvider><DesignSystemPreview /></RevampThemeProvider>);
  for (const theme of ["dark","light"]) {
    if (theme === "light") fireEvent.click(screen.getByRole("button",{name:"Switch to light mode"}));
    const tags = within(screen.getByRole("region", {name:"Tags & badges"}));
    for (const tone of tagTones) {
      const labels = tags.getAllByText(tone, {normalizer:text=>text.toLowerCase()});
      expect(labels.map(el=>el.getAttribute("data-pill"))).toEqual(["false","true"]);
    }
    const feedback = within(screen.getByRole("region",{name:"Feedback"}));
    expect(feedback.getByRole("alert")).toHaveTextContent("Error");
    expect(feedback.getAllByRole("status")).toHaveLength(3);
    expect(screen.getByRole("textbox",{name:"Read only"})).toHaveAttribute("readonly");
    expect(screen.getByRole("textbox",{name:"Disabled"})).toBeDisabled();
  }
});
