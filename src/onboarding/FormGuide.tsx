import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import "./FormGuide.css";

export interface FormGuideStep {
  id: string;
  title: string;
  message: string;
}

interface FormGuideProps {
  active: boolean;
  paused?: boolean;
  form: RefObject<HTMLFormElement | null>;
  steps: readonly FormGuideStep[];
  onClose: () => void;
}

function findControl(anchor: HTMLElement) {
  const segment = anchor.querySelector<HTMLElement>("ion-segment-button.segment-button-checked")
    ?? anchor.querySelector<HTMLElement>("ion-segment-button");
  const control = segment ?? anchor.querySelector<HTMLElement>(
    'ion-input, ion-select, ion-button, input, select, textarea, [role="button"], button',
  );
  const inner = control?.shadowRoot?.querySelector<HTMLElement>("button, input, select, a")
    ?? (control?.tagName === "ION-INPUT" ? control.querySelector<HTMLElement>("input") : null);
  return inner ?? control ?? anchor;
}

export function FormGuide({ active, paused, form, steps, onClose }: FormGuideProps) {
  const [stepId, setStepId] = useState<string>();
  const [position, setPosition] = useState<{ top: number; left: number }>();
  const popup = useRef<HTMLElement>(null);
  const anchor = useRef<HTMLElement>(null);
  const id = useId();
  const index = Math.max(0, steps.findIndex((step) => step.id === stepId));
  const step = steps[index];

  useEffect(() => {
    if (!active) setStepId(undefined);
  }, [active]);

  useEffect(() => {
    if (!active || paused || !step || !form.current) return;
    const marker = form.current.querySelector<HTMLElement>(`[data-guide-anchor="${step.id}"], [data-guide-field="${step.id}"]`);
    const target = marker?.hasAttribute("data-guide-field") ? marker.parentElement : marker;
    if (!target || !popup.current) return;
    const card = popup.current;
    anchor.current = target;
    const control = findControl(target);
    const previousDescription = control.getAttribute("aria-describedby");
    const temporaryName = marker?.tagName === "LABEL" && !control.hasAttribute("aria-label") && marker.textContent?.trim();
    if (temporaryName) control.setAttribute("aria-label", temporaryName);
    control.setAttribute("aria-describedby", [previousDescription, `${id}-help`].filter(Boolean).join(" "));
    target.classList.add("form-guide-target");

    const gap = 10;
    const positionPopup = () => {
      const rect = target.getBoundingClientRect();
      const { offsetHeight: height, offsetWidth: width } = card;
      const keepInside = (value: number, limit: number) => Math.max(gap, Math.min(value, limit - gap));
      let top = rect.bottom + gap;
      let left = keepInside(rect.left, window.innerWidth - width);
      if (step.id === "type") {
        const fitsBeside = rect.right + width + gap * 2 <= window.innerWidth;
        left = fitsBeside ? rect.right + gap : keepInside(rect.right - width, window.innerWidth - width);
        top = fitsBeside ? rect.top : top;
        top = keepInside(top, window.innerHeight - height);
        setPosition((previous) => previous?.top === top && previous.left === left ? previous : { top, left });
        return;
      }
      const preferAbove = ["description", "payer", "payee", "person", "category", "account", "from", "to", "details"].includes(step.id);
      if (preferAbove && rect.top >= height + gap * 2) top = rect.top - height - gap;
      if (top + height + gap > window.innerHeight) {
        top = rect.top - height - gap;
        if (top < gap && rect.right + width + gap * 2 <= window.innerWidth) {
          left = rect.right + gap;
          top = rect.top;
        }
      }
      top = keepInside(top, window.innerHeight - height);
      setPosition((previous) => previous?.top === top && previous.left === left ? previous : { top, left });
    };

    target.scrollIntoView({ block: "center", inline: "nearest" });
    positionPopup();
    const focusFrame = requestAnimationFrame(() => card.focus({ preventScroll: true }));
    const observer = new ResizeObserver(positionPopup);
    observer.observe(target);
    observer.observe(card);
    window.addEventListener("resize", positionPopup);
    window.addEventListener("scroll", positionPopup, true);
    const ionContent = target.closest("ion-content");
    let scrollArea: HTMLElement | undefined;
    let stopped = false;
    void ionContent?.getScrollElement().then((element) => {
      if (stopped) return;
      scrollArea = element;
      scrollArea.addEventListener("scroll", positionPopup);
    });

    return () => {
      stopped = true;
      cancelAnimationFrame(focusFrame);
      target.classList.remove("form-guide-target");
      if (temporaryName) control.removeAttribute("aria-label");
      if (previousDescription === null) control.removeAttribute("aria-describedby");
      else control.setAttribute("aria-describedby", previousDescription);
      observer.disconnect();
      window.removeEventListener("resize", positionPopup);
      window.removeEventListener("scroll", positionPopup, true);
      scrollArea?.removeEventListener("scroll", positionPopup);
      anchor.current = null;
    };
  }, [active, paused, step?.id, id, form]);

  const close = () => {
    if (anchor.current) findControl(anchor.current).focus();
    onClose();
  };

  useEffect(() => {
    if (!active || paused) return;
    const handleKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented) return;
      if (event.key === "F6") {
        event.preventDefault();
        popup.current?.focus({ preventScroll: true });
      } else if (event.key === "Escape") {
        const target = event.composedPath()[0];
        const nativePicker = target instanceof HTMLInputElement && ["date", "datetime-local", "time"].includes(target.type);
        if (!nativePicker && (popup.current?.contains(document.activeElement) || form.current?.contains(document.activeElement))) {
          event.preventDefault();
          close();
        }
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [active, paused, form, onClose]);

  if (!active || paused || !step) return null;
  return createPortal(
    <aside ref={popup} className="form-guide" tabIndex={-1} aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-help`} style={position ?? { top: 0, left: 0, visibility: "hidden" }}>
      <div aria-live="polite">
        <h2 id={`${id}-title`}>{step.title}</h2>
        <p id={`${id}-help`}>{step.message}</p>
      </div>
      <div className="form-guide__actions">
        <button type="button" onClick={() => anchor.current && findControl(anchor.current).focus()}>Focus field</button>
        <button type="button" disabled={index === 0} onClick={() => setStepId(steps[index - 1].id)}>Back</button>
        {index < steps.length - 1
          ? <button type="button" onClick={() => setStepId(steps[index + 1].id)}>Next</button>
          : <button type="button" onClick={close}>Close guide</button>}
        <button type="button" onClick={close}>Dismiss</button>
      </div>
      <small>Press F6 to return to this guide.</small>
    </aside>,
    document.body,
  );
}
