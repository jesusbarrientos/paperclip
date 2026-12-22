// @vitest-environment jsdom

import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlannedDateField } from "./PlannedDateField";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

function setInputValue(input: HTMLInputElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("PlannedDateField", () => {
  let container: HTMLDivElement;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
  });

  afterEach(() => {
    container.remove();
  });

  function render(value: string | null | undefined, onChange = vi.fn()) {
    const root = createRoot(container);
    flushSync(() => root.render(<PlannedDateField value={value} onChange={onChange} />));
    return { root, onChange };
  }

  it("shows the current day and a clear button", () => {
    const { root } = render("2026-12-22");
    expect(container.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe("2026-12-22");
    expect(container.querySelector('[aria-label="Clear planned date"]')).not.toBeNull();
    flushSync(() => root.unmount());
  });

  it("hides the clear button when no day is planned", () => {
    const { root } = render(null);
    expect(container.querySelector<HTMLInputElement>('input[type="date"]')!.value).toBe("");
    expect(container.querySelector('[aria-label="Clear planned date"]')).toBeNull();
    flushSync(() => root.unmount());
  });

  it("emits the chosen day as YYYY-MM-DD", () => {
    const { root, onChange } = render(undefined);
    setInputValue(container.querySelector<HTMLInputElement>('input[type="date"]')!, "2026-12-30");
    expect(onChange).toHaveBeenCalledWith("2026-12-30");
    flushSync(() => root.unmount());
  });

  it("emits null when the native input is emptied", () => {
    const { root, onChange } = render("2026-12-22");
    setInputValue(container.querySelector<HTMLInputElement>('input[type="date"]')!, "");
    expect(onChange).toHaveBeenCalledWith(null);
    flushSync(() => root.unmount());
  });

  it("emits null from the clear button", () => {
    const { root, onChange } = render("2026-12-22");
    container.querySelector<HTMLButtonElement>('[aria-label="Clear planned date"]')!.click();
    expect(onChange).toHaveBeenCalledWith(null);
    flushSync(() => root.unmount());
  });
});
