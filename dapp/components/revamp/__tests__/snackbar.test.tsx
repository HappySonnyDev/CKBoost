import "@testing-library/jest-dom";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { DesignSystemPreview } from "../design-system-preview";
import { useRevampSnackbar } from "../snackbar";
import { RevampThemeProvider } from "../theme";

const dismiss = () => screen.queryByRole("button", { name: /^Dismiss notification/ });

function Fixture() {
  const { show, snackbar } = useRevampSnackbar();
  return <div>
    <main>
      <button onClick={() => show("success", "Wallet address copied.")}>Copy</button>
      <button onClick={() => show("error", "Clipboard blocked")}>Fail</button>
      {snackbar}
    </main>
    <footer>Footer</footer>
  </div>;
}

describe("Revamp snackbar", () => {
  const savedResizeObserver = globalThis.ResizeObserver;
  beforeAll(() => {
    // Radix measures the design system's switches in this preview.
    globalThis.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  });
  afterAll(() => { globalThis.ResizeObserver = savedResizeObserver; });
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => { jest.useRealTimers(); jest.restoreAllMocks(); });

  it("uses the four Figma messages and preserves the active tone on theme change", () => {
    render(<RevampThemeProvider><DesignSystemPreview /></RevampThemeProvider>);
    for (const [tone, message] of [
      ["success", "Submission approved."],
      ["warning", "Reward funding is running low."],
      ["error", "Approval failed. Try again."],
      ["info", "Waiting for wallet confirmation."],
    ]) {
      fireEvent.click(screen.getByRole("button", { name: `Show ${tone} status` }));
      expect(dismiss()).toHaveTextContent("Status message");
      fireEvent.click(screen.getByRole("button", { name: `Show ${tone} example · ${message}` }));
      expect(dismiss()).toHaveAttribute("data-tone", tone);
      expect(dismiss()).toHaveTextContent(message);
    }
    fireEvent.click(screen.getByRole("button", { name: "Switch to light mode" }));
    expect(dismiss()?.closest("[data-ckboost-revamp]")).toHaveAttribute("data-theme", "light");
    expect(dismiss()).toHaveAttribute("data-tone", "info");
  });

  it("supports Escape and click without moving focus on open", () => {
    render(<Fixture />);
    const copy = screen.getByRole("button", { name: "Copy" });
    copy.focus();
    fireEvent.click(copy);
    expect(dismiss()).toHaveTextContent("Wallet address copied.");
    expect(copy).toHaveFocus();
    fireEvent.keyDown(copy, { key: "Escape" });
    expect(dismiss()).toBeNull();
    fireEvent.click(copy);
    fireEvent.click(dismiss()!);
    expect(dismiss()).toBeNull();
  });

  it("restarts expiry on repeated feedback and pauses while focused", () => {
    render(<Fixture />);
    const copy = screen.getByRole("button", { name: "Copy" });
    fireEvent.click(copy);
    act(() => jest.advanceTimersByTime(4000));
    fireEvent.click(copy);
    act(() => jest.advanceTimersByTime(1000));
    expect(dismiss()).toBeInTheDocument();
    act(() => dismiss()!.focus());
    act(() => jest.advanceTimersByTime(8000));
    expect(dismiss()).toBeInTheDocument();
    act(() => copy.focus());
    act(() => jest.advanceTimersByTime(4000));
    expect(dismiss()).toBeNull();
  });

  it("tracks the visible portion of a wrapping footer without stacking notifications", () => {
    render(<Fixture />);
    const footer = screen.getByRole("contentinfo");
    const geometry = jest.spyOn(footer, "getBoundingClientRect");
    geometry.mockReturnValue({ top: window.innerHeight - 64 } as DOMRect);
    fireEvent.click(screen.getByRole("button", { name: "Copy" }));
    fireEvent.click(screen.getByRole("button", { name: "Fail" }));
    expect(dismiss()).toHaveTextContent("Clipboard blocked");
    const viewport = dismiss()!.closest("ol")!;
    expect(viewport.style.getPropertyValue("--footer-overlap")).toBe("64px");
    geometry.mockReturnValue({ top: window.innerHeight - 96 } as DOMRect);
    fireEvent.resize(window);
    expect(viewport.style.getPropertyValue("--footer-overlap")).toBe("96px");
    geometry.mockReturnValue({ top: window.innerHeight + 50 } as DOMRect);
    fireEvent.scroll(window);
    expect(viewport.style.getPropertyValue("--footer-overlap")).toBe("0px");
  });
});
