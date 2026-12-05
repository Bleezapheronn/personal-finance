import { fireEvent, render, screen } from "@testing-library/react";
import { useRef, useState } from "react";
import { expect, it, vi } from "vitest";
import { FormGuide } from "./FormGuide";

it("moves keyboard focus between a guide and the real field without submitting", () => {
  vi.stubGlobal("ResizeObserver", class {
    observe() {}
    disconnect() {}
  });
  const originalScroll = HTMLElement.prototype.scrollIntoView;
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const saved = vi.fn();

  function Example() {
    const form = useRef<HTMLFormElement>(null);
    const [active, setActive] = useState(true);
    return <>
      <form ref={form} onSubmit={(event) => { event.preventDefault(); saved(); }}>
        <label data-guide-anchor="amount">Amount <input type="text" /></label>
        <div data-guide-anchor="save"><button type="submit">Add Transaction</button></div>
      </form>
      <FormGuide active={active} form={form} onClose={() => setActive(false)} steps={[
        { id: "amount", title: "Enter the amount", message: "Use the amount field." },
        { id: "save", title: "Save your transaction", message: "Press Add Transaction when ready." },
      ]} />
    </>;
  }

  const example = render(<Example />);
  try {
    fireEvent.click(screen.getByRole("button", { name: "Focus field" }));
    const input = screen.getByRole("textbox", { name: "Amount" });
    expect(input).toHaveFocus();
    fireEvent.change(input, { target: { value: "42" } });
    fireEvent.keyDown(input, { key: "F6" });
    expect(document.activeElement).toHaveClass("form-guide");
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Save your transaction" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Enter the amount" })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close guide" }));
    expect(input).toHaveValue("42");
    expect(saved).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Add Transaction" }));
    expect(saved).toHaveBeenCalledOnce();
  } finally {
    example.unmount();
    HTMLElement.prototype.scrollIntoView = originalScroll;
    vi.unstubAllGlobals();
  }
});
