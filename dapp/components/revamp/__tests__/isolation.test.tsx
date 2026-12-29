import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createPortal } from "react-dom";
import { renderToString } from "react-dom/server.node";
import { RevampThemeProvider, useRevampTheme } from "../theme";
import { RevampButton } from "../ui";

function ThemeProbe() {
  const { theme, toggleTheme, portalContainer } = useRevampTheme();
  return <>
    <button onClick={toggleTheme}>Toggle preview theme</button>
    <span data-testid="theme">{theme}</span>
    {portalContainer && createPortal(<span data-testid="portal">Themed popup</span>, portalContainer)}
  </>;
}

describe("redesign isolation", () => {
  beforeEach(() => {
    localStorage.clear();
    document.documentElement.className = "light";
    document.documentElement.style.setProperty("--background", "legacy-value");
  });

  it("uses the QA prepaint theme on the first render and keeps the SSR default deterministic", () => {
    localStorage.setItem("ckboost-revamp-theme", "light");
    const renders: string[] = [];
    function Probe() {
      renders.push(useRevampTheme().theme);
      return null;
    }
    const app = <RevampThemeProvider><Probe /></RevampThemeProvider>;
    const qa = render(app);
    expect(renders[0]).toBe("light");
    qa.unmount();
    renders.length = 0;
    const container = document.createElement("div");
    container.innerHTML = renderToString(app);
    expect(container.firstElementChild).toHaveAttribute("data-theme", "dark");
    renders.length = 0;
    render(app, {container, hydrate: true});
    expect(renders[0]).toBe("dark");
    expect(renders.at(-1)).toBe("light");
  });

  it("switches and persists the preview theme without changing the legacy theme or losing portal scope", async () => {
    localStorage.setItem("theme", "light");
    const result = render(<RevampThemeProvider><ThemeProbe /></RevampThemeProvider>);
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(screen.getByTestId("portal").closest("[data-ckboost-revamp]")).toHaveAttribute("data-theme", "dark");
    fireEvent.click(screen.getByRole("button", {name: "Toggle preview theme"}));
    expect(screen.getByTestId("theme")).toHaveTextContent("light");
    expect(localStorage.getItem("ckboost-revamp-theme")).toBe("light");
    expect(document.documentElement.className).toBe("light");
    expect(document.documentElement.style.getPropertyValue("--background")).toBe("legacy-value");
    expect(localStorage.getItem("theme")).toBe("light");
    expect(screen.getByTestId("portal").closest("[data-ckboost-revamp]")).toHaveAttribute("data-theme", "light");
    fireEvent.click(screen.getByRole("button", {name: "Toggle preview theme"}));
    expect(screen.getByTestId("theme")).toHaveTextContent("dark");
    expect(document.documentElement.className).toBe("light");
    expect(localStorage.getItem("theme")).toBe("light");
    fireEvent.click(screen.getByRole("button", {name: "Toggle preview theme"}));
    result.unmount();
    render(<RevampThemeProvider><ThemeProbe /></RevampThemeProvider>);
    await waitFor(() => expect(screen.getByTestId("theme")).toHaveTextContent("light"));
  });

  it("preserves a single link when composing an action with Radix Slot", () => {
    render(<RevampButton asChild variant="secondary"><a href="/">Current site</a></RevampButton>);
    expect(screen.getByRole("link", {name: "Current site"})).toHaveAttribute("href", "/");
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });
});
